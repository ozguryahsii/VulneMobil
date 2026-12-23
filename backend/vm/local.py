"""Self-contained trial server for one Mac: private PostgreSQL, API and background jobs.

    python -m vm.local --data DIR --postgres DIR [--lan]

Always runs with VM_ENV=test and synthetic accounts. It is not a deployment. The process
ends when its standard input closes, so it never outlives the app that started it.
"""

import argparse
import json
import logging
import os
import platform
import secrets
import shutil
import signal
import socket
import subprocess
import tempfile
import threading
import traceback
from pathlib import Path

import psycopg
import uvicorn

from . import config, db, demo, jobs
from .desktop import ALPHABET

PORT = 8787


class Postgres:
    """Listens only on a socket inside a private temporary directory."""

    def __init__(self, programs: Path, data: Path):
        self.programs, self.data = programs, data
        # macOS limits socket paths to 104 characters, so the data directory is not an option.
        self.run = Path(tempfile.mkdtemp(prefix="vm-", dir="/tmp"))

    def tool(self, name: str, *args: str, check: bool = True) -> int:
        done = subprocess.run(
            [self.programs / "bin" / name, *args],
            stdout=subprocess.DEVNULL,
            stdin=subprocess.DEVNULL,
        )
        if check and done.returncode:
            raise RuntimeError(f"{name} failed with code {done.returncode}")
        return done.returncode

    def start(self) -> str:
        cluster = ["-D", str(self.data)]
        if not (self.data / "PG_VERSION").exists():
            shutil.rmtree(self.data, ignore_errors=True)
            fresh = self.data.with_suffix(".new")
            shutil.rmtree(fresh, ignore_errors=True)
            self.tool(
                "initdb", "-D", str(fresh), "-U", "vm", "-A", "trust", "-E", "UTF8", "--no-locale"
            )
            fresh.rename(self.data)
        elif self.tool("pg_ctl", "status", *cluster, check=False) == 0:
            self.stop()  # left behind by a crash
        options = (
            f"-c listen_addresses='' -k {self.run} -c max_connections=30 -c max_wal_size=256MB"
        )
        log = str(self.data.parent / "postgres.log")
        self.tool("pg_ctl", "start", "-w", "-t", "60", *cluster, "-l", log, "-o", options)
        base = f"host={self.run} user=vm"
        with psycopg.connect(f"{base} dbname=postgres", autocommit=True) as conn:
            if not conn.execute("SELECT 1 FROM pg_database WHERE datname = 'vm'").fetchone():
                conn.execute("CREATE DATABASE vm")
        return f"{base} dbname=vm"

    def stop(self) -> None:
        self.tool("pg_ctl", "stop", "-w", "-m", "fast", "-D", str(self.data), check=False)

    def close(self) -> None:
        self.stop()
        shutil.rmtree(self.run, ignore_errors=True)


def open_port(host: str, wanted: int) -> socket.socket:
    """The usual port if it is free, otherwise any other."""
    for port in (wanted, 0):
        s = socket.socket()
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind((host, port))
            return s
        except OSError:
            s.close()
    raise RuntimeError("No free port")


def names() -> list[str]:
    """How a phone on the same network can reach this computer."""
    out = []
    if platform.system() == "Darwin":
        done = subprocess.run(
            ["/usr/sbin/scutil", "--get", "LocalHostName"], capture_output=True, text=True
        )
        if done.stdout.strip():
            out.append(done.stdout.strip().lower() + ".local")
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        try:
            probe.connect(("192.0.2.1", 9))  # picks the outgoing interface, sends nothing
            out.append(probe.getsockname()[0])
        except OSError:
            pass
    return [n for n in out if config.local(n)] or ["127.0.0.1"]


def pairing(path: Path) -> str:
    if path.exists():
        return path.read_text().strip()
    letters = "".join(secrets.choice(ALPHABET) for _ in range(8))
    path.write_text(f"{letters[:4]}-{letters[4:]}")
    path.chmod(0o600)
    return path.read_text()


def main() -> None:
    parser = argparse.ArgumentParser(prog="vm.local")
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--postgres", type=Path, required=True, help="directory with bin/")
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--lan", action="store_true", help="allow phones on the same network")
    parser.add_argument("--apple", action="append", default=[], metavar="BUNDLE_ID")
    parser.add_argument("--google", action="append", default=[], metavar="CLIENT_ID")
    parser.add_argument("--offline", action="store_true", help="do not contact the CVE sources")
    args = parser.parse_args()
    args.data = args.data.resolve()
    args.data.mkdir(parents=True, exist_ok=True, mode=0o700)
    logging.basicConfig(
        filename=args.data / "server.log",
        filemode="w",
        level=logging.INFO,
        format="%(asctime)s %(name)s %(message)s",
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)

    stop = threading.Event()
    postgres = Postgres(args.postgres.resolve(), args.data / "postgres")
    try:
        url = postgres.start()
        listener = open_port("0.0.0.0" if args.lan else "127.0.0.1", args.port)
        port = listener.getsockname()[1]
        hosts = names() if args.lan else ["127.0.0.1"]
        config.override(
            config.Settings(
                env="test",
                database_url=url,
                origin=f"http://{hosts[0]}:{port}",
                fake_identity=True,
                apple_audiences=tuple(args.apple),
                google_audiences=tuple(args.google),
                pairing_code=pairing(args.data / "pairing"),
                push="off",
                bootstrap_hours=72,
                history_dir=str(args.data / "history"),
                history_seconds=10,
            ).check()
        )
        db.migrate()
        demo.step("seed")
        server = uvicorn.Server(
            uvicorn.Config("vm.app:app", log_config=None, access_log=False, server_header=False)
        )
        # Signals and a closed stdin both end in one orderly shutdown.
        threading.Thread(target=watch, args=(server,), daemon=True).start()
        worker = threading.Thread(target=jobs.loop, args=(stop, not args.offline), daemon=True)
        worker.start()
        ready = {
            "origin": f"http://127.0.0.1:{port}",
            "addresses": [f"http://{h}:{port}" for h in hosts] if args.lan else [],
            "code": config.settings().pairing_code,
        }

        async def announce():
            print(json.dumps(ready), flush=True)

        serve(server, listener, announce)
        stop.set()
        worker.join(timeout=3)  # an unfinished sync is rolled back and repeated next time
    finally:
        stop.set()
        db.close()
        postgres.close()


def serve(server: uvicorn.Server, listener: socket.socket, announce) -> None:
    import asyncio

    async def run():
        task = asyncio.create_task(server.serve(sockets=[listener]))
        while not server.started and not task.done():
            await asyncio.sleep(0.05)
        if server.started:
            await announce()
        await task

    asyncio.run(run())


def leave(*_) -> None:
    raise SystemExit(0)  # PostgreSQL is stopped in main's finally block


def watch(server: uvicorn.Server) -> None:
    while os.read(0, 4096):  # not sys.stdin, whose lock would abort the exit
        pass
    server.should_exit = True


if __name__ == "__main__":
    # Uvicorn takes over SIGINT and SIGTERM while it runs, then raises them again here.
    signal.signal(signal.SIGTERM, leave)
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    try:
        main()
    except SystemExit as done:
        os._exit(done.code or 0)
    except BaseException:
        traceback.print_exc()
        os._exit(1)
    os._exit(0)  # does not wait for a sync still downloading in the background
