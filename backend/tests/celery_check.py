"""Starts a real Celery worker with its scheduler and waits until it handles a change.

    VM_ENV=test VM_DATABASE_URL=... VM_REDIS_URL=... python tests/celery_check.py
The database is dropped and created again.
"""

import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict, make_conninfo

sys.path.insert(0, str(Path(__file__).parent.parent))
URL = os.environ["VM_DATABASE_URL"]


def main() -> None:
    name = conninfo_to_dict(URL)["dbname"]
    with psycopg.connect(make_conninfo(URL, dbname="postgres"), autocommit=True) as conn:
        conn.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        conn.execute(f'CREATE DATABASE "{name}"')
    from vm import db, demo

    db.migrate()
    demo.step("seed")
    demo.step("publish")
    waiting = "SELECT count(*) FROM cve_changes WHERE processed_at IS NULL"
    with tempfile.TemporaryDirectory() as folder, psycopg.connect(URL, autocommit=True) as conn:
        assert conn.execute(waiting).fetchone()[0], "nothing to process"
        worker = subprocess.Popen(
            [
                *(sys.executable, "-m", "celery", "-A", "vm.tasks", "worker", "-B"),
                *("-c", "2", "-l", "INFO", "-s", f"{folder}/schedule"),
            ],
            cwd=Path(__file__).parent.parent,
        )
        try:
            deadline = time.monotonic() + 60
            while conn.execute(waiting).fetchone()[0]:
                assert time.monotonic() < deadline, "the schedule never ran"
                assert worker.poll() is None, "the worker stopped"
                time.sleep(0.5)
        finally:
            worker.terminate()
            worker.wait(30)
    db.close()
    print("Celery processed the change")


if __name__ == "__main__":
    main()
