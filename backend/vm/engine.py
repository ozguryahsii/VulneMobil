"""Findings, alert deduplication and push scheduling.

Every function that writes account data expects the caller to hold lock_user() in the
same transaction. That makes deduplication atomic and gives desktop polling a consistent
watermark, because notify_at is read from the clock only after the lock is held.
"""

import json
import logging
import uuid
from datetime import datetime, timedelta

from psycopg.types.json import Jsonb

from . import db
from .config import settings
from .rules import LEVELS, NAMES, assess, delivery, prioritize, qualifies, unknown

log = logging.getLogger("vm.engine")
MAX_ATTEMPTS = 10
CVE_FIELDS = "cve_id, status, max_score, exploited, fix_status"


def lock_user(conn, user_id) -> datetime | None:
    """Serialises writes for one account. None when the account is gone."""
    row = conn.execute("SELECT id FROM users WHERE id = %s FOR UPDATE", (user_id,)).fetchone()
    return db.now(conn) if row else None


def coverage_of(conn, cve_ids: list[str], product_id: str | None = None) -> dict:
    rows = conn.execute(
        "SELECT cve_id, product_id, source_id, platform, default_status, versions FROM coverage"
        " WHERE cve_id = ANY(%s) AND (%s::text IS NULL OR product_id = %s) ORDER BY id",
        (cve_ids, product_id, product_id),
    )
    out: dict = {}
    for r in rows:
        out.setdefault((r["cve_id"], r["product_id"]), []).append(r)
    return out


def judge(unit: dict, cve: dict, rows: list[dict]) -> dict:
    if cve["status"] == "withdrawn":
        return {"impact": "none", "priority": 0, "missing": [], "reasons": ["withdrawn"]}
    impact, missing, reasons = assess(
        unit["version"], unit["platform"], rows, cve["fix_status"] == "conflicting"
    )
    level = prioritize(
        impact, cve["max_score"], cve["exploited"], unit["internet"], unit["critical"]
    )
    if impact in ("affected", "possible"):
        extra = (("exploited", cve["exploited"]), ("internet", unit["internet"]))
        reasons = reasons + [n for n, on in (*extra, ("critical", unit["critical"])) if on]
    return {"impact": impact, "priority": LEVELS[level], "missing": missing, "reasons": reasons}


def evaluate_unit(conn, unit: dict, cves: list[dict], at: datetime, moved: bool = False) -> None:
    """Refresh findings of one installation. moved means its version or platform changed."""
    ids = [c["cve_id"] for c in cves]
    coverage = coverage_of(conn, ids, unit["product_id"])
    old = {
        f["cve_id"]: f
        for f in conn.execute(
            "SELECT * FROM findings WHERE inventory_id = %s AND cve_id = ANY(%s)", (unit["id"], ids)
        )
    }
    insert, update, drop = [], [], []
    for cve in cves:
        rows = coverage.get((cve["cve_id"], unit["product_id"]), [])
        new = judge(unit, cve, rows)
        before = old.get(cve["cve_id"])
        if before is None:
            if new["impact"] != "none":
                insert.append(
                    (
                        uuid.uuid4(),
                        unit["user_id"],
                        unit["id"],
                        cve["cve_id"],
                        new["impact"],
                        new["priority"],
                        Jsonb(new["missing"]),
                        Jsonb(new["reasons"]),
                    )
                )
            continue
        status, until = before["status"], before["until"]
        worse = new["impact"] == "affected" and before["impact"] != "affected"
        if status == "resolved" and new["priority"] and (moved or worse):
            status = "open"
        if status == "deferred" and new["priority"] == 4 and before["priority"] < 4:
            # A new urgent risk is not covered by the earlier postponement.
            status, until = "open", None
        if new["impact"] == "none" and status == "open" and cve["status"] != "withdrawn":
            drop.append(before["id"])
        elif (status, until, *new.values()) != (
            before["status"],
            before["until"],
            before["impact"],
            before["priority"],
            before["missing"],
            before["reasons"],
        ):
            update.append(
                (
                    status,
                    until,
                    new["impact"],
                    new["priority"],
                    Jsonb(new["missing"]),
                    Jsonb(new["reasons"]),
                    before["id"],
                )
            )
    with conn.cursor() as cur:
        if insert:
            cur.executemany(
                "INSERT INTO findings (id, user_id, inventory_id, cve_id, impact, priority, missing,"
                " reasons) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                insert,
            )
        if update:
            cur.executemany(
                "UPDATE findings SET status = %s, until = %s, impact = %s, priority = %s,"
                " missing = %s, reasons = %s, revision = revision + 1 WHERE id = %s",
                update,
            )
        if drop:
            cur.execute("DELETE FROM findings WHERE id = ANY(%s)", (drop,))


def product_cves(conn, product_id: str) -> list[dict]:
    return conn.execute(
        f"SELECT {CVE_FIELDS} FROM cves WHERE cve_id IN"
        " (SELECT cve_id FROM coverage WHERE product_id = %s)",
        (product_id,),
    ).fetchall()


def unit_changed(conn, unit: dict, at: datetime, created: bool, moved: bool = False) -> None:
    """After an installation is added or edited. Existing CVEs never cause a burst of alerts."""
    cves = product_cves(conn, unit["product_id"])
    evaluate_unit(conn, unit, cves, at, moved)
    ids = [c["cve_id"] for c in cves]
    alerted(conn, unit["user_id"], ids, at, set() if created else {"edit"})
    acknowledge(conn, unit["user_id"], ids)


def acknowledge(conn, user_id, cve_ids: list[str]) -> None:
    """What is already known counts as seen. Only a later rise in risk is news."""
    conn.execute(
        "INSERT INTO exposure (user_id, cve_id, peak)"
        " SELECT user_id, cve_id, max(priority) FROM findings"
        " WHERE user_id = %s AND cve_id = ANY(%s) AND priority > 0 GROUP BY user_id, cve_id"
        " ON CONFLICT (user_id, cve_id) DO UPDATE SET peak = greatest(exposure.peak, excluded.peak)",
        (user_id, cve_ids),
    )


def absorb(cve_ids: list[str] | None) -> None:
    """Silent findings for older records that arrived after the installation. None means all.

    CVEs with a waiting change are left to process_changes(), which decides about alerts.
    """
    if cve_ids is not None and not cve_ids:
        return
    with db.tx() as conn:
        rows = conn.execute(
            "SELECT i.id, i.user_id, array_agg(DISTINCT v.cve_id) AS cves FROM inventory i"
            " JOIN coverage v USING (product_id)"
            " WHERE (%(ids)s::text[] IS NULL OR v.cve_id = ANY(%(ids)s)) AND NOT EXISTS"
            " (SELECT FROM cve_changes h WHERE h.cve_id = v.cve_id AND h.processed_at IS NULL)"
            " GROUP BY i.id",
            {"ids": cve_ids},
        ).fetchall()
    for r in rows:
        with db.tx() as conn:
            at = lock_user(conn, r["user_id"])
            unit = conn.execute("SELECT * FROM inventory WHERE id = %s", (r["id"],)).fetchone()
            if at is None or not unit:
                continue
            cves = conn.execute(
                f"SELECT {CVE_FIELDS} FROM cves WHERE cve_id = ANY(%s)", (r["cves"],)
            ).fetchall()
            evaluate_unit(conn, unit, cves, at)
            # An alert that no longer applies goes away, an existing one shows the current level.
            alerted(conn, r["user_id"], r["cves"], at, set())
            acknowledge(conn, r["user_id"], r["cves"])


def alerted(conn, user_id, cve_ids: list[str], at: datetime, kinds: set[str]) -> None:
    """Re-check only those CVEs for which the account already has an alert."""
    rows = conn.execute(
        "SELECT DISTINCT cve_id FROM alerts WHERE user_id = %s AND cve_id = ANY(%s)",
        (user_id, cve_ids),
    ).fetchall()
    for r in rows:
        sync(conn, user_id, r["cve_id"], kinds, at)


def is_active(f: dict, at: datetime) -> bool:
    return f["status"] == "open" or (f["status"] == "deferred" and f["until"] <= at)


def context(conn, user_id, cve_id: str, at: datetime) -> dict:
    rows = conn.execute(
        "SELECT f.*, i.version, i.muted FROM findings f JOIN inventory i ON i.id = f.inventory_id"
        " WHERE f.user_id = %s AND f.cve_id = %s",
        (user_id, cve_id),
    ).fetchall()
    live = [f for f in rows if f["priority"] and not f["muted"] and is_active(f, at)]
    watched = conn.execute(
        "SELECT 1 FROM subscriptions WHERE user_id = %s AND kind = 'solution' AND target_id = %s",
        (user_id, cve_id),
    ).fetchone()
    return {
        "level": max((f["priority"] for f in live), default=0),
        "unverified": any(f["impact"] == "possible" and unknown(f["version"]) for f in live),
        "watched": bool(watched),
    }


def sync(conn, user_id, cve_id: str, kinds: set[str], at: datetime) -> None:
    """Bring one account's alerts for one CVE in line with its findings.

    kinds holds the CVE changes being processed. "edit" marks a change by the user,
    "reminder" an expired postponement. An empty set only tidies existing alerts.
    """
    cve = conn.execute(f"SELECT {CVE_FIELDS} FROM cves WHERE cve_id = %s", (cve_id,)).fetchone()
    prefs = conn.execute("SELECT * FROM preferences WHERE user_id = %s", (user_id,)).fetchone()
    alerts = {
        a["key"]: dict(a, ring=False)
        for a in conn.execute(
            "SELECT * FROM alerts WHERE user_id = %s AND cve_id = %s", (user_id, cve_id)
        )
    }
    before = {k: dict(a) for k, a in alerts.items()}
    ctx = context(conn, user_id, cve_id, at)
    seen = conn.execute(
        "SELECT peak, verified FROM exposure WHERE user_id = %s AND cve_id = %s", (user_id, cve_id)
    ).fetchone() or {"peak": 0, "verified": False}
    level, peak, verified = ctx["level"], seen["peak"], seen["verified"]
    system = bool(kinds - {"edit", "reminder"})

    def live(key: str) -> dict | None:
        a = alerts.get(key)
        return a if a and not a["cancelled_at"] else None

    def cancel(*keys: str) -> None:
        for key in keys:
            a = live(key)
            if a and not a["read"]:
                a["cancelled_at"] = at

    def raise_(key: str, event: str) -> dict:
        a = alerts.get(key)
        if a is None:
            a = alerts[key] = {
                "id": uuid.uuid4(),
                "user_id": user_id,
                "cve_id": cve_id,
                "key": key,
                "event": event,
                "general": False,
                "exploited": False,
                "verify": False,
                "created_at": at,
                "notify_at": None,
                "push_round": 0,
                "read": False,
                "snooze_until": None,
                "cancelled_at": None,
                "revision": 0,
            }
        a.update(event=event, ring=True)
        return a

    def silent(a: dict) -> bool:
        return delivery(prefs, a, cve, ctx, at)[0] == "off"

    if cve["status"] == "withdrawn":
        cancel(*alerts)
        _save(conn, alerts, before, prefs, cve, ctx, at)
        return

    # 1. Personal risk.
    current = alerts.get("urgent") or alerts.get("personal")
    if not level:
        cancel("personal", "urgent")
        current = None
    else:
        event = NAMES[level]
        check = level == 2 and ctx["unverified"] and qualifies(cve["max_score"], 9) and not verified
        if (system and not peak) or ("reminder" in kinds and not current):
            current = raise_("personal", event)
        elif "reminder" in kinds:
            current = raise_(current["key"], event)
        elif level == 4 and peak < 4 and (system or ("edit" in kinds and current)):
            current = raise_("urgent", event)
            cancel("personal")
        elif system and level > peak and not current:
            current = raise_("personal", event)
        elif current:
            quiet_before = silent(current)
            current["event"] = event
            current["cancelled_at"] = None
            if system and check:
                current["verify"] = True
            if system and level > peak and quiet_before:
                current["ring"] = True
        if system and check and current:
            current["verify"] = verified = True
        if current:
            cancel("general", "exploited")

    # 2. Opt-in alerts that do not need an inventory. They join an existing personal alert.
    if "scored" in kinds and _since(conn, cve_id, "scored", prefs["general_since"]):
        if qualifies(cve["max_score"], prefs["general_min"]):
            if current:
                current["ring"] = current["ring"] or silent(current)
                current["general"] = True
            else:
                raise_("general", "general")["general"] = True
    if prefs["exploitation"] and "exploited" in kinds:
        if _since(conn, cve_id, "exploited", prefs["exploitation_since"]):
            target = current or live("general") or raise_("exploited", "exploited")
            if not target["exploited"]:
                target.update(exploited=True, ring=True)
    general = alerts.get("general")
    if general and not (
        qualifies(cve["max_score"], prefs["general_min"])
        or (general["exploited"] and prefs["exploitation"])
    ):
        cancel("general")
    if not (prefs["exploitation"] and cve["exploited"]):
        cancel("exploited")

    # 3. The first verified fix is its own event.
    if "patched" in kinds and "patch" not in alerts and (ctx["watched"] or level):
        raise_("patch", "patch")
    elif not (ctx["watched"] or level) or cve["fix_status"] != "fixed":
        cancel("patch")

    if level > peak or verified != seen["verified"]:
        conn.execute(
            "INSERT INTO exposure VALUES (%s, %s, %s, %s) ON CONFLICT (user_id, cve_id)"
            " DO UPDATE SET peak = excluded.peak, verified = excluded.verified",
            (user_id, cve_id, max(level, peak), verified),
        )
    _save(conn, alerts, before, prefs, cve, ctx, at)


def _since(conn, cve_id: str, kind: str, enabled: datetime | None) -> bool:
    """History from before the preference was switched on never rings."""
    row = conn.execute(
        "SELECT at FROM cve_changes WHERE cve_id = %s AND kind = %s", (cve_id, kind)
    ).fetchone()
    return bool(row and enabled and row["at"] >= enabled)


def _save(conn, alerts, before, prefs, cve, ctx, at) -> None:
    for key, a in alerts.items():
        ring = a.pop("ring")
        old = before.get(key)
        if old:
            old.pop("ring", None)
        if ring:
            a.update(
                notify_at=at,
                push_round=a["push_round"] + 1,
                read=False,
                snooze_until=None,
                cancelled_at=None,
            )
        if old == a:
            continue
        a["revision"] += 1
        conn.execute(
            "INSERT INTO alerts (id, user_id, cve_id, key, event, general, exploited, verify,"
            " created_at, notify_at, push_round, read, snooze_until, cancelled_at, revision)"
            " VALUES (%(id)s, %(user_id)s, %(cve_id)s, %(key)s, %(event)s, %(general)s,"
            " %(exploited)s, %(verify)s, %(created_at)s, %(notify_at)s, %(push_round)s, %(read)s,"
            " %(snooze_until)s, %(cancelled_at)s, %(revision)s)"
            " ON CONFLICT (id) DO UPDATE SET event = excluded.event, general = excluded.general,"
            " exploited = excluded.exploited, verify = excluded.verify,"
            " notify_at = excluded.notify_at, push_round = excluded.push_round,"
            " read = excluded.read, snooze_until = excluded.snooze_until,"
            " cancelled_at = excluded.cancelled_at, revision = excluded.revision",
            a,
        )
        if ring or a["cancelled_at"]:
            drop_pending(conn, a["id"], "superseded" if ring else "cancelled")
        if ring:
            schedule(conn, a, prefs, cve, ctx, at)


def drop_pending(conn, alert_id, detail: str) -> None:
    conn.execute(
        "UPDATE deliveries SET status = 'dropped', detail = %s"
        " WHERE alert_id = %s AND status = 'pending'",
        (detail, alert_id),
    )


def schedule(conn, alert, prefs, cve, ctx, at) -> None:
    if settings().push == "off":
        return
    how, due = delivery(prefs, alert, cve, ctx, at)
    if how == "off":
        return
    devices = conn.execute(
        "SELECT id FROM devices WHERE user_id = %s AND permission = 'granted'", (alert["user_id"],)
    ).fetchall()
    for d in devices:
        conn.execute(
            "INSERT INTO deliveries (id, alert_id, device_id, round, digest, due_at, created_at)"
            " VALUES (%s, %s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING",
            (uuid.uuid4(), alert["id"], d["id"], alert["push_round"], how == "digest", due, at),
        )


def ring_again(conn, alert: dict, at: datetime) -> None:
    """A snoozed alert is due."""
    alert = dict(alert, notify_at=at, push_round=alert["push_round"] + 1)
    conn.execute(
        "UPDATE alerts SET notify_at = %s, push_round = %s, snooze_until = NULL,"
        " revision = revision + 1 WHERE id = %s",
        (at, alert["push_round"], alert["id"]),
    )
    prefs = conn.execute(
        "SELECT * FROM preferences WHERE user_id = %s", (alert["user_id"],)
    ).fetchone()
    cve = conn.execute(
        f"SELECT {CVE_FIELDS} FROM cves WHERE cve_id = %s", (alert["cve_id"],)
    ).fetchone()
    drop_pending(conn, alert["id"], "superseded")
    schedule(conn, alert, prefs, cve, context(conn, alert["user_id"], alert["cve_id"], at), at)


# Background steps. Each account is its own transaction, so a crash repeats only unfinished work.


def process_changes(limit: int = 500) -> int:
    """Fan CVE changes out to the accounts they concern."""
    done = 0
    while done < limit:
        with db.tx() as conn:
            at = db.now(conn)
            first = conn.execute(
                "SELECT cve_id FROM cve_changes WHERE processed_at IS NULL AND attempts < %s"
                " AND (next_at IS NULL OR next_at <= %s) ORDER BY id LIMIT 1",
                (MAX_ATTEMPTS, at),
            ).fetchone()
            if not first:
                return done
            cve_id = first["cve_id"]
            changes = conn.execute(
                "SELECT id, kind, attempts FROM cve_changes"
                " WHERE cve_id = %s AND processed_at IS NULL",
                (cve_id,),
            ).fetchall()
            kinds = {c["kind"] for c in changes}
            users = _concerned(conn, cve_id, kinds)
        ids, failure = [c["id"] for c in changes], None
        for user_id in users:
            try:
                apply_change(user_id, cve_id, kinds)
            except Exception as error:
                # One broken account must not hold back the others.
                log.exception("change failed cve=%s", cve_id)
                failure = type(error).__name__
        with db.tx() as conn:
            at = db.now(conn)
            if failure:
                wait = timedelta(seconds=30 * 2 ** max(c["attempts"] for c in changes))
                conn.execute(
                    "UPDATE cve_changes SET attempts = attempts + 1, error = %s, next_at = %s"
                    " WHERE id = ANY(%s)",
                    (failure, at + wait, ids),
                )
            else:
                conn.execute(
                    "UPDATE cve_changes SET processed_at = %s, error = NULL WHERE id = ANY(%s)",
                    (at, ids),
                )
        done += 1
    return done


def _concerned(conn, cve_id: str, kinds: set[str]) -> list:
    rows = conn.execute(
        """
        SELECT user_id FROM inventory WHERE product_id IN
          (SELECT product_id FROM coverage WHERE cve_id = %(cve)s)
        UNION SELECT user_id FROM findings WHERE cve_id = %(cve)s
        UNION SELECT user_id FROM alerts WHERE cve_id = %(cve)s
        UNION SELECT user_id FROM subscriptions
          WHERE %(patched)s AND kind = 'solution' AND target_id = %(cve)s
        UNION SELECT user_id FROM preferences
          WHERE %(scored)s AND general_min <= (SELECT max_score FROM cves WHERE cve_id = %(cve)s)
        UNION SELECT user_id FROM preferences WHERE %(exploited)s AND exploitation
        """,
        {
            "cve": cve_id,
            "patched": "patched" in kinds,
            "scored": "scored" in kinds,
            "exploited": "exploited" in kinds,
        },
    )
    return [r["user_id"] for r in rows]


def apply_change(user_id, cve_id: str, kinds: set[str]) -> None:
    with db.tx() as conn:
        at = lock_user(conn, user_id)
        if at is None:
            return
        cve = conn.execute(f"SELECT {CVE_FIELDS} FROM cves WHERE cve_id = %s", (cve_id,)).fetchone()
        units = conn.execute(
            "SELECT * FROM inventory WHERE user_id = %s AND (product_id IN"
            " (SELECT product_id FROM coverage WHERE cve_id = %s)"
            " OR id IN (SELECT inventory_id FROM findings WHERE cve_id = %s))",
            (user_id, cve_id, cve_id),
        ).fetchall()
        for unit in units:
            evaluate_unit(conn, unit, [cve], at)
        sync(conn, user_id, cve_id, kinds, at)


def wake_reminders() -> int:
    """Expired postponements and snoozes ring once."""
    with db.tx() as conn:
        at = db.now(conn)
        due = conn.execute(
            "SELECT DISTINCT user_id, cve_id FROM findings"
            " WHERE status = 'deferred' AND NOT reminded AND until <= %s",
            (at,),
        ).fetchall()
        snoozed = conn.execute(
            "SELECT id, user_id FROM alerts"
            " WHERE snooze_until <= %s AND NOT read AND cancelled_at IS NULL",
            (at,),
        ).fetchall()
    for r in due:
        with db.tx() as conn:
            at = lock_user(conn, r["user_id"])
            if at is None:
                continue
            changed = conn.execute(
                "UPDATE findings SET reminded = true WHERE user_id = %s AND cve_id = %s"
                " AND status = 'deferred' AND NOT reminded AND until <= %s",
                (r["user_id"], r["cve_id"], at),
            )
            if changed.rowcount:
                sync(conn, r["user_id"], r["cve_id"], {"reminder"}, at)
    for r in snoozed:
        with db.tx() as conn:
            at = lock_user(conn, r["user_id"])
            alert = (
                at
                and conn.execute(
                    "SELECT * FROM alerts WHERE id = %s AND snooze_until <= %s AND NOT read"
                    " AND cancelled_at IS NULL",
                    (r["id"], at),
                ).fetchone()
            )
            if alert:
                ring_again(conn, alert, at)
    return len(due) + len(snoozed)


def queue_change(conn, cve_id: str, kind: str, at: datetime) -> None:
    conn.execute(
        "INSERT INTO cve_changes (cve_id, kind, at) VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
        (cve_id, kind, at),
    )
    log.info("%s", json.dumps({"change": kind, "cve": cve_id}))
