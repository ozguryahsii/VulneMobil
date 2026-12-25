import hashlib
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from datetime import datetime, timedelta
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .config import settings

MIGRATIONS = Path(__file__).parent / "migrations"
_pool: ConnectionPool | None = None
# Tests shift the clock. Always zero otherwise.
offset = timedelta(0)


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            settings().database_url,
            min_size=1,
            max_size=12,
            kwargs={"row_factory": dict_row, "options": "-c timezone=UTC"},
            open=True,
        )
    return _pool


def close() -> None:
    global _pool
    if _pool:
        _pool.close()
    _pool = None


@contextmanager
def tx() -> Iterator[psycopg.Connection]:
    """One transaction, committed on success."""
    with pool().connection() as conn:
        yield conn


def now(conn: psycopg.Connection) -> datetime:
    """Database clock, so several server processes agree."""
    return conn.execute("SELECT clock_timestamp() AS t").fetchone()["t"] + offset


@contextmanager
def exclusive(name: str) -> Iterator[bool]:
    """Yields False when another worker already runs the named job."""
    key = int.from_bytes(hashlib.sha256(name.encode()).digest()[:8], "big", signed=True)
    with psycopg.connect(settings().database_url, autocommit=True) as conn:
        got = conn.execute("SELECT pg_try_advisory_lock(%s)", (key,)).fetchone()[0]
        yield got
        if got:
            # Closing alone frees it a moment later, when the server has noticed.
            with suppress(psycopg.OperationalError):
                conn.execute("SELECT pg_advisory_unlock(%s)", (key,))


def migrate(target: int | None = None) -> list[str]:
    """Apply pending migrations, or roll back when target is below the current version."""
    done = []
    with psycopg.connect(settings().database_url) as conn:
        conn.execute("SELECT pg_advisory_xact_lock(726401)")
        conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations"
            " (version integer PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz DEFAULT now())"
        )
        applied = dict(conn.execute("SELECT version, checksum FROM schema_migrations").fetchall())
        files = {int(p.name[:3]): p for p in sorted(MIGRATIONS.glob("*.up.sql"))}
        for version, path in files.items():
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            if version in applied and applied[version] != digest:
                raise RuntimeError(f"Migration {version} changed after it was applied")
        goal = max(files) if target is None else target
        for version, path in files.items():
            if version <= goal and version not in applied:
                conn.execute(path.read_text())
                conn.execute(
                    "INSERT INTO schema_migrations (version, checksum) VALUES (%s, %s)",
                    (version, hashlib.sha256(path.read_bytes()).hexdigest()),
                )
                done.append(f"up {version}")
        for version in sorted(applied, reverse=True):
            if version > goal:
                conn.execute(next(MIGRATIONS.glob(f"{version:03}_*.down.sql")).read_text())
                conn.execute("DELETE FROM schema_migrations WHERE version = %s", (version,))
                done.append(f"down {version}")
    return done
