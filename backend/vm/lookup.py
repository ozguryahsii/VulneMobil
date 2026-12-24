"""Vulnerabilities of one product version, for the guest view. Reads no account table."""

import hashlib
import re
from datetime import datetime

from . import engine, feed, releases
from .errors import ApiError
from .rules import assess, fold, unknown, upstream
from .text import REASONS, pick

CATALOG = (
    "SELECT p.*, v.name AS vendor_name, v.search AS vendor_search"
    " FROM products p JOIN vendors v ON v.id = p.vendor_id"
)
COUNT = "(SELECT count(DISTINCT cve_id) FROM coverage c WHERE c.product_id = p.id)::int"
MOST = 100
# "NGINX Open Source" and "ASP.NET Core 8.0" are the product itself, "NGINX Ingress" is not.
SAME = re.compile(r"(opensource|oss|enterprise|server|core|cms|project|\d{2,3})?")


def product(row: dict) -> dict:
    out = {
        "id": row["id"],
        "name": row["name"],
        "vendorId": row["vendor_id"],
        "vendorName": row["vendor_name"],
    }
    return out | ({"cveCount": -row["rare"]} if "rare" in row else {})


def names(cpe: str) -> tuple[str, str]:
    """Vendor and product of a CPE 2.3 name. The version in it is not used."""
    parts = re.split(r"(?<!\\):", cpe)
    if len(parts) < 5 or parts[:2] != ["cpe", "2.3"] or parts[2] not in ("a", "o", "h"):
        raise ApiError("validation", ["query.cpe"])
    vendor, name = (re.sub(r"\\(.)", r"\1", p).replace("_", " ") for p in parts[3:5])
    if not releases.letters(vendor) or not releases.letters(name):
        raise ApiError("validation", ["query.cpe"])
    return vendor, name


def by_cpe(conn, cpe: str) -> list[dict]:
    """Catalog entries behind a CPE name. The catalog comes from CVE records, which write
    the same product as "nginx" of "F5" and as "NGINX Open Source" of "F5 Networks"."""
    vendor, name = names(cpe)
    v, p = releases.letters(vendor), releases.letters(name)
    listed = conn.execute("SELECT id, title, names FROM releases").fetchall()
    key = releases.match(vendor, name, listed)
    # Every word of the product has to appear, in this order. The exact comparison follows.
    words = [w for w in re.findall(r"[a-z0-9]+", fold(name)) if len(w) > 1] or [p]
    patterns = ["%" + "%".join(words) + "%"]
    own = [r for r in listed if r["id"] == key]
    patterns += [feed.like(r["title"]) for r in own]
    rows = conn.execute(f"{CATALOG} WHERE p.search LIKE ANY(%s)", (patterns,)).fetchall()

    def fits(row: dict) -> bool:
        a, b = releases.letters(row["vendor_name"]), releases.letters(row["name"])
        near = min(len(a), len(v)) > 1 and (a.startswith(v) or v.startswith(a))
        tails = [x.removeprefix(p) for x in (b, b.removeprefix(v)) if x.startswith(p)]
        return (near and any(SAME.fullmatch(t) for t in tails)) or (
            releases.match(row["vendor_name"], row["name"], own) is not None
        )

    ids = [r["id"] for r in rows if fits(r)]
    return conn.execute(
        f"SELECT * FROM (SELECT p.*, -{COUNT} AS rare FROM ({CATALOG}) AS p WHERE id = ANY(%s))"
        " AS found ORDER BY rare, id LIMIT %s",
        (ids, MOST),
    ).fetchall()


def vulnerabilities(
    conn,
    row: dict,
    version: str | None,
    distro: str | None,
    cursor: str | None,
    limit: int,
    lang: str,
    at: datetime,
) -> dict:
    """What affects the version, worst first, then what the sources leave open."""
    version = None if unknown(version) else version.strip()
    asked = repr((row["id"], version, distro))
    scope = "product:" + hashlib.sha256(asked.encode()).hexdigest()[:12]
    last = feed.decode(cursor, scope, 4)
    if last and not (
        type(last[0]) is int and type(last[1]) in (int, float) and type(last[2]) in (int, float)
    ):
        raise ApiError("validation", ["cursor"])
    cves = conn.execute(
        "SELECT cve_id, max_score, exploited, fix_status, published_at FROM cves"
        " WHERE status = 'published'"
        " AND cve_id IN (SELECT cve_id FROM coverage WHERE product_id = %s)",
        (row["id"],),
    ).fetchall()
    rows = engine.coverage_of(conn, [c["cve_id"] for c in cves], row["id"])
    found = []
    for c in cves:
        impact, _, reasons = assess(
            version and upstream(version),
            distro,
            rows.get((c["cve_id"], row["id"]), []),
            c["fix_status"] == "conflicting",
        )
        if impact in ("affected", "possible"):
            score = -1.0 if c["max_score"] is None else float(c["max_score"])
            place = (int(impact != "affected"), -score, -c["published_at"].timestamp(), c["cve_id"])
            found.append((place, impact, c["exploited"], reasons))
    found.sort(key=lambda f: f[0])
    try:
        rest = [f for f in found if not last or f[0] > tuple(last)]
    except TypeError as error:
        raise ApiError("validation", ["cursor"]) from error
    shown = rest[:limit]
    ids = [f[0][3] for f in shown]
    full = {
        c["cve_id"]: c
        for c in conn.execute("SELECT * FROM cves WHERE cve_id = ANY(%s)", (ids,)).fetchall()
    }
    cards = feed.render(conn, [full[i] for i in ids], lang, at)
    return {
        "product": product(row | {"rare": -len(cves)}),
        "version": version,
        "affected": sum(f[1] == "affected" for f in found),
        "possible": sum(f[1] == "possible" for f in found),
        "items": [
            {
                "cve": card,
                "impact": impact,
                "exploited": exploited,
                "reasons": [pick(REASONS[r], lang) for r in reasons],
            }
            for card, (_, impact, exploited, reasons) in zip(cards, shown, strict=True)
        ],
        "nextCursor": feed.encode(list(shown[-1][0]), scope) if len(rest) > limit else None,
        "asOf": at,
    }
