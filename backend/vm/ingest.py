"""Official sources: CVE List V5, CISA KEV, FIRST EPSS and NVD scores.

Requests carry no account data. Source text is stored as data and never interpreted.
"""

import csv
import gzip
import hashlib
import io
import json
import logging
import re
import zipfile
from collections.abc import Iterable, Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import httpx
from psycopg.types.json import Jsonb

from . import db
from .config import secret, settings
from .engine import absorb, queue_change
from .rules import COMPARABLE, OPAQUE, fold

log = logging.getLogger("vm.ingest")
CVE_ID = re.compile(r"CVE-(\d{4})-(\d{4,})")
RAW = "https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves"
KEV_URL = "https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json"
EPSS_URL = "https://epss.empiricalsecurity.com/epss_scores-current.csv.gz"
NVD_URL = "https://services.nvd.nist.gov/rest/json/cves/2.0"
SOURCES = {
    "cve": ("CVE List V5", "https://www.cve.org/", timedelta(hours=2)),
    "kev": (
        "CISA KEV",
        "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
        timedelta(hours=26),
    ),
    "epss": ("FIRST EPSS", "https://www.first.org/epss/", timedelta(hours=50)),
    "nvd": ("NVD", "https://nvd.nist.gov/", timedelta(hours=26)),
    "releases": ("endoflife.date", "https://endoflife.date/", timedelta(days=7)),
}
GAP = "Delta log does not reach the last sync. Run a backfill."
FRESH = timedelta(days=7)
OVERLAP = timedelta(hours=1)
ANY_PLATFORM = {"", "all", "any", "n/a", "na", "unknown", "unspecified", "multiple"}
EMPTY_FIX = {"fixed": [], "steps": {}, "workarounds": {}, "refs": [], "patch": False}


class SourceError(Exception):
    pass


def client(transport: httpx.BaseTransport | None = None) -> httpx.Client:
    # Redirects stay off so that a source cannot point us at another host.
    return httpx.Client(
        timeout=60, transport=transport, headers={"User-Agent": "vulnerability-sync/1.0"}
    )


def fetch(http: httpx.Client, url: str, **kwargs) -> httpx.Response:
    r = http.get(url, **kwargs)
    if r.status_code != 200:
        raise SourceError(f"HTTP {r.status_code}")
    return r


def when(text: str | None) -> datetime | None:
    if not text:
        return None
    try:
        t = datetime.fromisoformat(text)
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=UTC)


# Normalising CVE JSON 5 records


def slug(name: str) -> str:
    """Readable stable id. A short hash keeps names such as C and C++ apart."""
    canonical = " ".join(name.casefold().split())
    base = re.sub(r"[^a-z0-9]+", "-", fold(name)).strip("-")[:60].strip("-")
    if base and base == re.sub(r"[ _./-]+", "-", canonical).strip("-"):
        return base
    return (base or "x") + "-" + hashlib.sha256(canonical.encode()).hexdigest()[:6]


def _texts(items: list[dict]) -> dict[str, str]:
    out: dict[str, str] = {}
    for item in items or []:
        lang = str(item.get("lang", "en")).split("-")[0].casefold()
        if value := str(item.get("value", "")).strip():
            out[lang] = (out[lang] + "\n" + value) if lang in out else value
    return out


def _scores(container: dict, source_id: str) -> list[dict]:
    out = []
    for metric in container.get("metrics", []):
        for name in ("cvssV4_0", "cvssV3_1", "cvssV3_0", "cvssV2_0"):
            data = metric.get(name) or {}
            score = data.get("baseScore")
            if isinstance(score, int | float) and not isinstance(score, bool) and 0 <= score <= 10:
                out.append(
                    {
                        "score": round(float(score), 1),
                        "version": str(data.get("version", name[5:].replace("_", "."))),
                        "sourceId": source_id,
                    }
                )
    return out


def _versions(item: dict) -> list[dict]:
    out = []
    for v in item.get("versions", []):
        row = {
            "from": str(v.get("version", "0")),
            "status": str(v.get("status", "unknown")),
            "type": str(v.get("versionType", "")),
        }
        if "lessThan" in v:
            row["before"] = str(v["lessThan"])
        elif "lessThanOrEqual" in v:
            row["through"] = str(v["lessThanOrEqual"])
        if changes := v.get("changes"):
            row["changes"] = [{"at": str(c["at"]), "status": str(c["status"])} for c in changes]
        out.append(row)
    return out


def _coverage(container: dict, source_id: str) -> list[dict]:
    out = []
    for item in container.get("affected", []):
        vendor = " ".join(str(item.get("vendor", "")).split())[:200]
        product = " ".join(str(item.get("product", "")).split())[:200]
        if product.casefold() in ("", "n/a") or vendor.casefold() in ("", "n/a"):
            continue
        platforms = [str(p).strip()[:200] for p in item.get("platforms", [])]
        if not platforms or any(p.casefold() in ANY_PLATFORM for p in platforms):
            platforms = [None]
        for platform in dict.fromkeys(platforms):
            out.append(
                {
                    "vendor": vendor,
                    "product": product,
                    "source_id": source_id,
                    "platform": platform,
                    "default_status": item.get("defaultStatus"),
                    "versions": _versions(item),
                }
            )
    return out


def _fixed_versions(coverage: list[dict]) -> list[str]:
    out: list[str] = []
    for row in coverage:
        for v in row["versions"]:
            if v["type"].casefold() in OPAQUE or v["type"].casefold() not in COMPARABLE:
                continue
            if v["status"] != "affected":
                continue
            fixes = [c["at"] for c in v.get("changes", []) if c["status"] == "unaffected"]
            if not fixes and re.fullmatch(r"v?\d[\w.+-]*", v.get("before", "")):
                fixes = [v["before"]]
            out += fixes
    return list(dict.fromkeys(out))[:50]


def _remediation(cna: dict, coverage: list[dict], refs: list[dict]) -> tuple[str, dict]:
    """A fix counts as verified only with an official statement next to it."""
    steps, workarounds = _texts(cna.get("solutions")), _texts(cna.get("workarounds"))
    patches = [r["id"] for r in refs if "patch" in r["tags"]]
    advisories = [r["id"] for r in refs if "vendor-advisory" in r["tags"]]
    fixed = _fixed_versions([c for c in coverage if c["source_id"].startswith("cna:")])
    fix = {
        "fixed": fixed,
        "steps": steps,
        "workarounds": workarounds,
        "refs": [*patches, *advisories][:20] or ["cve"],
        "patch": bool(patches),
    }
    if "unsupported-when-assigned" in cna.get("tags", []):
        return "wont_fix", fix
    if patches or (fixed and (steps or advisories)):
        return "fixed", fix
    if workarounds:
        return "workaround_only", fix
    if fixed or steps:
        return "unverified", fix
    return "not_available", fix


def normalize(record: dict) -> dict:
    meta = record["cveMetadata"]
    cve_id, cna = meta["cveId"], record["containers"]["cna"]
    if not CVE_ID.fullmatch(cve_id):
        raise ValueError("Invalid CVE id")
    modified = when(meta.get("dateUpdated")) or when(meta.get("datePublished"))
    if meta["state"] == "REJECTED":
        return {
            "cve_id": cve_id,
            "status": "withdrawn",
            "modified_at": modified,
            "notice": _texts(cna.get("rejectedReasons")),
        }
    if meta["state"] != "PUBLISHED":
        raise ValueError("Unsupported state")
    refs = []
    for ref in cna.get("references", []):
        url = str(ref.get("url", ""))
        if url.startswith("https://") and len(refs) < 30:
            refs.append(
                {
                    "id": f"ref-{len(refs) + 1}",
                    "title": str(ref.get("name") or httpx.URL(url).host)[:200],
                    "url": url,
                    "tags": [str(t) for t in ref.get("tags", [])],
                }
            )
    owner = "cna:" + str(cna.get("providerMetadata", {}).get("shortName", "unknown"))
    containers = [(cna, owner)] + [
        (a, "adp:" + str(a.get("providerMetadata", {}).get("shortName", "unknown")))
        for a in record["containers"].get("adp", [])
    ]
    coverage = [c for box, source in containers for c in _coverage(box, source)]
    scores = [s for box, source in containers for s in _scores(box, source)]
    summaries = _texts(cna.get("descriptions"))
    first = next(iter(summaries.values()), cve_id)
    title = str(cna.get("title") or "").strip()
    if not title:
        title = first if len(first) <= 120 else first[:117].rsplit(" ", 1)[0] + "…"
    status, fix = _remediation(cna, coverage, refs)
    return {
        "cve_id": cve_id,
        "status": "published",
        "published_at": when(meta.get("datePublished")) or modified,
        "modified_at": modified,
        "texts": {
            lang: {"title": title, "summary": text}
            for lang, text in (summaries or {"en": first}).items()
        },
        "cvss": scores,
        "coverage": coverage,
        "refs": refs,
        "fix_status": status,
        "fix": fix,
        "source_id": owner,
        "attacked": next(
            (r["url"] for r in refs if "vendor-advisory" in r["tags"]),
            f"https://www.cve.org/CVERecord?id={cve_id}",
        )
        if attacked(cna, cve_id)
        else None,
    }


# A vendor's own words about attacks. A sentence with a negation, a condition or another CVE
# never counts, so a statement that is only unclear leaves the record as it was.
DOUBT = re.compile(
    r"\b(not|no|never|neither|nor|none|without|unaware|unable|unlikely|if|could|would|might|can"
    r"|cannot|potentially|some of|original vulnerability|proof[- ]of[- ]concept|announcements? or)\b|n't\b",
    re.I,
)
ATTACKED = re.compile(
    r"\baware (of|that)\b.{0,160}\b(exploited|exploitation|malicious use|attacks)\b"
    r"|\baware (of|that)\b.{0,160}\bexploit .{0,40}in[- ]the[- ]wild\b"
    r"|\b(being|been|was|were|is|are) (actively )?exploited in[- ]the[- ]wild\b"
    r"|\bactively exploited\b"
    r"|\b(detected|observed|confirmed) (active |limited )*exploitation\b",
    re.I,
)


def _letters(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", fold(name))


def attacked(cna: dict, cve_id: str) -> bool:
    """True when the vendor states in its own CVE record that attacks happen.

    Only the vendor of an affected product counts. Records written by researchers, databases
    or coordinators may repeat a rumour.
    """
    owner = _letters(str(cna.get("providerMetadata", {}).get("shortName", "")))
    vendors = [_letters(str(a.get("vendor", ""))) for a in cna.get("affected", [])]
    if len(owner) < 4 or not any(v.startswith(owner) for v in vendors):
        return False
    for item in [*cna.get("exploits", []), *cna.get("descriptions", [])]:
        if not str(item.get("lang", "en")).casefold().startswith("en"):
            continue
        text = " ".join(str(item.get("value", "")).split())
        for sentence in re.split(r"(?<=[.!?])\s+(?=[A-Z])", text):
            others = {m[0] for m in CVE_ID.finditer(sentence)} - {cve_id}
            if ATTACKED.search(sentence) and not DOUBT.search(sentence) and not others:
                return True
    return False


# Storing


def _score(*lists: list[dict]) -> float | None:
    return max((s["score"] for items in lists for s in items), default=None)


def history(conn, cve_id: str, event: str, at: datetime) -> None:
    conn.execute(
        "INSERT INTO cve_history (cve_id, event, at) VALUES (%s, %s, %s)", (cve_id, event, at)
    )


def store(conn, item: dict, live: bool = True) -> str:
    """Upsert one record and queue what changed. Returns new, updated, same or skipped.

    live=False is used for the first import, which must not notify anybody.
    """
    at, cve_id = db.now(conn), item["cve_id"]
    # One writer at a time. The history import stores many records in one transaction, and
    # two writers adding the same vendors in another order would block each other.
    conn.execute("SELECT pg_advisory_xact_lock(726402)")
    old = conn.execute("SELECT * FROM cves WHERE cve_id = %s FOR UPDATE", (cve_id,)).fetchone()
    if old and item["modified_at"] < old["modified_at"]:
        return "skipped"
    if item["status"] == "withdrawn":
        if not old:
            return "skipped"
        if old["status"] == "withdrawn":
            return "same"
        notice = item["notice"]
        texts = {
            lang: {"title": t["title"], "summary": notice.get(lang) or t["summary"]}
            for lang, t in old["texts"].items()
        }
        conn.execute(
            "UPDATE cves SET status = 'withdrawn', texts = %s, modified_at = %s, checked_at = %s,"
            " fix_status = 'withdrawn', fix = %s WHERE cve_id = %s",
            (Jsonb(texts), item["modified_at"], at, Jsonb(EMPTY_FIX | {"refs": ["cve"]}), cve_id),
        )
        history(conn, cve_id, "withdrawn", at)
        queue_change(conn, cve_id, "withdrawn", at)
        return "updated"

    kev = conn.execute("SELECT * FROM kev WHERE cve_id = %s", (cve_id,)).fetchone()
    nvd = old["nvd_cvss"] if old else []
    score = _score(item["cvss"], nvd)
    names = {c["product"] for c in item["coverage"]} | {c["vendor"] for c in item["coverage"]}
    words = [cve_id, *(t for x in item["texts"].values() for t in x.values()), *sorted(names)]
    coverage = _link(conn, item["coverage"])
    before = (
        conn.execute(
            "SELECT product_id, source_id, platform, default_status, versions FROM coverage"
            " WHERE cve_id = %s ORDER BY id",
            (cve_id,),
        ).fetchall()
        if old
        else []
    )
    row = {
        "cve_id": cve_id,
        "texts": Jsonb(item["texts"]),
        "search": fold(" ".join(words))[:20000],
        "published_at": item["published_at"],
        "modified_at": item["modified_at"],
        "cvss": Jsonb(item["cvss"]),
        "max_score": score,
        "scored_at": (old and old["scored_at"]) or (at if score is not None else None),
        "fix": Jsonb(item["fix"]),
        "fix_status": item["fix_status"],
        "fixed_at": (old and old["fixed_at"]) or (at if item["fix_status"] == "fixed" else None),
        "refs": Jsonb(item["refs"]),
        "source_id": item["source_id"],
        "at": at,
    }
    conn.execute(
        "INSERT INTO cves (cve_id, texts, search, published_at, modified_at, status, cvss,"
        " max_score, scored_at, fix, fix_status, fixed_at, refs, source_id, first_seen_at,"
        " checked_at) VALUES (%(cve_id)s, %(texts)s, %(search)s, %(published_at)s,"
        " %(modified_at)s, 'published', %(cvss)s, %(max_score)s, %(scored_at)s, %(fix)s,"
        " %(fix_status)s, %(fixed_at)s, %(refs)s, %(source_id)s, %(at)s, %(at)s)"
        " ON CONFLICT (cve_id) DO UPDATE SET texts = excluded.texts, search = excluded.search,"
        " published_at = excluded.published_at, modified_at = excluded.modified_at,"
        " status = 'published', cvss = excluded.cvss, max_score = excluded.max_score,"
        " scored_at = excluded.scored_at, fix = excluded.fix, fix_status = excluded.fix_status,"
        " fixed_at = excluded.fixed_at, refs = excluded.refs, source_id = excluded.source_id,"
        " checked_at = excluded.checked_at",
        row,
    )
    if coverage != before:
        conn.execute("DELETE FROM coverage WHERE cve_id = %s", (cve_id,))
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO coverage (cve_id, product_id, source_id, platform, default_status,"
                " versions) VALUES (%s, %s, %s, %s, %s, %s)",
                [
                    (
                        cve_id,
                        c["product_id"],
                        c["source_id"],
                        c["platform"],
                        c["default_status"],
                        Jsonb(c["versions"]),
                    )
                    for c in coverage
                ],
            )

    # A record that is new to us but old in the world is history, not news.
    news = live and (old is not None or item["published_at"] >= at - FRESH)
    kinds, events = [], []
    if not old:
        events.append("published")
        kinds.append("published")
    else:
        if old["status"] == "withdrawn":
            events.append("reinstated")
            kinds.append("updated")
        if coverage != before:
            events.append("coverage_changed")
            kinds.append("updated")
        if old["fix_status"] != item["fix_status"] and item["fix_status"] != "fixed":
            events.append("remediation_changed")
            kinds.append("updated")
        if old["max_score"] is not None and float(old["max_score"]) != score:
            events.append("score_changed")
            kinds.append("updated")
    if row["scored_at"] == at:
        kinds.append("scored")
        events += ["scored"] if old else []
    if item["fix_status"] == "fixed" and (not old or old["fix_status"] != "fixed"):
        events.append("fix_available")
        # A fix that is already in the first version of a record is part of that news.
        kinds += ["patched"] if old and not old["fixed_at"] else ["updated"] if old else []
    if kev and kev["listed"] and not (old and old["kev"]):
        # A record that arrives after CISA confirmed it still has to announce the exploitation.
        mark_exploited(conn, cve_id, "kev", kev["added_at"], at, announce=news)
    if item.get("attacked"):
        if not (kev and kev["listed"]) and not (old and old["exploited"]):
            confirmed = item["modified_at"]
            mark_exploited(conn, cve_id, "vendor", confirmed, at, news, item["attacked"], True)
    elif old and old["exploited"] and old["exploited_source"].get("record"):
        # The vendor took its statement back. A KEV entry still stands on its own.
        conn.execute("UPDATE cves SET exploited = false WHERE cve_id = %s", (cve_id,))
        if kev and kev["listed"]:
            mark_exploited(conn, cve_id, "kev", kev["added_at"], at, announce=False)
        else:
            events.append("exploitation_retracted")
            kinds.append("updated")
    for event in events:
        history(conn, cve_id, event, at)
    if news:
        for kind in dict.fromkeys(kinds):
            queue_change(conn, cve_id, kind, at)
    if not old:
        return "new"
    return "updated" if events or old["modified_at"] != item["modified_at"] else "same"


def _link(conn, coverage: list[dict]) -> list[dict]:
    out = []
    for c in coverage:
        vendor = slug(c["vendor"])
        product = c.get("product_id") or f"{vendor}:{slug(c['product'])}"
        conn.execute(
            "INSERT INTO vendors VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
            (vendor, c["vendor"], fold(c["vendor"])),
        )
        conn.execute(
            "INSERT INTO products VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING",
            (product, vendor, c["product"], fold(f"{c['vendor']} {c['product']}")),
        )
        row = {"product_id": product}
        row |= {k: c[k] for k in ("source_id", "platform", "default_status", "versions")}
        if row not in out:
            out.append(row)
    return out


def mark_exploited(
    conn,
    cve_id: str,
    source: str,
    confirmed: datetime,
    at: datetime,
    announce: bool,
    url=None,
    record=False,
) -> None:
    """Only CISA KEV or an explicit vendor statement. EPSS, scores and PoCs never reach here."""
    conn.execute(
        "UPDATE cves SET exploited = true, exploited_at = coalesce(exploited_at, %s),"
        " exploited_source = CASE WHEN exploited THEN exploited_source ELSE %s END,"
        " kev = CASE WHEN %s THEN true ELSE kev END, checked_at = %s WHERE cve_id = %s",
        (
            at,
            # record: the statement is part of the CVE record, which can also take it back.
            Jsonb(
                {"id": source, "confirmedAt": confirmed.isoformat(), "url": url, "record": record}
            ),
            source == "kev",
            at,
            cve_id,
        ),
    )
    history(conn, cve_id, "exploitation_confirmed", at)
    if announce:
        queue_change(conn, cve_id, "exploited", at)
        queue_change(conn, cve_id, "updated", at)


# Source runs


def seed_sources(conn) -> None:
    for key, (title, url, stale) in SOURCES.items():
        conn.execute(
            "INSERT INTO sources (id, title, url, stale_after) VALUES (%s, %s, %s, %s)"
            " ON CONFLICT (id) DO UPDATE SET title = excluded.title, url = excluded.url,"
            " stale_after = excluded.stale_after",
            (key, title, url, stale),
        )


def run(source: str, work, *args) -> dict:
    """Records success or failure. Earlier data stays in place when a source is down."""
    with db.exclusive("sync-" + source) as got:
        if not got:
            return {"skipped": "already running"}
        with db.tx() as conn:
            seed_sources(conn)
            state = conn.execute("SELECT * FROM sources WHERE id = %s", (source,)).fetchone()
            conn.execute(
                "UPDATE sources SET attempted_at = %s WHERE id = %s", (db.now(conn), source)
            )
        try:
            result, cursor = work(state, *args)
        except (httpx.HTTPError, SourceError, ValueError, KeyError, OSError) as error:
            detail = f"{type(error).__name__}: {error}"[:300]
            log.warning("source %s failed: %s", source, detail)
            with db.tx() as conn:
                conn.execute("UPDATE sources SET error = %s WHERE id = %s", (detail, source))
            return {"error": detail}
        with db.tx() as conn:
            conn.execute(
                "UPDATE sources SET checked_at = %s, error = NULL,"
                " cursor = coalesce(cursor, '{}') || %s WHERE id = %s",
                (db.now(conn), Jsonb(cursor), source),
            )
        return result


def record_url(cve_id: str) -> str:
    year, number = CVE_ID.fullmatch(cve_id).groups()
    return f"{RAW}/{year}/{number[:-3]}xxx/{cve_id}.json"


def _delta_entries(http: httpx.Client, since: datetime) -> Iterator[dict]:
    """deltaLog.json is newest first and about 30 MB, so stop reading once it is old enough."""
    decoder, buffer, started = json.JSONDecoder(), "", False
    with http.stream("GET", f"{RAW}/deltaLog.json") as r:
        if r.status_code != 200:
            raise SourceError(f"HTTP {r.status_code}")
        for chunk in r.iter_text(1 << 18):
            buffer += chunk
            if not started:
                buffer = buffer.lstrip()
                if not buffer:
                    continue
                if buffer[0] != "[":
                    raise SourceError("Unexpected delta log")
                buffer, started = buffer[1:], True
            while True:
                buffer = buffer.lstrip(" \r\n\t,")
                if buffer.startswith("]"):
                    raise SourceError(GAP)
                try:
                    entry, end = decoder.raw_decode(buffer)
                except json.JSONDecodeError:
                    break
                buffer = buffer[end:]
                yield entry
                if when(entry["fetchTime"]) < since:
                    return
    raise SourceError("Truncated delta log")


def sync_cve(state: dict, http: httpx.Client | None = None) -> tuple[dict, dict]:
    http = http or client()
    head = fetch(http, f"{RAW}/delta.json").json()
    newest = when(head["fetchTime"])
    cursor = when((state["cursor"] or {}).get("fetchTime"))
    live = cursor is not None
    since = (cursor or newest - timedelta(hours=settings().bootstrap_hours)) - OVERLAP
    expected: dict[str, datetime] = {}
    if cursor is None or newest > cursor:
        for entry in _delta_entries(http, since):
            for change in [*entry.get("new", []), *entry.get("updated", [])]:
                if CVE_ID.fullmatch(change["cveId"]):
                    expected.setdefault(change["cveId"], when(change["dateUpdated"]))
    with db.tx() as conn:
        known = {
            r["cve_id"]: r["modified_at"]
            for r in conn.execute(
                "SELECT cve_id, modified_at FROM cves WHERE cve_id = ANY(%s)", (list(expected),)
            )
        }
        wanted = {c: t for c, t in expected.items() if c not in known or (t and known[c] < t)}
        for r in conn.execute(
            "SELECT cve_id, expected FROM retries WHERE source_id = 'cve' AND next_at <= %s"
            " AND attempts < 12",
            (db.now(conn),),
        ):
            wanted.setdefault(r["cve_id"], r["expected"])
    counts = import_records(http, wanted, live)
    absorb(list(wanted))
    return counts, {"fetchTime": newest.isoformat()}


def import_records(http: httpx.Client, wanted: dict, live: bool) -> dict:
    def load(cve_id: str):
        try:
            item = normalize(fetch(http, record_url(cve_id)).json())
            if wanted[cve_id] and item["modified_at"] < wanted[cve_id]:
                raise SourceError("Older copy than announced")
            return cve_id, item, None
        except (httpx.HTTPError, SourceError, ValueError, KeyError, TypeError) as error:
            return cve_id, None, f"{type(error).__name__}: {error}"[:300]

    counts: dict[str, int] = {}
    with ThreadPoolExecutor(8) as workers:
        for cve_id, item, error in workers.map(load, wanted):
            with db.tx() as conn:
                if error:
                    outcome = "retry"
                    conn.execute(
                        "INSERT INTO retries (source_id, cve_id, next_at, expected, error)"
                        " VALUES ('cve', %s, %s, %s, %s) ON CONFLICT (source_id, cve_id)"
                        " DO UPDATE SET attempts = retries.attempts + 1, error = excluded.error,"
                        " expected = excluded.expected, next_at = excluded.next_at"
                        " + interval '5 minutes' * power(2, least(retries.attempts, 8))",
                        (cve_id, db.now(conn) + timedelta(minutes=5), wanted[cve_id], error),
                    )
                else:
                    outcome = store(conn, item, live)
                    conn.execute(
                        "DELETE FROM retries WHERE source_id = 'cve' AND cve_id = %s", (cve_id,)
                    )
            counts[outcome] = counts.get(outcome, 0) + 1
    return counts


def parse(files: Iterable[bytes], counts: dict | None = None) -> list[dict]:
    """Normalises archived records. A malformed one is skipped and leaves a note in the log."""
    items = []
    for raw in files:
        try:
            items.append(normalize(json.loads(raw)))
        except (ValueError, KeyError, TypeError, AttributeError) as error:
            found = CVE_ID.search(raw[:2000].decode(errors="replace"))
            log.warning("archive %s: %s", found and found[0], type(error).__name__)
            if counts is not None:
                counts["invalid"] = counts.get("invalid", 0) + 1
    return items


def newer(conn, items: list[dict]) -> list[dict]:
    """Leaves out records that the regular sync already brought in the same or a later state."""
    known = {
        r["cve_id"]: r["modified_at"]
        for r in conn.execute(
            "SELECT cve_id, modified_at FROM cves WHERE cve_id = ANY(%s)",
            ([i["cve_id"] for i in items],),
        )
    }
    return [i for i in items if i["cve_id"] not in known or i["modified_at"] > known[i["cve_id"]]]


def backfill(path: str, since_year: int = 1999) -> dict:
    """Full import or reconciliation from the official cvelistV5 release archive.

    The first import is silent. Later runs repair gaps and notify only for recent records.
    """
    counts: dict[str, int] = {}
    with db.tx() as conn:
        seed_sources(conn)
        cursor = conn.execute("SELECT cursor FROM sources WHERE id = 'cve'").fetchone()["cursor"]
        live = cursor is not None
    with zipfile.ZipFile(path) as archive:
        inner = [n for n in archive.namelist() if n.endswith("cves.zip")]
        # The daily release wraps cves.zip in another archive.
        with zipfile.ZipFile(io.BytesIO(archive.read(inner[0]))) if inner else archive as records:
            for name in records.namelist():
                match = re.search(r"(CVE-(\d{4})-\d{4,})\.json$", name)
                if not match or int(match[2]) < since_year:
                    continue
                for item in parse([records.read(name)], counts):
                    with db.tx() as conn:
                        outcome = store(conn, item, live)
                    counts[outcome] = counts.get(outcome, 0) + 1
    absorb(None)
    return counts


def sync_kev(state: dict, http: httpx.Client | None = None) -> tuple[dict, dict]:
    http = http or client()
    data = fetch(http, KEV_URL).json()
    listed = {
        v["cveID"]: when(v["dateAdded"])
        for v in data["vulnerabilities"]
        if CVE_ID.fullmatch(v["cveID"])
    }
    if not listed or data["count"] != len(data["vulnerabilities"]):
        raise SourceError("Incomplete KEV catalog")
    first = state["cursor"] is None
    with db.tx() as conn:
        known = {
            r["cve_id"] for r in conn.execute("SELECT cve_id FROM kev WHERE listed").fetchall()
        }
        if len(known) - len(listed) > max(5, len(known) // 10):
            raise SourceError("KEV catalog shrank unexpectedly")
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO kev VALUES (%s, %s, true) ON CONFLICT (cve_id)"
                " DO UPDATE SET added_at = excluded.added_at, listed = true",
                list(listed.items()),
            )
        gone = sorted(known - set(listed))
        conn.execute("UPDATE kev SET listed = false WHERE cve_id = ANY(%s)", (gone,))
        for cve_id in gone:
            at = db.now(conn)
            row = conn.execute(
                "UPDATE cves SET kev = NULL, exploited = exploited_source->>'id' <> 'kev',"
                " checked_at = %s WHERE cve_id = %s AND kev RETURNING cve_id",
                (at, cve_id),
            ).fetchone()
            if row:
                history(conn, cve_id, "exploitation_retracted", at)
                queue_change(conn, cve_id, "updated", at)
        pending = conn.execute(
            "SELECT k.cve_id, k.added_at FROM kev k JOIN cves c USING (cve_id)"
            " WHERE k.listed AND c.kev IS NOT TRUE"
        ).fetchall()
        missing = [
            r["cve_id"]
            for r in conn.execute(
                "SELECT cve_id FROM kev k WHERE listed AND NOT EXISTS"
                " (SELECT FROM cves c WHERE c.cve_id = k.cve_id)"
            )
        ]
    for r in pending:
        with db.tx() as conn:
            mark_exploited(conn, r["cve_id"], "kev", r["added_at"], db.now(conn), not first)
    # An old CVE can become news today, so fetch records we never had.
    fresh = {c: None for c in missing if first or c not in known}
    counts = import_records(http, fresh, live=False) if fresh else {}
    if not first:
        for cve_id in fresh:
            with db.tx() as conn:
                if (
                    conn.execute(
                        "SELECT FROM cves WHERE cve_id = %s AND exploited", (cve_id,)
                    ).fetchone()
                    is not None
                ):
                    at = db.now(conn)
                    queue_change(conn, cve_id, "exploited", at)
                    queue_change(conn, cve_id, "updated", at)
    return (
        {"listed": len(listed), "marked": len(pending), "removed": len(gone)} | counts,
        {"version": data["catalogVersion"]},
    )


def fetch_epss(http: httpx.Client) -> httpx.Response:
    """The current file is a redirect to the dated one beside it. Nothing else is followed."""
    r = http.get(EPSS_URL)
    if r.status_code == 302:
        target = str(httpx.URL(EPSS_URL).join(r.headers.get("Location", "")))
        folder = EPSS_URL.rpartition("/")[0]
        if not re.fullmatch(re.escape(folder) + r"/epss_scores-\d{4}-\d\d-\d\d\.csv\.gz", target):
            raise SourceError("Unexpected redirect")
        return fetch(http, target)
    if r.status_code != 200:
        raise SourceError(f"HTTP {r.status_code}")
    return r


def sync_epss(state: dict, http: httpx.Client | None = None) -> tuple[dict, dict]:
    raw = fetch_epss(http or client()).content
    text = gzip.decompress(raw).decode() if raw[:2] == b"\x1f\x8b" else raw.decode()
    header, _, rest = text.partition("\n")
    found = re.search(r"score_date:([^,\s]+)", header)
    scored = when(found[1]) if found else None
    if not scored:
        raise SourceError("EPSS date is missing")
    last = when((state["cursor"] or {}).get("date"))
    if last and scored <= last:
        return {"updated": 0}, {}
    reader = csv.DictReader(io.StringIO(rest))
    with db.tx() as conn:
        conn.execute("CREATE TEMP TABLE epss_in (cve_id text, score float8) ON COMMIT DROP")
        with conn.cursor().copy("COPY epss_in FROM STDIN") as copy:
            for row in reader:
                value = float(row["epss"])
                if not 0 <= value <= 1:
                    raise SourceError("EPSS value out of range")
                copy.write_row((row["cve"], value))
        # Small daily moves only refresh the number. They never notify.
        done = conn.execute(
            "INSERT INTO epss SELECT * FROM epss_in ON CONFLICT (cve_id)"
            " DO UPDATE SET score = excluded.score WHERE epss.score <> excluded.score"
        )
    return {"updated": done.rowcount}, {"date": scored.isoformat()}


def nvd_page(http: httpx.Client, **params) -> dict:
    key = settings().nvd_key_file
    return fetch(
        http, NVD_URL, headers={"apiKey": secret(key)} if key else {}, params=params
    ).json()


def nvd_scores(page: dict) -> Iterator[tuple[str, list[dict]]]:
    for entry in page["vulnerabilities"]:
        yield (
            entry["cve"]["id"],
            [
                {
                    "score": round(float(m["cvssData"]["baseScore"]), 1),
                    "version": str(m["cvssData"]["version"]),
                    "sourceId": "nvd",
                }
                for name, items in entry["cve"].get("metrics", {}).items()
                if name.startswith("cvssMetric")
                for m in items
                if m.get("source") == "nvd@nist.gov"
            ],
        )


def sync_nvd(state: dict, http: httpx.Client | None = None) -> tuple[dict, dict]:
    """Adds NVD base scores. Affected versions and fixes stay with the CVE record."""
    http = http or client()
    with db.tx() as conn:
        end = db.now(conn)
    start = when((state["cursor"] or {}).get("until")) or end - timedelta(days=1)
    start = max(start - OVERLAP, end - timedelta(days=119))
    index = changed = 0
    while True:
        page = nvd_page(
            http,
            lastModStartDate=start.isoformat(timespec="milliseconds"),
            lastModEndDate=end.isoformat(timespec="milliseconds"),
            startIndex=index,
        )
        for cve_id, scores in nvd_scores(page):
            with db.tx() as conn:
                changed += add_scores(conn, cve_id, scores)
        index += page["resultsPerPage"]
        if index >= page["totalResults"] or not page["resultsPerPage"]:
            break
    return {"updated": changed}, {"until": end.isoformat()}


def add_scores(conn, cve_id: str, scores: list[dict], live: bool = True) -> int:
    old = conn.execute("SELECT * FROM cves WHERE cve_id = %s FOR UPDATE", (cve_id,)).fetchone()
    if not old or old["status"] == "withdrawn" or old["nvd_cvss"] == scores:
        return 0
    at, best = db.now(conn), _score(old["cvss"], scores)
    first = old["scored_at"] is None and best is not None
    conn.execute(
        "UPDATE cves SET nvd_cvss = %s, max_score = %s, scored_at = coalesce(scored_at, %s),"
        " checked_at = %s WHERE cve_id = %s",
        (Jsonb(scores), best, at if first else None, at, cve_id),
    )
    was = None if old["max_score"] is None else float(old["max_score"])
    if best != was:
        history(conn, cve_id, "scored" if first else "score_changed", at)
        if live:
            queue_change(conn, cve_id, "scored" if first else "updated", at)
    return 1


def confirm_vendor_exploitation(cve_id: str, url: str, confirmed: datetime) -> None:
    """Operator action for a vendor bulletin that states exploitation in the wild."""
    if not url.startswith("https://"):
        raise ValueError("An HTTPS vendor bulletin is required")
    with db.tx() as conn:
        if not conn.execute("SELECT FROM cves WHERE cve_id = %s FOR UPDATE", (cve_id,)).rowcount:
            raise ValueError("Unknown CVE")
        mark_exploited(conn, cve_id, "vendor", confirmed, db.now(conn), True, url)


JOBS = {"cve": sync_cve, "kev": sync_kev, "epss": sync_epss, "nvd": sync_nvd}
