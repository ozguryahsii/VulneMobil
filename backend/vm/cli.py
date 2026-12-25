"""python -m vm.cli <command>"""

import argparse
import json
import logging
import signal
import threading
from datetime import datetime

from . import auth, db, demo, engine, ingest, jobs, push
from .config import settings


def main() -> None:
    parser = argparse.ArgumentParser(prog="vm")
    sub = parser.add_subparsers(dest="command", required=True)
    move = sub.add_parser("migrate", help="apply migrations, or roll back with --to")
    move.add_argument("--to", type=int)
    sub.add_parser("sync", help="run one source now").add_argument(
        "source", choices=list(jobs.JOBS)
    )
    fill = sub.add_parser("backfill", help="import a cvelistV5 release archive")
    fill.add_argument("archive")
    fill.add_argument("--since-year", type=int, default=1999)
    sub.add_parser("worker", help="run all background jobs without Redis")
    sub.add_parser("process", help="handle waiting changes once")
    sub.add_parser("reassess", help="apply changed matching rules to all findings, silently")
    sub.add_parser("status", help="source age and queue numbers as JSON")
    sub.add_parser("check-apple", help="ask Apple whether it accepts our key; sends nothing")
    sub.add_parser("retry-failed", help="queue failed changes again")
    sub.add_parser("demo", help="synthetic scenario, VM_ENV=test only").add_argument(
        "step", choices=demo.STEPS
    )
    proof = sub.add_parser("confirm-exploitation", help="record a vendor statement")
    proof.add_argument("cve")
    proof.add_argument("bulletin_url")
    proof.add_argument("confirmed_at", type=datetime.fromisoformat, help="ISO time with offset")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    result: object = "ok"
    match args.command:
        case "migrate":
            result = db.migrate(args.to)
        case "sync":
            result = jobs.sync(args.source)
        case "backfill":
            result = ingest.backfill(args.archive, args.since_year)
        case "worker":
            stop = threading.Event()
            for name in (signal.SIGINT, signal.SIGTERM):
                signal.signal(name, lambda *_: stop.set())
            jobs.loop(stop)
        case "process":
            result = {"changes": jobs.process(), "reminders": jobs.remind()}
        case "reassess":
            engine.absorb(None)
        case "status":
            result = jobs.status()
        case "check-apple":
            result = {
                "push": push.Apns().check(),
                "signIn": {a: auth.check_key(a) for a in settings().apple_audiences},
            }
            if result["push"] != "ok" or "ok" not in result["signIn"].values():
                parser.exit(1, json.dumps(result) + "\n")
        case "retry-failed":
            result = jobs.retry_failed()
        case "demo":
            demo.step(args.step)
            result = {"changes": jobs.process()}
        case "confirm-exploitation":
            if args.confirmed_at.tzinfo is None:
                parser.error("confirmed_at needs a UTC offset")
            ingest.confirm_vendor_exploitation(args.cve, args.bulletin_url, args.confirmed_at)
            result = {"changes": jobs.process()}
    db.close()
    print(json.dumps(result, default=str, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
