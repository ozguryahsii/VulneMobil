"""Background work shared by Celery and the local single-process worker."""

import logging
import time
from datetime import timedelta

from . import auth, db, engine, history, ingest, push, releases
from .config import settings

log = logging.getLogger("vm.jobs")
_sender = None
JOBS = ingest.JOBS | {"releases": releases.sync}


def sync(source: str) -> dict:
    result = ingest.run(source, JOBS[source])
    process()
    return result


def process() -> int:
    with db.exclusive("process") as got:
        return engine.process_changes() if got else 0


def remind() -> int:
    return engine.wake_reminders()


def dispatch() -> dict:
    global _sender
    if settings().push == "off":
        return {}
    if _sender is None:
        _sender = push.Apns()
    return push.dispatch(_sender)


def cleanup() -> None:
    """Expired secrets go quickly. Delivery and idempotency records stay for a while."""
    with db.tx() as conn:
        at = db.now(conn)
        conn.execute("DELETE FROM challenges WHERE expires_at < %s", (at,))
        conn.execute("DELETE FROM apple_grants WHERE expires_at < %s", (at,))
        conn.execute("DELETE FROM desktop_logins WHERE expires_at < %s", (at,))
        conn.execute("DELETE FROM reauth_tokens WHERE expires_at < %s", (at,))
        conn.execute(
            "DELETE FROM sessions WHERE refresh_expires < %s OR revoked_at < %s",
            (at, at - timedelta(days=30)),
        )
        conn.execute(
            "DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'",
        )
        conn.execute("DELETE FROM idempotency WHERE created_at < %s", (at - timedelta(days=30),))
        conn.execute(
            "DELETE FROM deliveries WHERE status NOT IN ('pending', 'sending') AND created_at < %s",
            (at - timedelta(days=30),),
        )
        # Rows that guarantee "once per CVE" are kept.
        conn.execute(
            "DELETE FROM cve_changes WHERE processed_at < %s"
            " AND kind NOT IN ('scored', 'exploited', 'patched')",
            (at - timedelta(days=30),),
        )


SCHEDULE = {
    "process": (process, 10),
    "dispatch": (dispatch, 10),
    "remind": (remind, 60),
    "withdraw-access": (auth.withdraw_access, 60),
    "sync-cve": (lambda: sync("cve"), 600),
    "sync-kev": (lambda: sync("kev"), 3600),
    "sync-epss": (lambda: sync("epss"), 6 * 3600),
    "sync-nvd": (lambda: sync("nvd"), 2 * 3600),
    # Asks hourly and downloads once a day, so that a failed attempt is repeated soon.
    "sync-releases": (lambda: sync("releases"), 3600),
    "sync-history": (history.step, 10),
    "cleanup": (cleanup, 900),
}


def loop(stop, sources: bool = True) -> None:
    """Same schedule without Redis, for one computer."""
    due = dict.fromkeys(SCHEDULE, 0.0)
    while not stop.is_set():
        for name, (work, every) in SCHEDULE.items():
            if stop.is_set() or time.monotonic() < due[name]:
                continue
            if name.startswith("sync-") and not sources:
                continue
            try:
                work()
            except Exception:
                log.exception("job %s failed", name)
            due[name] = time.monotonic() + every
        stop.wait(1)


def status() -> dict:
    """Numbers for monitoring. No account data."""
    with db.tx() as conn:
        at = db.now(conn)
        one = lambda sql: conn.execute(sql).fetchone()["n"]  # noqa: E731
        return {
            "records": one("SELECT count(*) n FROM cves"),
            "products": one("SELECT count(*) n FROM products"),
            "sources": {
                s["id"]: {
                    "ageMinutes": s["checked_at"]
                    and round((at - s["checked_at"]).total_seconds() / 60),
                    "error": s["error"],
                }
                for s in conn.execute("SELECT * FROM sources ORDER BY id")
            },
            "history": history.progress(),
            "changesWaiting": one(
                "SELECT count(*) n FROM cve_changes WHERE processed_at IS NULL AND attempts < 10"
            ),
            "changesFailed": one(
                "SELECT count(*) n FROM cve_changes WHERE processed_at IS NULL AND attempts >= 10"
            ),
            "recordRetries": one("SELECT count(*) n FROM retries"),
            "deliveries": {
                r["status"]: r["n"]
                for r in conn.execute("SELECT status, count(*) n FROM deliveries GROUP BY status")
            },
        }


def retry_failed() -> int:
    with db.tx() as conn:
        return conn.execute(
            "UPDATE cve_changes SET attempts = 0, next_at = NULL WHERE processed_at IS NULL"
        ).rowcount
