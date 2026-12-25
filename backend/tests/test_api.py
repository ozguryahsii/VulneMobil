import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from conftest import SPEC, Client, run, sign_in

from vm import db, demo, ingest
from vm.app import app


def test_every_contract_operation_exists():
    routes = {(m.lower(), r.path) for r in app.routes for m in r.methods - {"HEAD"}}
    contract = {(m, p) for p, ops in SPEC["paths"].items() for m in ops}
    assert len(contract) == 47 and contract <= routes
    assert routes - contract == {
        ("post", "/v1/auth/desktop/verify"),
        ("get", "/v1/auth/desktop/callback"),
        ("get", "/healthz"),
        ("post", "/trial/identity"),
        ("get", "/legal/{part}"),
        ("post", "/trial/step"),
        ("post", "/trial/status"),
    }


def test_only_public_operations_work_without_a_session(guest):
    for path, operations in SPEC["paths"].items():
        for method, op in operations.items():
            if op.get("security") == []:
                continue
            for header in ({}, {"Authorization": "Bearer nope"}, {"Authorization": "Basic x"}):
                url = path.replace("{id}", str(uuid.uuid4())).replace("{cveId}", demo.SECOND)
                r = guest.http.request(method.upper(), url, headers=header, json={})
                assert r.status_code == 401, (method, path)


def test_guest_feed(guest, seeded, ann):
    run("publish")
    ann.add("4.2.1")
    page = guest("GET", "public/cves")
    assert [c["cveId"] for c in page["items"]] == [demo.SECOND, demo.FIRST]
    assert all(c["matches"] == [] for c in page["items"])
    # A token changes nothing on the guest route.
    assert ann("GET", "public/cves")["items"] == page["items"]
    assert Client(language="en")("GET", "public/cves")["items"][0]["title"].endswith("exposure")
    for q in ("oturum", "OTURUM", "örnek bulut", "ornek BULUT", "2099-1002"):
        assert demo.SECOND in [c["cveId"] for c in guest("GET", "public/cves?q=" + q)["items"]]
    assert guest("GET", "public/cves?q=100%25")["items"] == []


def many(count: int) -> None:
    with db.tx() as conn:
        at = db.now(conn) - timedelta(days=60)
        for i in range(count):
            cve = f"CVE-2098-{1000 + i}"
            demo.TEXTS[cve] = demo.TEXTS[demo.FIRST]
            # Pairs share a publication time, so the id has to break the tie.
            item = demo.record(cve, at + timedelta(hours=i // 2), score=5.0)
            if i % 3:
                item["coverage"] = []
            ingest.store(conn, item, live=False)


def walk(client, path: str) -> list[dict]:
    out, cursor = [], None
    while True:
        page = client("GET", path + (f"&cursor={cursor}" if cursor else ""))
        out += page["items"]
        cursor = page["nextCursor"]
        if not cursor:
            return out


def test_pagination_and_personal_order(guest, ann):
    many(13)
    ann.add("4.2.1")
    ann.add(None)
    for client, path in (
        (guest, "public/cves?limit=3"),
        (ann, "cves?limit=3"),
        (ann, "cves?sort=personal&limit=3"),
        (ann, "cves?sort=modified&limit=3"),
        (ann, "cves?sort=cve&limit=3"),
        (ann, "cves?sort=score&limit=3"),
        (ann, "cves?scope=personal&sort=published&limit=3"),
    ):
        ids = [c["cveId"] for c in walk(client, path)]
        assert len(ids) == len(set(ids)) == (5 if "scope" in path else 13), path
    feed = walk(ann, "cves?sort=personal&limit=3")
    mine = [any(m["impact"] == "affected" for m in c["matches"]) for c in feed]
    assert mine == [True] * 5 + [False] * 8
    for part in (feed[:5], feed[5:]):
        keys = [(c["publishedAt"], c["cveId"]) for c in part]
        assert keys == sorted(sorted(keys, key=lambda k: k[1]), key=lambda k: k[0], reverse=True)
    assert len(walk(ann, "findings?limit=2")) == 10
    every = walk(ann, "findings?limit=100")
    mine = every[0]["cveId"]
    one = walk(ann, "findings?limit=1&cveId=" + mine)
    assert len(one) == 2 and one == [f for f in every if f["cveId"] == mine]
    assert walk(ann, "findings?limit=2&cveId=CVE-1999-0001") == []
    cursor = ann("GET", "cves?limit=3")["nextCursor"]
    ann("GET", "cves?limit=3&q=x&cursor=" + cursor, expect=422)
    ann("GET", "cves?cursor=garbage", expect=422)
    ann("GET", "cves?limit=101", expect=422)
    ann("GET", "cves?sort=random", expect=422)


def test_order_by_number_and_score(ann):
    scores = {
        "CVE-2097-9999": 9.8,
        "CVE-2097-10000": None,
        "CVE-2098-1000": 5.0,
        "CVE-2096-123456": 9.8,
    }
    with db.tx() as conn:
        at = db.now(conn) - timedelta(days=60)
        for i, (cve, score) in enumerate(scores.items()):
            demo.TEXTS[cve] = demo.TEXTS[demo.FIRST]
            record = demo.record(cve, at + timedelta(hours=i), score=score)
            ingest.store(conn, record, live=False)
    numbers = [c["cveId"] for c in walk(ann, "cves?sort=cve&limit=1")]
    assert numbers == ["CVE-2098-1000", "CVE-2097-10000", "CVE-2097-9999", "CVE-2096-123456"]
    # The newer of two equal scores leads, and unscored records come last.
    scored = [c["cveId"] for c in walk(ann, "cves?sort=score&limit=1")]
    assert scored == ["CVE-2096-123456", "CVE-2097-9999", "CVE-2098-1000", "CVE-2097-10000"]
    cursor = ann("GET", "cves?sort=score&limit=1")["nextCursor"]
    ann("GET", "cves?sort=cve&limit=1&cursor=" + cursor, expect=422)


def test_filters(ann, seeded):
    run("publish")
    run("patch")
    run("kev")
    ann.add("4.2.1")
    ann("PUT", "bookmarks/" + demo.FIRST)
    ann("POST", "subscriptions", {"kind": "vendor", "targetId": vendor(ann)})

    def ids(query):
        return [c["cveId"] for c in ann("GET", "cves?" + query)["items"]]

    both = [demo.SECOND, demo.FIRST]
    assert ids("kev=true") == ids("severity=critical") == ids("fixStatus=fixed") == both[:1]
    assert ids("priority=urgent") == both[:1]
    assert ids("bookmarked=true") == ids("severity=unscored") == both[1:]
    assert ids("productId=demo") == ids("scope=following") == ids("scope=personal") == both
    assert ids("vendorId=" + vendor(ann)) == both and ids("vendorId=other") == []
    # Unknown exploitation is not "no".
    assert ids("kev=false") == []
    # This filter says what is known, so both answers together cover every record.
    assert ids("exploited=true") == both[:1] and ids("exploited=false") == both[1:]
    # The clients send this exact shape.
    assert ids("sort=personal&q=&kev=true&since=2026-01-01T00%3A00%3A00.000Z") == both[:1]


def vendor(client) -> str:
    return client("GET", "products/demo")["vendorId"]


def test_catalog(ann, seeded):
    assert ann("GET", "products?q=bulut")["items"][0]["id"] == "demo"
    assert ann("GET", "vendors?q=ornek")["items"][0]["id"] == vendor(ann)
    assert ann("GET", "products?q=nothing")["items"] == []
    with db.tx() as conn:
        names = ["Acme Gate Plugin", "Gate", "Gateway"]
        item = {"source_id": "t", "platform": None, "default_status": None, "versions": []}
        record = demo.record(demo.FIRST, db.now(conn))
        record["coverage"] = [item | {"vendor": "Acme", "product": n} for n in names]
        ingest.store(conn, record)
    first = ann("GET", "products?q=gate&limit=1")
    assert first["items"][0]["name"] == "Gate"  # the exact name leads
    rest = ann("GET", "products?q=gate&cursor=" + first["nextCursor"])["items"]
    assert [p["name"] for p in rest] == ["Acme Gate Plugin", "Gateway"]
    # Products of different vendors can share a name.
    assert {(p["vendorName"], p["cveCount"]) for p in rest} == {("Acme", 1)}
    assert ann("GET", "products/" + rest[0]["id"])["vendorName"] == "Acme"
    # Of a very short name too, however many others contain it.
    with db.tx() as conn:
        record["coverage"] = [
            item | {"vendor": "Acme", "product": n} for n in ("Algo", "Cargo", "Go", "Go Fish")
        ]
        ingest.store(conn, record)
    first = ann("GET", "products?q=go&limit=1")
    assert [(p["name"], p["cveCount"]) for p in first["items"]] == [("Go", 1)]
    rest = walk(ann, "products?q=go&limit=1")
    assert len({p["id"] for p in rest}) == len(rest) == 4
    assert ["cveCount" in p for p in rest] == [True, False, False, False]  # not counted, not 0
    ann("GET", "products/none", expect=404)
    assert ann("GET", "sources/status")["items"][0]["available"] is True


def demo_name() -> str:
    with db.tx() as conn:
        return conn.execute("SELECT name FROM products WHERE id = 'demo'").fetchone()["name"]


def test_inventory_keeps_unknown_and_checks_revision(ann, seeded):
    unit = ann.add()
    assert unit["productName"] == demo_name()
    assert unit["internet"] is None and unit["critical"] is None and unit["version"] is None
    changed = ann.edit(unit, version="4.2.1", internet=True)
    assert changed["revision"] == 2
    ann.edit(unit, expect=409, version="4.2.2")
    other = ann.add("4.2.4")
    matches = {m["inventoryId"]: m for m in ann("GET", "cves/" + demo.FIRST)["matches"]}
    assert matches[unit["id"]]["impact"] == "affected"
    assert matches[other["id"]]["impact"] == "excluded"
    assert matches[unit["id"]]["status"] == "open"
    [finding] = [f for f in ann("GET", "findings")["items"] if f["inventoryId"] == unit["id"]]
    body = {"status": "resolved", "until": None, "reason": "", "revision": finding["revision"]}
    ann("PATCH", "findings/" + finding["id"], body)
    matches = {m["inventoryId"]: m for m in ann("GET", "cves/" + demo.FIRST)["matches"]}
    assert matches[unit["id"]]["status"] == "resolved"
    ann("POST", "inventory", {"productId": "demo"}, 422)
    body = {k: v for k, v in unit.items() if k not in ("id", "revision")}
    ann("POST", "inventory", body | {"productId": "none"}, 422)
    ann("POST", "inventory", body | {"owner": "someone"}, 422)


def test_idempotency(ann, bob, seeded):
    unit = {
        "productId": "demo",
        "version": None,
        "platform": None,
        "internet": None,
        "critical": None,
        "muted": False,
    }
    with ThreadPoolExecutor(4) as pool:
        ids = {
            r["id"] for r in pool.map(lambda _: ann("POST", "inventory", unit, key="one"), range(8))
        }
    assert len(ids) == 1 == len(ann("GET", "inventory")["items"])
    ann("POST", "inventory", unit | {"muted": True}, 409, key="one")
    ann("POST", "inventory", unit, key="two")
    assert bob("POST", "inventory", unit, key="one")["id"] not in ids
    follow = {"kind": "product", "targetId": "demo"}
    a, b = (ann("POST", "subscriptions", follow, key=k) for k in ("one", "x"))
    assert a == b
    r = ann.raw("POST", "inventory", unit)
    assert r.status_code == 422


def test_account_isolation(ann, bob, seeded):
    unit = ann.add("4.2.1", internet=True)
    ann.follow(demo.FIRST)
    ann("PUT", "bookmarks/" + demo.FIRST)
    ann("PUT", "devices/shared-id-1", DEVICE, 204)
    ann.prefer(mode="all", generalMinCvss=7.5)
    run("publish")
    sub = ann("GET", "subscriptions")["items"][0]
    finding = next(f for f in ann("GET", "findings")["items"] if f["cveId"] == demo.SECOND)
    alert = ann.alerts()[0]
    # Nothing of Ann is visible to Bob, including through lists and shared CVE records.
    for path in ("inventory", "findings", "bookmarks", "subscriptions", "alerts"):
        assert bob("GET", path)["items"] == [], path
    assert bob("GET", "cves/" + demo.SECOND)["matches"] == []
    assert all(c["matches"] == [] for c in bob("GET", "cves?sort=personal")["items"])
    assert bob("GET", "cves?scope=personal")["items"] == []
    assert bob("GET", "preferences")["generalMinCvss"] is None
    since = "desktop/notifications?since=2020-01-01T00:00:00Z"
    assert bob("GET", since)["alertIds"] == [] and ann("GET", since)["alertIds"]
    # Guessing ids gives the same answer as a missing record.
    bob.edit(unit, expect=404, version="1.0")
    bob("DELETE", "inventory/" + unit["id"], expect=404)
    bob("DELETE", "subscriptions/" + sub["id"], expect=404)
    bob("DELETE", "bookmarks/" + demo.FIRST, expect=404)
    bob("GET", "alerts/" + alert["id"], expect=404)
    bob("PATCH", "alerts/" + alert["id"], snooze(alert, read=True), 404)
    edit = {"status": "resolved", "reason": "", "until": None, "revision": finding["revision"]}
    bob("PATCH", "findings/" + finding["id"], edit, 404)
    bob("DELETE", "devices/shared-id-1", expect=204)
    with db.tx() as conn:
        assert conn.execute("SELECT count(*) n FROM devices").fetchone()["n"] == 1
    assert ann("GET", "inventory")["items"] == [unit]
    assert ann("GET", "alerts/" + alert["id"]) == alert


DEVICE = {"token": "cd" * 32, "environment": "sandbox", "permission": "granted"}


def snooze(alert, read=False, until=None) -> dict:
    return {"read": read, "snoozeUntil": until, "revision": alert["revision"]}


def test_phone_moves_to_the_last_account(ann, bob):
    ann("PUT", "devices/phone-one", DEVICE, 204)
    bob("PUT", "devices/phone-one", DEVICE, 204)
    with db.tx() as conn:
        owner = conn.execute("SELECT user_id FROM devices").fetchall()
    assert [str(o["user_id"]) for o in owner] == [bob("GET", "me")["id"]]


def test_profile_and_preferences(ann):
    me = ann("GET", "me")
    assert ann("PATCH", "me", {"language": "en", "revision": 1})["language"] == "en"
    ann("PATCH", "me", {"language": "tr", "revision": me["revision"]}, 409)
    ann("PATCH", "me", {"language": "de", "revision": 2}, 422)
    default = ann("GET", "preferences")
    assert (default["mode"], default["solutions"]) == ("important", True)
    assert (default["verifyCritical"], default["activeExploitation"]) == (True, False)
    assert default["generalMinCvss"] is None
    for good in (0, 7.5, 9.4, 10, None):
        assert ann.prefer(generalMinCvss=good)["generalMinCvss"] == good
    current = ann("GET", "preferences")
    for bad in (
        {"generalMinCvss": 9.45},
        {"generalMinCvss": 10.1},
        {"timezone": "Mars/Base"},
        {"quietStart": "22:00", "quietEnd": None},
        {"quietStart": "25:00", "quietEnd": "07:00"},
    ):
        ann("PATCH", "preferences", current | bad, 422)
    ann("PATCH", "preferences", current | {"revision": 1}, 409)
    ann("PATCH", "preferences", current | {"sound": "../x"}, 422)
    assert current["sound"] == "ghost" and ann.prefer(sound="door")["sound"] == "door"
    without = {
        k: v for k, v in ann.prefer(solutions=False).items() if k not in ("solutions", "sound")
    }
    kept = ann("PATCH", "preferences", without)
    assert kept["solutions"] is False and kept["sound"] == "door"


def test_error_shape(ann):
    r = ann.http.get("/v1/none")
    assert r.status_code == 404 and set(r.json()) == {"code", "message", "requestId"}
    r = ann.http.post("/v1/public/cves")
    assert r.status_code == 405
    english = Client(ann.session, "en")
    assert english.raw("GET", "cves/CVE-2000-0001").json()["message"] == "Record not found."
    r = ann.http.post("/v1/auth/refresh", content=b"x" * 70000)
    assert r.status_code == 422


def test_bookmark_unknown_cve(ann, seeded):
    ann("PUT", "bookmarks/CVE-2000-0001", expect=404)
    ann("PUT", "bookmarks/" + demo.FIRST)
    ann("PUT", "bookmarks/" + demo.FIRST)
    assert len(ann("GET", "bookmarks")["items"]) == 1
    ann("DELETE", "bookmarks/" + demo.FIRST, expect=204)


def test_history(ann, seeded):
    for step in ("publish", "patch", "kev", "withdraw"):
        run(step)
    path = f"cves/{demo.SECOND}/history?limit=2"
    events = [h["event"] for h in walk(ann, path)]
    assert events == ["withdrawn", "exploitation_confirmed", "fix_available", "published"]


@pytest.mark.parametrize("provider", ["apple", "google"])
def test_me(provider):
    assert sign_in("x", provider)("GET", "me")["provider"] == provider


def test_legal_pages(guest):
    owner = "destek@campulator.com.tr"
    for language, title in (("tr", "Gizlilik"), ("en", "Privacy")):
        page = guest.http.get("/legal/privacy", headers={"Accept-Language": language})
        assert page.status_code == 200 and owner in page.text and title in page.text
    assert "Hesabı silme" in guest.http.get("/legal/support").text
    assert "endorsed or certified by the NVD" in guest.http.get("/legal/terms").text
    assert guest.http.get("/legal/other").status_code == 422
