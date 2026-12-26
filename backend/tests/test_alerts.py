import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

import httpx
import pytest
from conftest import ROOT, SPEC, forward, make, run, sign_in
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from vm import config, db, demo, engine, ingest, push

DEVICE = {"token": "ab" * 32, "environment": "sandbox", "permission": "granted"}


class Phone:
    """Fake APNs endpoint. No request leaves the test."""

    def __init__(self, tmp_path):
        key = ec.generate_private_key(ec.SECP256R1())
        pem = key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
        (tmp_path / "key.p8").write_bytes(pem)
        config.override(
            make(
                push="apns",
                apns_key_file=str(tmp_path / "key.p8"),
                apns_key_id="KEY",
                apns_team_id="TEAM",
                push_test_devices=("phone-one", "phone-two"),
            )
        )
        self.requests: list[httpx.Request] = []
        self.answers: list[httpx.Response] = []
        self.sender = push.Apns(httpx.MockTransport(self.handle))

    def handle(self, request):
        self.requests.append(request)
        return self.answers.pop(0) if self.answers else httpx.Response(200)

    def deliver(self) -> int:
        before = len(self.requests)
        push.dispatch(self.sender)
        return len(self.requests) - before


@pytest.fixture
def phone(tmp_path, seeded, ann):
    p = Phone(tmp_path)
    ann("PUT", "devices/phone-one", DEVICE, 204)
    return p


def since(client, moment="2020-01-01T00:00:00Z"):
    return client("GET", "desktop/notifications?since=" + moment.replace("+", "%2B"))


# The order of events in the client demo


def test_offline_sequence(ann, phone):
    unit = ann.add()
    run("publish")
    assert ann.events() == ["check"]
    assert "Sürümünü doğrula" in ann.alerts()[0]["reason"]
    assert phone.deliver() == 1  # one version check for a critical record
    unit = ann.edit(unit, version="4.2.1", internet=True)
    assert ann.events() == ["urgent"]
    assert phone.deliver() == 1
    ann.follow()
    run("patch")
    run("patch")
    assert sorted(ann.events()) == ["patch", "urgent"]
    assert phone.deliver() == 1 and phone.deliver() == 0
    assert ann("GET", "inventory")["items"][0]["version"] == "4.2.1"
    fix = ann("GET", "cves/" + demo.SECOND)["remediation"]
    assert fix["status"] == "fixed" and fix["fixedVersions"] == ["4.2.4"]
    # Updating the installation ends the personal risk, the tracked fix stays.
    ann.edit(unit, version="4.2.4")
    assert ann.events() == ["patch"]
    ann("DELETE", "subscriptions/" + ann("GET", "subscriptions")["items"][0]["id"], expect=204)
    assert ann.events() == []


def test_adding_a_product_never_sends_history(ann, phone):
    run("publish")
    ann.add("4.2.1", internet=True)
    ann.add()
    assert ann.alerts() == [] and phone.deliver() == 0
    # The feed still shows it as urgent.
    first = ann("GET", "cves?sort=personal")["items"][0]
    assert first["matches"][0]["priority"] == "urgent"
    # Later news about the same record does ring.
    run("kev")
    assert ann.alerts() == []  # already urgent, and exploitation alerts are opt-in
    run("patch")
    assert ann.events() == ["patch"] and phone.deliver() == 0  # not tracked


def test_one_alert_for_several_installations_and_rules(ann, phone):
    ann.prefer(generalMinCvss=7, activeExploitation=True, mode="all")
    ann.add()
    ann.add()
    ann.add("4.2.1")
    demo.step("publish")
    demo.step("kev")
    engine.process_changes()
    [alert] = ann.alerts()
    assert alert["event"] == "urgent"
    assert "eşiğe" in alert["reason"] and "istismar" in alert["reason"]
    assert phone.deliver() == 1


def test_redelivered_and_parallel_processing(ann, phone):
    ann.add()
    demo.step("publish")
    kinds = {"published", "scored"}
    user = ann("GET", "me")["id"]
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda _: engine.apply_change(user, demo.SECOND, kinds), range(12)))
    engine.process_changes()
    engine.process_changes()
    assert len(ann.alerts()) == 1
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda _: push.dispatch(phone.sender), range(4)))
    assert len(phone.requests) == 1


def test_failed_account_is_retried_without_repeating_others(ann, bob, seeded, monkeypatch):
    ann.add("4.2.1")
    bob.add("4.2.1")
    demo.step("publish")
    real, broken = engine.sync, {"on": True}
    victim = bob("GET", "me")["id"]

    def flaky(conn, user_id, *args):
        if broken["on"] and str(user_id) == victim:
            raise RuntimeError("synthetic")
        return real(conn, user_id, *args)

    monkeypatch.setattr(engine, "sync", flaky)
    engine.process_changes()
    assert bob.alerts() == [] and ann.events() == ["high"]
    broken["on"] = False
    engine.process_changes()
    assert bob.alerts() == []  # waits before the next attempt
    forward(seconds=31)
    engine.process_changes()
    assert bob.events() == ["high"] and ann.events() == ["high"]


# Threshold and confirmed exploitation, both without an inventory


def test_general_threshold(ann, bob, phone):
    ann.prefer(generalMinCvss=9.4)
    bob.prefer(generalMinCvss=9.5)
    run("publish")
    assert ann.events() == ["general"] and bob.events() == []
    assert phone.deliver() == 1
    ann.prefer(generalMinCvss=None)
    assert ann.alerts() == []
    ann.prefer(generalMinCvss=0)
    assert ann.alerts() == []  # no backlog


def test_first_score_arrives_later(ann, phone):
    ann.prefer(generalMinCvss=9)
    with db.tx() as conn:
        ingest.store(conn, demo.record(demo.SECOND, db.now(conn)))
    engine.process_changes()
    assert ann.alerts() == []  # a missing score is not zero
    with db.tx() as conn:
        ingest.add_scores(conn, demo.SECOND, [{"score": 9.8, "version": "3.1", "sourceId": "nvd"}])
    engine.process_changes()
    assert ann.events() == ["general"] and phone.deliver() == 1
    with db.tx() as conn:
        ingest.add_scores(conn, demo.SECOND, [{"score": 9.9, "version": "3.1", "sourceId": "nvd"}])
    engine.process_changes()
    assert len(ann.alerts()) == 1 and phone.deliver() == 0


def test_personal_risk_appears_when_a_score_arrives(ann, phone):
    ann.add()
    with db.tx() as conn:
        ingest.store(conn, demo.record(demo.SECOND, db.now(conn)))
    engine.process_changes()
    assert ann.events() == ["review"] and phone.deliver() == 0
    with db.tx() as conn:
        ingest.add_scores(conn, demo.SECOND, [{"score": 9.8, "version": "3.1", "sourceId": "nvd"}])
    engine.process_changes()
    assert ann.events() == ["check"] and phone.deliver() == 1


@pytest.mark.parametrize("threshold", [None, 10])
def test_exploitation_is_independent(ann, bob, phone, threshold):
    run("publish")
    ann.prefer(activeExploitation=True, generalMinCvss=threshold)
    assert ann.alerts() == []
    run("kev")
    assert ann.events() == ["exploited"] and bob.alerts() == []
    assert "CISA KEV" in ann.alerts()[0]["reason"]
    assert phone.deliver() == 1
    # A second source or import is not a second event.
    ingest.confirm_vendor_exploitation(
        demo.SECOND, "https://vendor.example/1", datetime.fromisoformat("2026-01-02T00:00+00:00")
    )
    run("kev")
    assert len(ann.alerts()) == 1 and phone.deliver() == 0
    bob.prefer(activeExploitation=True)
    ann.prefer(activeExploitation=False)
    assert ann.alerts() == [] and bob.alerts() == []


def test_exploitation_joins_an_older_general_alert(ann, phone):
    ann.prefer(generalMinCvss=7, activeExploitation=True)
    run("publish")
    assert phone.deliver() == 1
    ann("PATCH", "alerts/" + ann.alerts()[0]["id"], edit(ann.alerts()[0], read=True))
    run("kev")
    [alert] = ann.alerts()
    assert alert["event"] == "general" and not alert["read"] and phone.deliver() == 1


# Delivery decisions


def edit(alert, read=False, until=None):
    return {"read": read, "snoozeUntil": until, "revision": alert["revision"]}


@pytest.mark.parametrize(
    ("fields", "version", "pushed"),
    [
        ({}, "4.2.1", 1),
        ({"mode": "urgent"}, "4.2.1", 0),
        ({"mode": "off"}, "4.2.1", 0),
        ({"mode": "off", "generalMinCvss": 5, "activeExploitation": True}, None, 0),
        ({"verifyCritical": False}, None, 0),
        ({"verifyCritical": False, "mode": "all"}, None, 1),
        ({"mode": "urgent"}, None, 1),  # version checks are separate from the priority filter
        ({"mode": "digest"}, "4.2.1", 0),
        ({}, "4.2.x", 0),  # unsupported format is not an unknown version
    ],
)
def test_modes(ann, phone, fields, version, pushed):
    ann.prefer(**fields)
    ann.add(version)
    run("publish")
    assert len(ann.alerts()) == 1  # the in-app list always works
    assert phone.deliver() == pushed == len(since(ann)["alertIds"])


def test_solution_preference(ann, phone):
    run("publish")
    ann.follow()
    ann.prefer(solutions=False)
    run("patch")
    assert ann.events() == ["patch"] and phone.deliver() == 0


def test_preference_change_before_sending(ann, phone):
    ann.add("4.2.1")
    run("publish")
    ann.prefer(mode="off")
    assert phone.deliver() == 0
    ann.prefer(mode="all")
    assert phone.deliver() == 0  # nothing is revived


@pytest.mark.parametrize("change", ["remove", "resolve", "mute", "withdraw", "read", "logout"])
def test_pending_push_is_cancelled(ann, phone, change):
    unit = ann.add("4.2.1")
    run("publish")
    if change == "remove":
        ann("DELETE", "inventory/" + unit["id"], expect=204)
    elif change == "resolve":
        f = next(f for f in ann("GET", "findings")["items"] if f["cveId"] == demo.SECOND)
        body = {"status": "resolved", "reason": "", "until": None, "revision": f["revision"]}
        ann("PATCH", "findings/" + f["id"], body)
    elif change == "mute":
        ann.edit(unit, muted=True)
    elif change == "withdraw":
        run("withdraw")
        record = ann("GET", "cves/" + demo.SECOND)
        assert record["status"] == record["remediation"]["status"] == "withdrawn"
        assert record["matches"][0]["impact"] == "none"
    elif change == "read":
        ann("PATCH", "alerts/" + ann.alerts()[0]["id"], edit(ann.alerts()[0], read=True))
    else:
        ann("POST", "auth/logout", expect=204)
    assert phone.deliver() == 0
    if change not in ("read", "logout"):
        assert ann.alerts() == [] and since(ann)["alertIds"] == []


def quiet_now(client, hours=2, **fields):
    """Quiet hours around the current minute, in UTC."""
    with db.tx() as conn:
        now = db.now(conn)
    start, end = now - timedelta(hours=1), now + timedelta(hours=hours)
    clock = {"quietStart": f"{start:%H:%M}", "quietEnd": f"{end:%H:%M}", "timezone": "UTC"}
    client.prefer(**clock, **fields)


def test_quiet_hours(ann, phone):
    quiet_now(ann)
    ann.add("4.2.1", internet=True)
    start = since(ann)["asOf"]
    run("publish")
    assert phone.deliver() == 0
    page = since(ann, start)
    assert page["alertIds"] == []
    forward(hours=2)
    ann = sign_in("ann")
    assert phone.deliver() == 1
    # The Mac app gets it from its last watermark, once.
    later = since(ann, page["asOf"])
    assert len(later["alertIds"]) == 1
    assert since(ann, later["asOf"])["alertIds"] == []


def test_urgent_may_break_quiet_hours(ann, phone):
    quiet_now(ann, bypass=True)
    ann.add("4.2.1", internet=True)
    run("publish")
    assert phone.deliver() == 1


def test_digest_is_one_push(ann, phone):
    ann.prefer(mode="digest", timezone="UTC", activeExploitation=True, generalMinCvss=5)
    ann.follow(demo.FIRST)
    ann.add("4.2.1")
    run("publish")
    with db.tx() as conn:
        item = demo.record(demo.FIRST, db.now(conn), "fixed", demo.PATCHED)
        ingest.store(conn, item)
    engine.process_changes()
    assert sorted(ann.events()) == ["high", "patch"]
    assert phone.deliver() == 0
    forward(hours=25)
    assert phone.deliver() == 1
    high = next(a for a in sign_in("ann").alerts() if a["event"] == "high")
    assert high["id"].encode() in phone.requests[0].content
    banner = json.loads(phone.requests[0].content)["aps"]["alert"]["body"]
    assert banner == "2 yeni uyarın var. En önemlisi DEMO • Örnek Bulut Geçidi: " + high["cveId"]


def test_snooze_and_deferred_finding_ring_once(ann, phone):
    ann.add("4.2.1")
    run("publish")
    assert phone.deliver() == 1
    with db.tx() as conn:
        until = (db.now(conn) + timedelta(hours=1)).isoformat()
    ann("PATCH", "alerts/" + ann.alerts()[0]["id"], edit(ann.alerts()[0], until=until))
    engine.wake_reminders()
    assert phone.deliver() == 0 and since(ann)["alertIds"] == []
    forward(hours=1, minutes=1)
    ann = sign_in("ann")
    ann("PUT", "devices/phone-one", DEVICE, 204)
    engine.wake_reminders()
    engine.wake_reminders()
    assert phone.deliver() == 1 and len(since(ann)["alertIds"]) == 1
    f = next(f for f in ann("GET", "findings")["items"] if f["cveId"] == demo.SECOND)
    with db.tx() as conn:
        until = (db.now(conn) + timedelta(hours=1)).isoformat()
    body = {"status": "deferred", "reason": "", "until": until, "revision": f["revision"]}
    ann("PATCH", "findings/" + f["id"], body)
    assert ann.alerts() == []
    assert ann("GET", "cves?scope=personal")["items"][0]["cveId"] == demo.FIRST
    forward(hours=1, minutes=1)
    engine.wake_reminders()
    engine.wake_reminders()
    ann = sign_in("ann")
    assert ann.events() == ["high"] and len(ann("GET", "cves?scope=personal")["items"]) == 2


def test_new_urgent_risk_overrides_a_postponement(ann, phone):
    ann.add("4.2.1")
    run("publish")
    phone.deliver()
    f = next(f for f in ann("GET", "findings")["items"] if f["cveId"] == demo.SECOND)
    body = {"status": "deferred", "reason": "", "until": "2099-01-01T00:00:00Z"}
    ann("PATCH", "findings/" + f["id"], body | {"revision": f["revision"]})
    run("kev")
    assert ann.events() == ["urgent"] and phone.deliver() == 1


def test_conflicting_scope(ann, phone):
    ann.add("4.2.1")
    run("publish")
    run("conflict")
    match = ann("GET", "cves/" + demo.SECOND)["matches"][0]
    assert match["impact"] == "possible" and "Kaynaklar çelişiyor" in match["reasons"]
    assert ann.events() == ["check"]


# APNs protocol


def test_push_request(ann, phone):
    ann("PATCH", "me", {"language": "en", "revision": 1})
    ann.add("4.2.1")
    run("publish")
    phone.deliver()
    [r] = phone.requests
    assert str(r.url) == "https://api.sandbox.push.apple.com/3/device/" + DEVICE["token"]
    assert r.headers["apns-topic"] == "com.vulnemobil.app"
    assert r.headers["apns-push-type"] == "alert"
    alert = ann.alerts()[0]["id"]
    assert r.headers["apns-collapse-id"] == alert
    text = r.content.decode()
    # The path expo-notifications reads on iOS.
    assert '"body": {"alertId": "' + alert in text
    # The banner says which product and which vulnerability, and nothing else about the account.
    banner = json.loads(text)["aps"]["alert"]["body"]
    assert banner == "New alert for DEMO • Örnek Bulut Geçidi: " + ann.alerts()[0]["cveId"]
    assert json.loads(text)["aps"]["sound"] == "ghost.wav"
    for private in ("4.2.1", "ann"):
        assert private not in text


def test_push_plays_the_chosen_sound(ann, phone):
    names = SPEC["components"]["schemas"]["Preferences"]["properties"]["sound"]["enum"]
    files = {f.name for f in (ROOT / "assets/sounds").iterdir()}
    assert files == {name + ".wav" for name in names}
    ann.prefer(sound="door")
    ann.add("4.2.1")
    run("publish")
    phone.deliver()
    assert json.loads(phone.requests[0].content)["aps"]["sound"] == "door.wav"
    assert since(ann)["sound"] == "door"


def test_push_failures(ann, phone):
    ann("PUT", "devices/phone-two", DEVICE | {"token": "ef" * 32}, 204)
    ann.add("4.2.1")
    run("publish")
    gone = httpx.Response(410, json={"reason": "Unregistered"})
    phone.answers = [httpx.Response(503), gone]
    assert phone.deliver() == 2 and phone.deliver() == 0
    forward(seconds=31)
    assert phone.deliver() == 1  # only the temporary failure is repeated
    first, last = phone.requests[0], phone.requests[-1]
    assert first.headers["apns-id"] == last.headers["apns-id"]
    with db.tx() as conn:
        rows = conn.execute("SELECT permission FROM devices ORDER BY permission").fetchall()
    assert [r["permission"] for r in rows] == ["granted", "unregistered"]


def test_push_gives_up(ann, phone):
    ann.add("4.2.1")
    run("publish")
    phone.answers = [httpx.Response(500)] * 20
    for _ in range(12):
        phone.deliver()
        forward(hours=3)
    assert len(phone.requests) == push.MAX_ATTEMPTS


def test_worker_crash_after_claim(ann, phone):
    ann.add("4.2.1")
    run("publish")
    assert push._claim()  # the process dies here
    assert phone.deliver() == 0
    forward(minutes=3)
    assert phone.deliver() == 1


def test_only_test_devices_and_permission(ann, phone):
    ann("PUT", "devices/somebody-else", DEVICE | {"token": "12" * 32}, 204)
    ann("PUT", "devices/phone-one", DEVICE | {"permission": "denied"}, 204)
    ann.add("4.2.1")
    run("publish")
    assert phone.deliver() == 0


@pytest.mark.parametrize(
    ("status", "reason", "verdict"),
    [(400, "BadDeviceToken", "ok"), (403, "InvalidProviderToken", "403 InvalidProviderToken")],
)
def test_key_check_needs_no_phone(phone, status, reason, verdict):
    phone.answers = [httpx.Response(status, json={"reason": reason})]
    assert phone.sender.check() == verdict
    assert phone.requests[-1].url.path == "/3/device/" + "0" * 64


def test_reassess_drops_a_false_alert_without_ringing(ann, phone, monkeypatch):
    """What `vm.cli reassess` does after the matching rules changed."""
    with monkeypatch.context() as old:
        old.setattr(engine, "assess", lambda *_: ("affected", [], ["in_range"]))
        ann.add("9.0.0")  # outside the affected range
        run("publish")
        assert ann.events() == ["high"] and phone.deliver() == 1
    engine.absorb(None)
    assert ann.events() == [] and phone.deliver() == 0
    match = ann("GET", "cves/" + demo.SECOND)["matches"][0]
    assert match["impact"] == "excluded"
