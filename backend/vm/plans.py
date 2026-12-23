"""The user's fix plans: which installation, in how many environments, how many are done.

An installation keeps its old version until every environment is fixed. Completing the plan
moves it to the new version, and from then on new CVEs are matched against that one.
Callers hold engine.lock_user() like for every other write.
"""

import uuid
from datetime import datetime

from . import engine, feed
from .errors import ApiError
from .rules import NAMES, unknown

NEW_CVES = 20
SQL = """SELECT p.*, i.product_id, i.platform, i.version AS installed, d.name AS product_name,
  c.texts, c.fix, c.fix_status, c.status AS cve_status, f.impact, f.priority
  FROM plans p JOIN inventory i ON i.id = p.inventory_id JOIN products d ON d.id = i.product_id
  JOIN cves c ON c.cve_id = p.cve_id
  LEFT JOIN findings f ON f.inventory_id = p.inventory_id AND f.cve_id = p.cve_id
  WHERE p.user_id = %(user)s"""
# Still to be handled on the version the user moved to, without those already planned.
REMAINING = """SELECT f.cve_id FROM findings f JOIN cves c ON c.cve_id = f.cve_id
  WHERE f.inventory_id = %s AND f.impact = 'affected' AND c.status = 'published'
  AND (f.status = 'open' OR (f.status = 'deferred' AND f.until <= %s))
  AND NOT EXISTS (SELECT FROM plans p WHERE p.inventory_id = f.inventory_id
    AND p.cve_id = f.cve_id AND p.completed_at IS NULL)
  ORDER BY f.priority DESC, f.cve_id"""


def view(conn, row: dict, lang: str, at: datetime) -> dict:
    done = row["completed_at"] is not None
    new = []
    if done and row["new_version"] and row["new_version"] == row["installed"]:
        new = [r["cve_id"] for r in conn.execute(REMAINING, (row["inventory_id"], at))]
    return {
        "id": str(row["id"]),
        "cveId": row["cve_id"],
        "title": feed.title(row, lang),
        "cveStatus": row["cve_status"],
        "inventoryId": str(row["inventory_id"]),
        "productId": row["product_id"],
        "productName": row["product_name"],
        "version": row["version"],
        "newVersion": row["new_version"],
        "environments": row["environments"],
        "fixed": row["fixed"],
        "status": "done" if done else "open",
        "impact": row["impact"] or "none",
        "priority": NAMES[row["priority"] or 0],
        "fixedVersions": row["fix"]["fixed"] if row["fix_status"] == "fixed" else [],
        "newVersionCveIds": new[:NEW_CVES],
        "newVersionCveCount": len(new),
        "createdAt": row["created_at"],
        "completedAt": row["completed_at"],
        "revision": row["revision"],
    }


def load(conn, user_id, plan_id) -> dict:
    return conn.execute(SQL + " AND p.id = %(id)s", {"user": user_id, "id": plan_id}).fetchone()


def impact_of(conn, unit: dict, cve: dict, version: str | None) -> str:
    rows = engine.coverage_of(conn, [cve["cve_id"]], unit["product_id"])
    covered = rows.get((cve["cve_id"], unit["product_id"]), [])
    return engine.judge(unit | {"version": version}, cve, covered)["impact"]


def share(conn, unit_id, environments: int) -> None:
    """The number of environments belongs to the installation, so open plans agree on it."""
    conn.execute(
        "UPDATE inventory SET environments = %s, revision = revision + 1"
        " WHERE id = %s AND environments IS DISTINCT FROM %s",
        (environments, unit_id, environments),
    )
    conn.execute(
        "UPDATE plans SET environments = %s, fixed = least(fixed, %s), revision = revision + 1"
        " WHERE inventory_id = %s AND completed_at IS NULL AND environments <> %s",
        (environments, environments, unit_id, environments),
    )


def move(conn, unit: dict, version: str, at: datetime) -> None:
    """All environments of an installation now run another version."""
    row = conn.execute(
        "UPDATE inventory SET version = %s, revision = revision + 1 WHERE id = %s RETURNING *",
        (version, unit["id"]),
    ).fetchone()
    engine.unit_changed(conn, row, at, created=False, moved=True)


def follow(conn, unit_id, at: datetime, upgraded: bool) -> None:
    """After an installation moved: plans the new version settles are done.

    upgraded means that environments were really updated. Then progress on a CVE that also
    affects the new version starts over. Correcting a version in the inventory keeps it.
    """
    conn.execute(
        "UPDATE plans p SET fixed = p.environments, new_version = i.version, completed_at = %s,"
        " revision = p.revision + 1 FROM inventory i JOIN findings f ON f.inventory_id = i.id"
        " WHERE i.id = %s AND p.inventory_id = i.id AND p.completed_at IS NULL"
        " AND f.cve_id = p.cve_id AND f.impact = 'excluded'",
        (at, unit_id),
    )
    conn.execute(
        "UPDATE plans p SET version = i.version, fixed = CASE WHEN %s THEN 0 ELSE p.fixed END,"
        " revision = p.revision + 1 FROM inventory i"
        " WHERE i.id = %s AND p.inventory_id = i.id AND p.completed_at IS NULL",
        (upgraded, unit_id),
    )


def settle(conn, user_id, unit_id, cve_id: str, status: str, at: datetime) -> None:
    """The user's own statement about one CVE on one installation."""
    conn.execute(
        "UPDATE findings SET status = %s, reason = '', until = NULL, reminded = false, revision = revision + 1"
        " WHERE inventory_id = %s AND cve_id = %s AND status <> %s",
        (status, unit_id, cve_id, status),
    )
    engine.alerted(conn, user_id, [cve_id], at, set())


def close(conn, plan_id, version: str | None, at: datetime) -> None:
    conn.execute(
        "UPDATE plans SET fixed = environments, new_version = %s, completed_at = %s,"
        " revision = revision + 1 WHERE id = %s",
        (version, at, plan_id),
    )


def start(conn, user_id, unit: dict | None, new: dict, cve_id: str, accept: bool, at) -> uuid.UUID:
    """unit is an existing installation, or None to add one from `new`."""
    cve = conn.execute(
        f"SELECT {engine.CVE_FIELDS} FROM cves WHERE cve_id = %s", (cve_id,)
    ).fetchone()
    if not cve or cve["status"] == "withdrawn":
        raise ApiError("validation", ["body.cveId"])
    if not conn.execute(
        "SELECT FROM coverage WHERE cve_id = %s AND product_id = %s", (cve_id, new["product_id"])
    ).rowcount:
        raise ApiError("validation", ["body.productId"])
    target = unit or {**new, "platform": None, "internet": None, "critical": None}
    if not accept and impact_of(conn, target, cve, new["version"]) == "excluded":
        raise ApiError("not_affected")
    if unit is None:
        unit = conn.execute(
            "INSERT INTO inventory (id, user_id, product_id, version, muted, environments,"
            " created_at) VALUES (%s, %s, %s, %s, false, %s, %s) RETURNING *",
            (
                uuid.uuid4(),
                user_id,
                new["product_id"],
                new["version"],
                new["environments"],
                at,
            ),
        ).fetchone()
        engine.unit_changed(conn, unit, at, created=True)
    else:
        if new["version"] != unit["version"]:
            move(conn, unit, new["version"], at)
            follow(conn, unit["id"], at, upgraded=False)
        share(conn, unit["id"], new["environments"])
    row = conn.execute(
        "SELECT id FROM plans WHERE inventory_id = %s AND cve_id = %s AND completed_at IS NULL",
        (unit["id"], cve_id),
    ).fetchone()
    if not row:
        row = conn.execute(
            "INSERT INTO plans (id, user_id, inventory_id, cve_id, environments, version,"
            " created_at) VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id",
            (
                uuid.uuid4(),
                user_id,
                unit["id"],
                cve_id,
                new["environments"],
                new["version"],
                at,
            ),
        ).fetchone()
    settle(conn, user_id, unit["id"], cve_id, "open", at)
    return row["id"]


def progress(conn, plan: dict, environments: int, fixed: int) -> None:
    share(conn, plan["inventory_id"], environments)
    conn.execute(
        "UPDATE plans SET fixed = %s, revision = %s WHERE id = %s",
        (fixed, plan["revision"] + 1, plan["id"]),
    )


def complete(conn, plan: dict, version: str | None, accept: bool, at: datetime) -> None:
    """version None: fixed without changing the version, such as a patch or a workaround."""
    unit = conn.execute("SELECT * FROM inventory WHERE id = %s", (plan["inventory_id"],)).fetchone()
    user_id, cve_id = plan["user_id"], plan["cve_id"]
    if version is None:
        close(conn, plan["id"], None, at)
        settle(conn, user_id, unit["id"], cve_id, "resolved", at)
        return
    if unknown(version):
        raise ApiError("validation", ["body.newVersion"])
    cve = conn.execute(
        f"SELECT {engine.CVE_FIELDS} FROM cves WHERE cve_id = %s", (cve_id,)
    ).fetchone()
    affected = impact_of(conn, unit, cve, version) == "affected"
    if affected and not accept:
        raise ApiError("still_affected")
    if not affected:
        # Closed first, so that moving the installation leaves this plan alone.
        close(conn, plan["id"], version, at)
    if version != unit["version"]:
        move(conn, unit, version, at)
    follow(conn, unit["id"], at, upgraded=True)
    if not affected:
        # Also when the sources cannot confirm the new version: the user says it is fixed.
        settle(conn, user_id, unit["id"], cve_id, "resolved", at)
