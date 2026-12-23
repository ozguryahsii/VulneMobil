"""Fix plans: version and environments in, progress, then the new version."""

import pytest
from conftest import run

from vm import db, demo, engine, ingest

CVE = demo.SECOND


@pytest.fixture(autouse=True)
def published(seeded):
    run("publish")


def start(client, version="4.2.1", environments=8, expect=200, cve=CVE, unit=None, **extra):
    body = {"cveId": cve, "productId": "demo", "inventoryId": unit and unit["id"]}
    body |= {"version": version, "environments": environments} | extra
    return client("POST", "plans", body, expect)


def edit(client, plan, expect=200, **fields):
    body = {k: plan[k] for k in ("environments", "fixed", "revision")} | fields
    return client("PATCH", "plans/" + plan["id"], body, expect)


def plans(client):
    return client("GET", "plans")["items"]


def unit_of(client):
    [unit] = client("GET", "inventory")["items"]
    return unit


def later(cve_id, versions, score=9.4):
    """A further record for the same product."""
    demo.TEXTS.setdefault(cve_id, demo.TEXTS[CVE])
    with db.tx() as conn:
        record = demo.record(cve_id, db.now(conn), score=score)
        record["coverage"][0]["versions"] = [v | {"type": "semver"} for v in versions]
        ingest.store(conn, record)
    engine.process_changes()


def test_the_whole_way(ann):
    plan = start(ann)
    assert (plan["environments"], plan["fixed"], plan["status"]) == (8, 0, "open")
    assert unit_of(ann)["version"] == "4.2.1" and unit_of(ann)["environments"] == 8

    plan = edit(ann, plan, fixed=5)
    assert plan["fixed"] == 5 and unit_of(ann)["version"] == "4.2.1"
    edit(ann, plan, 422, complete=True, newVersion="4.2.4")  # three are still open
    edit(ann, plan, 422, fixed=9)

    plan = edit(ann, plan, fixed=8)
    assert plan["status"] == "open"  # the new version is still to be entered
    plan = edit(ann, plan, complete=True, newVersion=" 4.2.4 ")
    assert plan["status"] == "done" and plan["newVersion"] == "4.2.4"
    assert plan["version"] == "4.2.1" and plan["completedAt"]
    assert unit_of(ann)["version"] == "4.2.4" and unit_of(ann)["environments"] == 8
    assert ann("GET", "cves/" + CVE)["matches"][0]["status"] == "resolved"
    edit(ann, plan, 409, fixed=1)

    # New records are matched against the new version only.
    later("CVE-2099-2001", [{"from": "4.2.0", "before": "4.2.3", "status": "affected"}])
    assert ann.alerts() == []
    later("CVE-2099-2002", [{"from": "4.2.4", "before": "4.3.0", "status": "affected"}])
    [alert] = ann.alerts()
    assert alert["cveId"] == "CVE-2099-2002" and "4.2.4" in alert["reason"]
    [plan] = plans(ann)
    assert plan["newVersionCveIds"] == ["CVE-2099-2002"] and plan["newVersionCveCount"] == 1
    start(ann, "4.2.4", 8, cve="CVE-2099-2002", unit=unit_of(ann))
    assert plans(ann)[0]["newVersionCveIds"] == []  # now on the list itself


def test_known_records_of_the_new_version_are_named(ann):
    later("CVE-2099-2003", [{"from": "5.0.0", "before": "5.1.0", "status": "affected"}])
    plan = edit(ann, start(ann, environments=1), fixed=1, complete=True, newVersion="5.0.0")
    assert plan["newVersionCveIds"] == ["CVE-2099-2003"]


def test_a_new_version_that_is_affected_too(ann):
    plan = edit(ann, start(ann), fixed=8)
    r = ann.raw("PATCH", "plans/" + plan["id"], {
        "environments": 8, "fixed": 8, "complete": True, "newVersion": "4.2.2",
        "revision": plan["revision"],
    })  # fmt: skip
    assert r.status_code == 409 and r.json()["code"] == "still_affected"
    assert plans(ann) == [plan] and unit_of(ann)["version"] == "4.2.1"  # nothing was changed
    plan = edit(ann, plan, complete=True, newVersion="4.2.2", accept=True)
    assert (plan["status"], plan["version"], plan["fixed"]) == ("open", "4.2.2", 0)
    assert unit_of(ann)["version"] == "4.2.2"


def test_fixed_without_a_new_version(ann):
    plan = edit(ann, start(ann, environments=2), fixed=2, complete=True)
    assert plan["status"] == "done" and plan["newVersion"] is None
    assert unit_of(ann)["version"] == "4.2.1"
    assert ann("GET", "cves/" + CVE)["matches"][0]["status"] == "resolved"


def test_unconfirmed_new_version_counts_as_fixed(ann):
    plan = edit(ann, start(ann), fixed=8, complete=True, newVersion="build-77b")
    assert plan["status"] == "done"
    assert ann("GET", "cves/" + CVE)["matches"][0]["status"] == "resolved"
    plan = start(ann, None, 1, unit=None)
    edit(ann, plan, 422, fixed=1, complete=True, newVersion="unknown")


def test_not_affected_version_is_pointed_out(ann):
    start(ann, "4.2.4", expect=409)
    assert ann("GET", "inventory")["items"] == [] and plans(ann) == []
    assert start(ann, "4.2.4", accept=True)["impact"] == "excluded"


def test_unknown_version_and_correction_in_the_inventory(ann):
    plan = edit(ann, start(ann, None, 4), fixed=3)
    assert plan["impact"] == "possible" and plan["version"] is None
    ann.edit(unit_of(ann), version="4.2.1")
    [plan] = plans(ann)
    assert (plan["version"], plan["fixed"], plan["impact"]) == ("4.2.1", 3, "affected")
    ann.edit(unit_of(ann), environments=2)
    [plan] = plans(ann)
    assert (plan["environments"], plan["fixed"], plan["status"]) == (2, 2, "open")


def test_one_upgrade_settles_the_other_plans(ann):
    later("CVE-2099-2004", [{"from": "4.0.0", "before": "4.2.4", "status": "affected"}])
    later("CVE-2099-2005", [{"from": "4.0.0", "before": "4.9.0", "status": "affected"}])
    first = start(ann)
    unit = unit_of(ann)
    start(ann, unit=unit, cve="CVE-2099-2004")
    last = edit(ann, start(ann, unit=unit, cve="CVE-2099-2005"), fixed=6)
    edit(ann, first, fixed=8, complete=True, newVersion="4.2.4")
    a, b, c = plans(ann)
    assert (a["status"], b["status"], b["newVersion"]) == ("done", "done", "4.2.4")
    assert (c["id"], c["status"], c["version"], c["fixed"]) == (last["id"], "open", "4.2.4", 0)


def test_starting_twice_and_deleting(ann):
    plan = start(ann)
    again = start(ann, "4.2.2", 9, unit=unit_of(ann))
    assert again["id"] == plan["id"] and len(plans(ann)) == 1
    assert (again["version"], again["environments"]) == ("4.2.2", 9)
    other = start(ann, "4.2.1", 1)  # another installation of the same product
    assert len(plans(ann)) == 2
    ann("DELETE", "plans/" + plan["id"], expect=204)
    assert len(ann("GET", "inventory")["items"]) == 2
    ann("DELETE", "inventory/" + other["inventoryId"], expect=204)
    assert plans(ann) == []


def test_not_affected_is_a_reason_and_a_plan_replaces_it(ann):
    ann.add("4.2.1")
    [found] = [f for f in ann("GET", "findings")["items"] if f["cveId"] == CVE]
    body = {"status": "resolved", "reason": "not_affected", "until": None, "revision": 1}
    found = ann("PATCH", "findings/" + found["id"], body)
    assert found["reason"] == "not_affected"
    plan = start(ann, unit=unit_of(ann), environments=1)
    edit(ann, plan, fixed=1, complete=True)
    [found] = [f for f in ann("GET", "findings")["items"] if f["cveId"] == CVE]
    assert (found["status"], found["reason"]) == ("resolved", "")


def test_older_apps(ann):
    """They send no environments and mark the finding itself as resolved."""
    start(ann)
    unit = {k: v for k, v in unit_of(ann).items() if k != "environments"}
    assert ann.edit(unit, muted=True)["environments"] == 8
    [found] = [f for f in ann("GET", "findings")["items"] if f["cveId"] == CVE]
    body = {"status": "resolved", "reason": "", "until": None, "revision": found["revision"]}
    ann("PATCH", "findings/" + found["id"], body)
    assert plans(ann)[0]["status"] == "done"


def test_validation_and_isolation(ann, bob):
    plan = start(ann)
    for bad in ({"environments": 0}, {"environments": 100001}, {"cveId": "CVE-2000-0001"}):
        body = {"cveId": CVE, "productId": "demo", "inventoryId": None, "version": None}
        ann("POST", "plans", body | {"environments": 1} | bad, 422, key="k")
    assert plans(bob) == []
    start(bob, unit=unit_of(ann), expect=404)
    edit(bob, plan, 404, fixed=1)
    bob("DELETE", "plans/" + plan["id"], expect=404)
    edit(ann, edit(ann, plan, fixed=1) | {"revision": 1}, 409)
    run("withdraw")
    assert plans(ann)[0]["cveStatus"] == "withdrawn"
    start(ann, expect=422)
