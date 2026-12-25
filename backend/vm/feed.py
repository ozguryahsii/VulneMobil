"""Read side: CVE rendering, the public feed and the personal feed."""

import base64
import hashlib
import json
from datetime import datetime

from .errors import ApiError
from .rules import COMPARABLE, LEVELS, NAMES, OPAQUE, RULE_VERSION, delivery, fold
from .text import ALERTS, FIX, MISSING, REASONS, pick

SEVERITY = {
    "critical": "c.max_score >= 9",
    "high": "c.max_score >= 7 AND c.max_score < 9",
    "medium": "c.max_score >= 4 AND c.max_score < 7",
    "low": "c.max_score > 0 AND c.max_score < 4",
    "none": "c.max_score = 0",
    "unscored": "c.max_score IS NULL",
}
FIXES = {
    "fixed",
    "workaround_only",
    "not_available",
    "conflicting",
    "unverified",
    "wont_fix",
    "withdrawn",
}


def encode(values: list, scope: str) -> str:
    raw = json.dumps([scope, *values], default=str, separators=(",", ":"))
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def decode(cursor: str | None, scope: str, size: int) -> list | None:
    """A cursor is only a position in the caller's own list. It carries no permissions."""
    if cursor is None:
        return None
    try:
        values = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
        if not isinstance(values, list) or len(values) != size + 1 or values[0] != scope:
            raise ValueError
    except ValueError as error:
        raise ApiError("validation", ["cursor"]) from error
    return values[1:]


def moment(value) -> datetime:
    try:
        parsed = datetime.fromisoformat(value)
        if parsed.tzinfo is None:
            raise ValueError
        return parsed
    except (TypeError, ValueError) as error:
        raise ApiError("validation", ["cursor"]) from error


def page(rows: list, limit: int, key, scope: str, render, at: datetime) -> dict:
    more = len(rows) > limit
    rows = rows[:limit]
    return {
        "items": [render(r) for r in rows],
        "nextCursor": encode(key(rows[-1]), scope) if more else None,
        "asOf": at,
    }


# Rendering


def source_state(conn, at: datetime) -> dict:
    out = {}
    for s in conn.execute("SELECT * FROM sources ORDER BY id"):
        checked = s["checked_at"]
        fresh = checked is not None and at - checked <= s["stale_after"]
        out[s["id"]] = s | {"available": fresh and s["error"] is None}
    return out


def _ranges(row: dict) -> list[dict]:
    """An empty limit means that the source gives none, or one this shape cannot express."""
    product = {"productId": row["product_id"], "productName": row["name"]}
    out = []
    for v in row["versions"]:
        kind = v.get("type", "").casefold()
        if v["status"] != "affected" or kind in OPAQUE:
            continue
        plain = kind in COMPARABLE
        until = v.get("before", "") if plain else ""
        last = v.get("through") or ("" if "before" in v else v["from"])
        out.append(
            product
            | ({"untilInclusive": last} if last not in ("", "0", "*", "unspecified") else {})
            | {
                "fromInclusive": "" if v["from"] in ("0", "*", "unspecified") else v["from"],
                "untilExclusive": "" if until in ("*", "unspecified") else until,
                "platform": row["platform"],
            }
        )
    empty = {"fromInclusive": "", "untilExclusive": "", "platform": row["platform"]}
    return out or [product | empty]


def _localized(texts: dict, lang: str):
    return texts.get(lang) or texts.get("en") or next(iter(texts.values()), None)


def title(c: dict, lang: str) -> str:
    text = _localized(c["texts"], lang)
    return text["title"] if text else ""


def _remediation(c: dict, lang: str) -> dict:
    fix, status = c["fix"], c["fix_status"]
    fixed = status in ("fixed", "unverified", "conflicting")
    steps = [s] if (s := _localized(fix["steps"], lang)) and status != "withdrawn" else []
    if status == "fixed" and not steps:
        steps = (
            [pick(FIX["step"], lang).format(v=", ".join(fix["fixed"]))]
            if fix["fixed"]
            else [pick(FIX["patch_link"], lang)]
        )
    workaround = _localized(fix["workarounds"], lang)
    return {
        "status": status,
        "fixedVersions": fix["fixed"] if fixed else [],
        "patchIds": [],
        "steps": steps,
        "workarounds": [workaround] if workaround and status != "withdrawn" else [],
        "verification": fix.get("verification", {}).get(lang)
        or ([pick(FIX["verify"], lang)] if status == "fixed" and fix["fixed"] else []),
        "sourceRefs": fix["refs"],
        "checkedAt": c["checked_at"],
    }


def render(conn, rows: list[dict], lang: str, at: datetime, user_id=None) -> list[dict]:
    """user_id=None renders the guest view, where matches stay empty by construction."""
    ids = [c["cve_id"] for c in rows]
    likely = {
        r["cve_id"]: r["score"]
        for r in conn.execute("SELECT * FROM epss WHERE cve_id = ANY(%s)", (ids,))
    }
    rows = [c | {"epss": likely.get(c["cve_id"])} for c in rows]
    coverage: dict[str, list] = {}
    for r in conn.execute(
        "SELECT v.*, p.name FROM coverage v JOIN products p ON p.id = v.product_id"
        " WHERE cve_id = ANY(%s) ORDER BY cve_id, v.id",
        (ids,),
    ):
        items = coverage.setdefault(r["cve_id"], [])
        items += [x for x in _ranges(r) if x not in items]
    matches: dict[str, list] = {}
    if user_id:
        for f in conn.execute(
            "SELECT f.* FROM findings f JOIN inventory i ON i.id = f.inventory_id"
            " WHERE f.user_id = %s AND f.cve_id = ANY(%s) ORDER BY i.created_at, i.id",
            (user_id, ids),
        ):
            matches.setdefault(f["cve_id"], []).append(
                {
                    "inventoryId": str(f["inventory_id"]),
                    "impact": f["impact"],
                    "missing": [pick(MISSING[m], lang) for m in f["missing"]],
                    "reasons": [pick(REASONS[r], lang) for r in f["reasons"]],
                    "priority": NAMES[f["priority"]],
                    "ruleVersion": RULE_VERSION,
                    "status": "open"
                    if f["status"] == "deferred" and f["until"] <= at
                    else f["status"],
                }
            )
    state = source_state(conn, at)
    out = []
    for c in rows:
        text = _localized(c["texts"], lang)
        out.append(
            {
                "cveId": c["cve_id"],
                "title": text["title"],
                "summary": text["summary"],
                "publishedAt": c["published_at"],
                "modifiedAt": c["modified_at"],
                "status": c["status"],
                "products": coverage.get(c["cve_id"], []),
                # Clients show the first entry, so the deciding score leads.
                "cvss": sorted(c["cvss"] + c["nvd_cvss"], key=lambda s: -s["score"]),
                "epss": c["epss"],
                "epssAt": state["epss"]["cursor"]["date"] if c["epss"] is not None else None,
                "kev": c["kev"],
                "sources": _sources(c, state),
                "remediation": _remediation(c, lang),
                "matches": matches.get(c["cve_id"], []),
            }
        )
    return out


def _sources(c: dict, state: dict) -> list[dict]:
    demo = c["cve_id"].startswith("CVE-2099-")
    key = "demo" if demo else "cve"
    main = state.get(key) or {"available": False, "title": "CVE List V5"}
    out = [
        {
            "id": "demo" if demo else "cve",
            "title": main["title"],
            "url": None if demo else f"https://www.cve.org/CVERecord?id={c['cve_id']}",
            "checkedAt": c["checked_at"],
            "available": main["available"],
        }
    ]
    proof = c["exploited_source"]
    if c["exploited"] and proof and not demo:
        kev = proof["id"] == "kev"
        out.append(
            {
                "id": proof["id"],
                "title": "CISA KEV" if kev else "Vendor exploitation notice",
                "url": state["kev"]["url"] if kev else proof["url"],
                "checkedAt": proof["confirmedAt"],
                "available": state["kev"]["available"] if kev else True,
            }
        )
    if c["epss"] is not None:
        out.append(
            {
                "id": "epss",
                "title": "FIRST EPSS",
                "url": state["epss"]["url"],
                "checkedAt": state["epss"]["cursor"]["date"],
                "available": state["epss"]["available"],
            }
        )
    return out + [
        {
            "id": r["id"],
            "title": r["title"],
            "url": r["url"],
            "checkedAt": c["checked_at"],
            "available": main["available"],
        }
        for r in c["refs"]
    ]


# Queries


def like(text: str) -> str:
    return "%" + escape(fold(text)) + "%"


def escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def public_feed(conn, q: str, cursor: str | None, limit: int, lang: str, at: datetime) -> dict:
    scope = "public:" + fold(q)
    where, args = ["true"], {"n": limit + 1}
    if fold(q):
        where.append("c.search LIKE %(q)s")
        args["q"] = like(q)
    if last := decode(cursor, scope, 2):
        where.append("(c.published_at, %(id)s) < (%(at)s, c.cve_id)")
        args |= {"at": moment(last[0]), "id": str(last[1])}
    rows = conn.execute(
        f"SELECT c.* FROM cves c WHERE {' AND '.join(where)}"
        " ORDER BY c.published_at DESC, c.cve_id LIMIT %(n)s",
        args,
    ).fetchall()
    out = page(rows, limit, lambda r: [r["published_at"].isoformat(), r["cve_id"]], scope, dict, at)
    out["items"] = render(conn, out["items"], lang, at)
    return out


# Order, and the rows after a cursor. The general feed follows an index in each of them.
SORTS = {
    "published": (
        "c.published_at DESC, c.cve_id",
        "(c.published_at, %(id)s) < (%(at)s, c.cve_id)",
        ("published_at", "cve_id"),
    ),
    "modified": (
        "c.modified_at DESC, c.cve_id",
        "(c.modified_at, %(id)s) < (%(at)s, c.cve_id)",
        ("modified_at", "cve_id"),
    ),
    "cve": (
        "left(c.cve_id, 8) DESC, length(c.cve_id) DESC, c.cve_id DESC",
        "(left(c.cve_id, 8), length(c.cve_id), c.cve_id)"
        " < (left(%(id)s::text, 8), length(%(id)s::text), %(id)s::text)",
        ("cve_id",),
    ),
    # Records without a score come last.
    "score": (
        "coalesce(c.max_score, -1) DESC, c.published_at DESC, c.cve_id",
        "(coalesce(c.max_score, -1), c.published_at, %(id)s)"
        " < (%(score)s::numeric, %(at)s, c.cve_id)",
        ("max_score", "published_at", "cve_id"),
    ),
}


def _position(row: dict, columns: tuple) -> list:
    out = []
    for name in columns:
        value = row[name]
        if name == "max_score":
            value = -1 if value is None else float(value)
        out.append(value.isoformat() if isinstance(value, datetime) else value)
    return out


def _after(last: list, columns: tuple) -> dict:
    values: dict = {}
    for name, value in zip(columns, last, strict=True):
        if name == "cve_id":
            values["id"] = str(value)
        elif name == "max_score":
            if type(value) not in (int, float) or not -1 <= value <= 10:
                raise ApiError("validation", ["cursor"])
            values["score"] = value
        else:
            values["at"] = moment(value)
    return values


# Best open finding per CVE. rank 0 affects the user, 1 needs a check, 2 is the general feed.
MINE = """WITH mine AS (
  SELECT f.cve_id,
    min(CASE f.impact WHEN 'affected' THEN 0 WHEN 'possible' THEN 1 ELSE 2 END) AS rank,
    max(f.priority) AS level
  FROM findings f JOIN cves w ON w.cve_id = f.cve_id AND w.status = 'published'
  WHERE f.user_id = %(user)s AND f.priority > 0
    AND (f.status = 'open' OR (f.status = 'deferred' AND f.until <= %(now)s))
  GROUP BY f.cve_id)"""


def personal_feed(conn, user_id, f: dict, lang: str, at: datetime) -> dict:
    where: list[str] = []
    args: dict = {"user": user_id, "now": at, "n": f["limit"] + 1}
    if fold(f["q"]):
        where.append("c.search LIKE %(q)s")
        args["q"] = like(f["q"])
    if f["severity"]:
        where.append(SEVERITY[f["severity"]])
    if f["priority"]:
        where.append("coalesce(m.level, 0) = %(level)s")
        args["level"] = LEVELS[f["priority"]]
    if f["kev"] is not None:
        where.append("c.kev IS " + ("TRUE" if f["kev"] else "FALSE"))
    if f["exploited"] is not None:
        # false means that nobody has reported exploitation, not that it is impossible.
        where.append("c.exploited" if f["exploited"] else "NOT c.exploited")
    if f["fixStatus"]:
        where.append("c.fix_status = %(fix)s")
        args["fix"] = f["fixStatus"]
    if f["bookmarked"] is not None:
        where.append(
            ("" if f["bookmarked"] else "NOT ")
            + "EXISTS (SELECT FROM bookmarks b WHERE b.user_id = %(user)s AND b.cve_id = c.cve_id)"
        )
    if f["since"]:
        where.append("c.published_at >= %(since)s")
        args["since"] = f["since"]
    if f["productId"]:
        where.append(
            "EXISTS (SELECT FROM coverage v WHERE v.cve_id = c.cve_id"
            " AND v.product_id = %(product)s)"
        )
        args["product"] = f["productId"]
    if f["vendorId"]:
        where.append(
            "EXISTS (SELECT FROM coverage v JOIN products p ON p.id = v.product_id"
            " WHERE v.cve_id = c.cve_id AND p.vendor_id = %(vendor)s)"
        )
        args["vendor"] = f["vendorId"]
    if f["scope"] == "personal":
        where.append("m.cve_id IS NOT NULL")
    if f["scope"] == "following":
        where.append(
            "EXISTS (SELECT FROM subscriptions s WHERE s.user_id = %(user)s AND ("
            "(s.kind = 'solution' AND s.target_id = c.cve_id) OR EXISTS (SELECT FROM coverage v"
            " JOIN products p ON p.id = v.product_id WHERE v.cve_id = c.cve_id AND"
            " ((s.kind = 'product' AND s.target_id = p.id)"
            " OR (s.kind = 'vendor' AND s.target_id = p.vendor_id)))))"
        )
    limit, sort = f["limit"], f["sort"]
    identity = {k: str(v) for k, v in f.items() if k not in ("cursor", "limit") and v is not None}
    scope = "feed:" + hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()[:12]

    def query(extra: list[str], order: str, values: dict, count: int) -> list[dict]:
        condition = " AND ".join([*where, *extra]) or "true"
        return conn.execute(
            f"{MINE} SELECT c.*, coalesce(m.rank, 2) AS rank, coalesce(m.level, 0) AS level"
            f" FROM cves c LEFT JOIN mine m USING (cve_id) WHERE {condition}"
            f" ORDER BY {order} LIMIT %(n)s",
            args | values | {"n": count},
        ).fetchall()

    if sort != "personal":
        order, after, columns = SORTS[sort]
        last = decode(f["cursor"], scope, len(columns))
        values = _after(last, columns) if last else {}
        rows = query([after] if last else [], order, values, limit + 1)
        out = page(rows, limit, lambda r: _position(r, columns), scope, dict, at)
    else:
        last = decode(f["cursor"], scope, 4)
        rows = []
        values = {}
        if last:
            if last[0] not in (0, 1, 2) or last[1] not in range(5):
                raise ApiError("validation", ["cursor"])
            values = {
                "rank": last[0],
                "last": last[1],
                "at": moment(last[2]),
                "id": str(last[3]),
            }
        if not last or last[0] < 2:
            extra = ["m.cve_id IS NOT NULL"]
            if last:
                extra.append(
                    "(m.rank, -m.level, %(at)s, c.cve_id)"
                    " > (%(rank)s, -(%(last)s::int), c.published_at, %(id)s)"
                )
            order = "m.rank, m.level DESC, c.published_at DESC, c.cve_id"
            rows = query(extra, order, values, limit + 1)
        if len(rows) <= limit:
            # The general part follows the published_at index instead of sorting every CVE.
            extra = ["m.cve_id IS NULL"]
            if last and last[0] == 2:
                extra.append("(c.published_at, %(id)s) < (%(at)s, c.cve_id)")
            rows += query(extra, "c.published_at DESC, c.cve_id", values, limit + 1 - len(rows))
        out = page(
            rows,
            limit,
            lambda r: [r["rank"], r["level"], r["published_at"].isoformat(), r["cve_id"]],
            scope,
            dict,
            at,
        )
    out["items"] = render(conn, out["items"], lang, at, user_id)
    return out


# Alerts

ALERT_SQL = """SELECT a.*, c.max_score, c.exploited AS is_exploited, c.status AS cve_status,
  c.exploited_source, (SELECT concat_ws(' ', p.name, i.version)
    FROM findings f JOIN inventory i ON i.id = f.inventory_id
    JOIN products p ON p.id = i.product_id WHERE f.user_id = a.user_id AND f.cve_id = a.cve_id
    AND f.priority > 0 ORDER BY f.priority DESC, i.created_at LIMIT 1) AS product
  FROM alerts a JOIN cves c USING (cve_id) WHERE a.user_id = %(user)s"""


def alert(a: dict, lang: str) -> dict:
    def say(key: str, **values) -> str:
        return pick(ALERTS[key], lang).format(**values)

    if a["cve_status"] == "withdrawn":
        reason = say("withdrawn")
    else:
        product = a["product"] or ("the product" if lang == "en" else "ürün")
        parts = [] if a["event"] == "exploited" else [say(a["event"], p=product, s=a["max_score"])]
        if a["general"] and a["event"] != "general":
            parts.append(say("general", s=a["max_score"]))
        if a["event"] != "patch" and a["is_exploited"]:
            source = (
                "CISA KEV"
                if a["exploited_source"]["id"] == "kev"
                else ("vendor bulletin" if lang == "en" else "üretici bülteni")
            )
            parts += [say("exploited"), say("source", src=source)]
        reason = " ".join(parts)
    return {
        "id": str(a["id"]),
        "cveId": a["cve_id"],
        "event": a["event"],
        "reason": reason,
        "createdAt": a["notify_at"] or a["created_at"],
        "read": a["read"],
        "snoozeUntil": a["snooze_until"],
        "revision": a["revision"],
    }


def deliverable(conn, user_id, since: datetime, at: datetime) -> list[str]:
    """Alerts that became due in (since, at]. Used by the Mac app while it is open."""
    from .engine import CVE_FIELDS, context

    prefs = conn.execute("SELECT * FROM preferences WHERE user_id = %s", (user_id,)).fetchone()
    rows = conn.execute(
        "SELECT * FROM alerts WHERE user_id = %s AND NOT read AND cancelled_at IS NULL"
        " AND snooze_until IS NULL AND notify_at <= %s AND notify_at > %s - interval '2 days'"
        " ORDER BY notify_at DESC LIMIT 500",
        (user_id, at, since),
    ).fetchall()
    now, summary = [], []
    for a in rows:
        cve = conn.execute(
            f"SELECT {CVE_FIELDS} FROM cves WHERE cve_id = %s", (a["cve_id"],)
        ).fetchone()
        how, due = delivery(prefs, a, cve, context(conn, user_id, a["cve_id"], at), a["notify_at"])
        if how != "off" and since < due <= at:
            (summary if how == "digest" else now).append(a)
    # A summary is one notification. Its most important alert stands for the rest.
    summary.sort(key=lambda a: -LEVELS.get(a["event"], 1))
    return [str(a["id"]) for a in [*now, *summary[:1]]]
