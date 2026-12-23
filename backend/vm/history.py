"""Loads every published CVE once, so that an old product version shows what is already known.

The daily cvelistV5 archive is about 700 MB, far too much for one uninterrupted job. Each call
of step() works for a few seconds, saves its position with the data and leaves the rest for the
next call. A restart continues where the last one stopped. Nothing here notifies anybody.
"""

import logging
import mmap
import re
import shutil
import struct
import time
import zipfile
import zlib
from collections.abc import Iterator
from datetime import date, timedelta
from pathlib import Path

import httpx
from psycopg.types.json import Jsonb

from . import db, engine, ingest
from .config import settings

log = logging.getLogger("vm.history")
RELEASES = "https://github.com/CVEProject/cvelistV5/releases/download"
RECORD = re.compile(r"CVE-(\d{4})-(\d{4,})\.json$")
BATCH = 100
SCORES = 1000
SPACE = 5 << 30  # archive, its unpacked copy and the database
PAUSE = 600

_open: "Records | None" = None
_resume = 0.0


def step(http: httpx.Client | None = None) -> dict:
    """One short piece of work. Returns the saved position, empty when there is nothing to do."""
    global _resume
    if not settings().history_dir or time.monotonic() < _resume:
        return {}
    with db.exclusive("history") as got:
        if not got:
            return {}
        state = _begin()
        if not state:
            return {}
        try:
            return PHASES[state["phase"]](state, http or ingest.client())
        except (httpx.HTTPError, ingest.SourceError, zipfile.BadZipFile, OSError) as error:
            if isinstance(error, zipfile.BadZipFile):
                _clear()
                state = {"phase": "download", "repair": state["repair"]}
            detail = f"{type(error).__name__}: {error}"[:300]
            log.warning("history paused: %s", detail)
            _resume = time.monotonic() + PAUSE
            return _save(state | {"error": detail})


def progress() -> dict:
    """Numbers for monitoring and for the menu of the Mac trial."""
    with db.tx() as conn:
        row = conn.execute("SELECT cursor->'history' h FROM sources WHERE id = 'cve'").fetchone()
    return (row and row["h"]) or {}


def _begin() -> dict | None:
    with db.tx() as conn:
        row = conn.execute("SELECT cursor, error FROM sources WHERE id = 'cve'").fetchone()
    # The regular sync goes first. It covers everything newer than the archive.
    if not row or "fetchTime" not in (row["cursor"] or {}):
        return None
    state = row["cursor"].get("history") or {"phase": "download", "repair": False}
    if state["phase"] == "done":
        if row["error"] is None or ingest.GAP not in row["error"]:
            return None
        # The computer was off for longer than the delta log reaches back.
        state = {"phase": "download", "repair": True}
    return state


def _save(state: dict, conn=None) -> dict:
    if conn is None:
        with db.tx() as conn:
            return _save(state, conn)
    conn.execute(
        "UPDATE sources SET cursor = cursor || %s WHERE id = 'cve'", (Jsonb({"history": state}),)
    )
    return state


def _folder() -> Path:
    path = Path(settings().history_dir)
    path.mkdir(parents=True, exist_ok=True)
    return path


def _clear() -> None:
    global _open
    _open = None
    for path in _folder().glob("cves-*"):
        path.unlink()


def _download(state: dict, http: httpx.Client) -> dict:
    state = {k: v for k, v in state.items() if k != "error"}
    folder = _folder()
    if "date" not in state:
        _clear()
        if shutil.disk_usage(folder).free < SPACE:
            raise OSError("Not enough free disk space for the CVE history")
        with db.tx() as conn:
            state["date"] = _newest(http, db.now(conn).date()).isoformat()
        _save(state)
    outer, part = folder / f"cves-{state['date']}.outer", folder / "cves-unpacking"
    if not outer.exists() and not _fetch(http, state["date"], outer):
        return state
    # The release wraps cves.zip in another archive. Unpacked, it can be read at any position.
    with zipfile.ZipFile(outer) as archive:
        inner = next((n for n in archive.namelist() if n.endswith("cves.zip")), None)
        if not inner:
            raise zipfile.BadZipFile("cves.zip is missing")
        with archive.open(inner) as source, part.open("wb") as target:
            shutil.copyfileobj(source, target, 1 << 20)
    part.replace(folder / f"cves-{state['date']}.zip")
    outer.unlink()
    return _save(state | {"phase": "import", "index": 0})


def _url(day: str) -> str:
    return f"{RELEASES}/cve_{day}_0000Z/{day}_all_CVEs_at_midnight.zip.zip"


def _newest(http: httpx.Client, today: date) -> date:
    for back in range(4):
        day = today - timedelta(days=back)
        if http.head(_url(day.isoformat())).status_code in (200, 302):
            return day
    raise ingest.SourceError("No CVE archive was published in the last days")


def _fetch(http: httpx.Client, day: str, target: Path) -> bool:
    """Continues the download until the time is up. True once the file is complete."""
    part, until = target.with_suffix(".part"), time.monotonic() + settings().history_seconds
    url, r = _url(day), http.head(_url(day))
    if r.status_code == 302:
        # GitHub hands release files to its own storage. No other host is followed.
        url = r.headers["location"]
        host = httpx.URL(url)
        if host.scheme != "https" or not host.host.endswith(".githubusercontent.com"):
            raise ingest.SourceError("Unexpected redirect")
    have = part.stat().st_size if part.exists() else 0
    with http.stream("GET", url, headers={"Range": f"bytes={have}-"}) as r:
        if r.status_code == 416 and have:
            part.replace(target)
            return True
        if r.status_code != 206:
            raise ingest.SourceError(f"HTTP {r.status_code}")
        with part.open("ab") as file:
            for chunk in r.iter_bytes(1 << 20):
                file.write(chunk)
                if time.monotonic() > until:
                    return False
    part.replace(target)
    return True


class Records:
    """Reads the unpacked archive with a few bytes of memory per record.

    zipfile.ZipFile keeps about 1 KB for each of its 450,000 entries, which is too much for a
    small shared server. Only what this archive uses is supported: stored or deflated entries.
    """

    def __init__(self, path: Path):
        self.path = path
        with path.open("rb") as file:
            data = mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ)
        try:
            # Newest first, because recent versions are the ones in use.
            self.keys = sorted(self._entries(data), reverse=True)
        except (struct.error, IndexError) as error:
            raise zipfile.BadZipFile("Unreadable archive index") from error
        finally:
            data.close()

    def __len__(self) -> int:
        return len(self.keys)

    @staticmethod
    def _entries(data: mmap.mmap) -> Iterator[int]:
        end = data.rfind(b"PK\5\6")
        if end < 0:
            raise zipfile.BadZipFile("No archive index")
        count, _, at = struct.unpack_from("<HLL", data, end + 10)
        if data[end - 20 : end - 16] == b"PK\6\7":  # more than 65,535 entries
            (large,) = struct.unpack_from("<Q", data, end - 12)
            count, _, at = struct.unpack_from("<QQQ", data, large + 32)
        for _ in range(count):
            if data[at : at + 4] != b"PK\1\2":
                raise zipfile.BadZipFile("Broken archive index")
            name, extra, comment = struct.unpack_from("<HHH", data, at + 28)
            (offset,) = struct.unpack_from("<L", data, at + 42)
            if offset == 0xFFFFFFFF:
                raise zipfile.BadZipFile("Archive is larger than 4 GB")
            if m := RECORD.search(data[at + 46 : at + 46 + name].decode()):
                yield int(m[1]) << 80 | int(m[2]) << 32 | offset
            at += 46 + name + extra + comment

    def read(self, index: int) -> bytes:
        at = self.keys[index] & 0xFFFFFFFF
        with self.path.open("rb") as file:
            file.seek(at)
            head = file.read(30)
            name, extra = struct.unpack_from("<HH", head, 26)
            file.seek(at + 30 + name + extra)
            method, size = head[8], struct.unpack_from("<L", head, 18)[0]
            body = file.read(size) if size else file.read(1 << 20)
        try:
            return zlib.decompressobj(-15).decompress(body) if method == 8 else body
        except zlib.error as error:
            raise zipfile.BadZipFile("Damaged record") from error


def _records(path: Path) -> Records:
    global _open
    if _open is None or _open.path != path:
        _open = Records(path)
    return _open


def _import(state: dict, http: httpx.Client) -> dict:
    path, until = _folder() / f"cves-{state['date']}.zip", time.monotonic()
    until += settings().history_seconds
    if not path.exists():
        return _save({"phase": "download", "repair": state["repair"]})
    records = _records(path)
    state = {k: v for k, v in state.items() if k != "error"} | {"total": len(records)}
    while state["index"] < len(records):
        upto = min(state["index"] + BATCH, len(records))
        items = ingest.parse(records.read(i) for i in range(state["index"], upto))
        state["index"] = upto
        with db.tx() as conn:
            # The position is saved with the records, so losing the last moment is harmless.
            conn.execute("SET LOCAL synchronous_commit = off")
            fresh = [
                item["cve_id"]
                for item in ingest.newer(conn, items)
                if ingest.store(conn, item, state["repair"]) == "new"
            ]
            _save(state, conn)
        engine.absorb(fresh)
        if time.monotonic() > until and state["index"] < len(records):
            return state
    engine.absorb(None)
    with db.tx() as conn:
        if state["repair"]:
            conn.execute(
                "UPDATE sources SET cursor = cursor || %s, error = NULL WHERE id = 'cve'",
                (Jsonb({"fetchTime": state["date"] + "T00:00:00+00:00"}),),
            )
        state = _save(state | {"phase": "done" if state["repair"] else "scores"}, conn)
    _clear()
    log.info("history complete: %s records", len(records))
    ingest.run("epss", ingest.sync_epss, http)
    return state


def _scores(state: dict, http: httpx.Client) -> dict:
    """Records before about 2024 often have no score of their own. NVD supplies it."""
    _clear()
    page = ingest.nvd_page(http, startIndex=state.get("scores", 0), resultsPerPage=SCORES)
    changed = []
    for cve_id, scores in ingest.nvd_scores(page):
        with db.tx() as conn:
            conn.execute("SET LOCAL synchronous_commit = off")
            if ingest.add_scores(conn, cve_id, scores, live=False):
                changed.append(cve_id)
    engine.absorb(changed)
    state = {k: v for k, v in state.items() if k != "error"}
    state["scores"] = state.get("scores", 0) + page["resultsPerPage"]
    if not page["resultsPerPage"] or state["scores"] >= page["totalResults"]:
        state["phase"] = "done"
    return _save(state)


PHASES = {"download": _download, "import": _import, "scores": _scores}
