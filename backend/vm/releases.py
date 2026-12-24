"""Versions a person can pick for a product.

endoflife.date publishes every release of some 370 well-known products under the MIT licence.
Both archives are fetched whole, so that nobody outside learns which product a person has.
For all other products the versions named in the CVE records themselves are offered.
"""

import io
import json
import re
import tarfile
from collections.abc import Iterator
from datetime import timedelta

import httpx
from psycopg.types.json import Jsonb

from . import db, ingest
from .rules import OPAQUE, fold

HOST = "https://codeload.github.com/endoflife-date"
RELEASES_URL = HOST + "/release-data/tar.gz/refs/heads/main"
NAMES_URL = HOST + "/endoflife.date/tar.gz/refs/heads/master"
EVERY = timedelta(hours=20)
LIMIT = 5000
SIZE = 64 << 20  # unpacked, about ten times today's archives
LEAST = 200
VERSION = re.compile(r"[vV]?\d[\w.()+~-]{0,39}")
CPE = re.compile(r"^ *- cpe: *[\"']?cpe:(?:2\.3:|/)[aoh]:([^:\s\"']+):([^:\s\"']+)", re.M)
# CVE records use these names for a product that is listed under another one.
ALIASES = {
    ("linux", "linux"): "linux-kernel",
    ("linux", "kernel"): "linux-kernel",
    ("f5", "nginxopensource"): "nginx",
    ("nodejs", "node"): "nodejs",
    ("oraclecorporation", "mysqlserver"): "mysql",
    ("oracle", "mysqlserver"): "mysql",
    ("pythonsoftwarefoundation", "cpython"): "python",
    ("python", "cpython"): "python",
    ("rabbitmq", "rabbitmqserver"): "rabbitmq",
    ("openxchangegmbh", "oxdovecotce"): "dovecot",
    ("twbs", "bootstrap"): "bootstrap",
    ("getbootstrap", "bootstrap"): "bootstrap",
    ("expressjs", "express"): "express",
}
# 3.16.0a3 comes before 3.16.0, but the letter of OpenSSL 1.1.1a marks a later fix.
EARLY = re.compile(r"\d[-_.]?((alpha|beta|rc|dev|pre|preview|snapshot)[-_.]?\d*|[ab]\d+)$", re.I)


def letters(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", fold(name))


def _files(raw: bytes, folder: str, ending: str) -> Iterator[tuple[str, bytes]]:
    total = 0
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r|gz") as archive:
        for member in archive:
            total += member.size
            if total > SIZE:
                raise ingest.SourceError("Archive is too large")
            found = re.fullmatch(rf"[^/]+/{folder}/([\w.-]+)\.{ending}", member.name)
            if found and member.isfile():
                yield found[1], archive.extractfile(member).read()


def sync(state: dict, http: httpx.Client | None = None) -> tuple[dict, dict]:
    with db.tx() as conn:
        at = db.now(conn)
    last = ingest.when((state["cursor"] or {}).get("fetched"))
    if last and at - last < EVERY:
        return {}, {}
    http = http or ingest.client()
    try:
        versions = {}
        for key, raw in _files(ingest.fetch(http, RELEASES_URL).content, "releases", "json"):
            found = [v for v in json.loads(raw)["versions"] if VERSION.fullmatch(v)]
            if found:
                versions[key] = sorted(found, key=order, reverse=True)
        rows = []
        for key, raw in _files(ingest.fetch(http, NAMES_URL).content, "products", "md"):
            text = raw.decode()
            title = re.search(r"^title: *(.+?) *$", text, re.M)
            if key in versions and title:
                names = sorted({(letters(a), letters(b)) for a, b in CPE.findall(text)})
                rows.append((key, title[1].strip("\"'"), Jsonb(names), versions[key]))
    except (tarfile.TarError, EOFError) as error:
        raise ingest.SourceError(f"Unreadable archive: {error}") from error
    if len(rows) < LEAST:
        raise ingest.SourceError("Release list shrank unexpectedly")
    with db.tx() as conn:
        conn.execute("DELETE FROM releases")
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO releases VALUES (%s, %s, %s, %s)", rows)
    return {"products": len(rows)}, {"fetched": at.isoformat()}


def order(version: str) -> list[tuple[int, int, str]]:
    """Sorts 8.10 after 8.9, and 9.0rc1 before 9.0 but 1.1.1w after 1.1.1."""
    early = EARLY.search(version)
    head = version[: early.start() + 1] if early else version
    parts = re.findall(r"\d+|[a-z]+", head.lower().removeprefix("v"))
    key = [(2, int(p), "") if p.isdigit() else (1, 0, p) for p in parts]
    if not early:
        return [*key, (0, 1, "")]
    tail = re.findall(r"\d+|[a-z]+", version[early.start() + 1 :].lower())
    return [*key, (0, 0, "".join(p.zfill(6) if p.isdigit() else p for p in tail))]


def match(vendor: str, product: str, rows: list[dict]) -> str | None:
    """The listed product behind a name from the CVE records, or None unless vendor and name fit."""
    v, p = letters(vendor), letters(product)
    if alias := ALIASES.get((v, p)):
        return alias if any(r["id"] == alias for r in rows) else None
    found = []
    for r in rows:
        title, key = letters(r["title"]), letters(r["id"])
        near = [
            (a, b)
            for a, b in r["names"]
            if min(len(a), len(v)) > 2 and (v.startswith(a) or a.startswith(v))
        ]
        if (
            any(p in (b, a + b) for a, b in near)
            or (near and p in (title, key))
            or (p == title and len(v) > 2 and title.startswith(v))
        ):
            found.append((p not in (title, key), r["id"]))
    return min(found)[1] if found else None


def mentioned(ranges: list[dict]) -> list[str]:
    """Versions that CVE records name for a product: affected ones, and those with the fix."""
    out = set()
    for v in ranges:
        if v.get("type", "").casefold() in OPAQUE:
            continue
        texts = [v["from"], v.get("before", ""), v.get("through", "")]
        for text in [*texts, *(c["at"] for c in v.get("changes", []))]:
            # Some records write "< 8.0.0" or ">= 1.2, < 1.4" where one version belongs.
            for part in text.split(","):
                one = re.sub(r"^\s*[<>]?=?\s*", "", part).strip()
                if (
                    VERSION.fullmatch(one)
                    and re.search(r"[1-9]", one)
                    # Not a version: 7.x, 9.0.0-9.7.1, a commit, a package build time, a stand-in for "all"
                    and not re.search(r"(^|\.)x\b|-\d+\.\d|9{5}|\d{10}", one, re.I)
                    and not re.fullmatch(r"(?=.*[a-f])[0-9a-f]{7,}", one)
                    and not EARLY.search(one)
                ):
                    out.add(re.sub(r"^[vV]", "", one))
    return sorted(out, key=order, reverse=True)


def offered(conn, product: dict) -> dict:
    rows = conn.execute("SELECT id, title, names FROM releases").fetchall()
    if key := match(product["vendor_name"], product["name"], rows):
        found = conn.execute("SELECT versions FROM releases WHERE id = %s", (key,)).fetchone()
        return {"source": "releases", "versions": found["versions"][:LIMIT]}
    ranges = conn.execute(
        "SELECT DISTINCT v FROM coverage, jsonb_array_elements(versions) v WHERE product_id = %s",
        (product["id"],),
    )
    return {"source": "records", "versions": mentioned([r["v"] for r in ranges])[:LIMIT]}
