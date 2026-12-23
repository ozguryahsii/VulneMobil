import re
import time
from types import SimpleNamespace

import jwt
import pytest
from conftest import Client, forward, make, sign_in
from cryptography.hazmat.primitives.asymmetric import rsa

from vm import auth, config, db, desktop, fake
from vm.errors import ApiError


def attempt(guest, provider="apple", expect=401, **claims):
    nonce = guest("POST", "auth/challenge")["nonce"]
    token = fake.issue(provider, "eve", claims.pop("nonce", nonce), **claims)
    return guest("POST", "auth/" + provider, {"idToken": token, "nonce": nonce}, expect)


def test_token_checks(guest):
    attempt(guest, expect=200)
    attempt(guest, iss="https://evil.example")
    attempt(guest, aud="another-app")
    attempt(guest, exp=int(time.time()) - 60)
    attempt(guest, iat=int(time.time()) - 3600)
    attempt(guest, nonce="something-else")
    assert attempt(guest, "google", nonce=None)["code"] == "nonce_missing"
    nonce = guest("POST", "auth/challenge")["nonce"]
    apple = fake.issue("apple", "eve", nonce)
    guest("POST", "auth/google", {"idToken": apple, "nonce": nonce}, 401)
    head, body, signature = apple.split(".")
    forged = f"{head}.{body}.{signature[::-1]}"
    guest("POST", "auth/apple", {"idToken": forged, "nonce": nonce}, 401)
    guest("POST", "auth/apple", {"idToken": "x", "nonce": nonce}, 401)
    guest("POST", "auth/apple", {"idToken": apple, "nonce": nonce}, 200)
    # The proof is spent.
    guest("POST", "auth/apple", {"idToken": apple, "nonce": nonce}, 401)


def test_challenge_expires(guest):
    nonce = guest("POST", "auth/challenge")["nonce"]
    forward(minutes=11)
    token = fake.issue("apple", "eve", nonce, iat=int(time.time()) + 0)
    guest("POST", "auth/apple", {"idToken": token, "nonce": nonce}, 401)


def test_same_subject_different_provider_is_another_account():
    a, b = sign_in("same", "apple"), sign_in("same", "google")
    again = sign_in("same", "apple")
    assert a("GET", "me")["id"] == again("GET", "me")["id"] != b("GET", "me")["id"]


def test_refresh_rotation_and_reuse(ann, guest):
    first = ann.session
    second = guest("POST", "auth/refresh", {"refreshToken": first["refreshToken"]})
    ann("GET", "me", expect=401)
    # The answer was lost, the phone repeats the request.
    third = guest("POST", "auth/refresh", {"refreshToken": first["refreshToken"]})
    guest("POST", "auth/refresh", {"refreshToken": second["refreshToken"]}, 401)
    phone = Client(third)
    phone("GET", "me")
    # Once the new pair is in use, the old token is a replay and ends the session.
    guest("POST", "auth/refresh", {"refreshToken": first["refreshToken"]}, 401)
    phone("GET", "me", expect=401)
    guest("POST", "auth/refresh", {"refreshToken": third["refreshToken"]}, 401)


def test_expiry_and_logout(ann, guest):
    forward(minutes=16)
    ann("GET", "me", expect=401)
    ann.session = guest("POST", "auth/refresh", {"refreshToken": ann.session["refreshToken"]})
    ann("PUT", "devices/phone-123", DEVICE, 204)
    ann("POST", "auth/logout", expect=204)
    ann("GET", "me", expect=401)
    guest("POST", "auth/refresh", {"refreshToken": ann.session["refreshToken"]}, 401)
    with db.tx() as conn:
        assert conn.execute("SELECT count(*) n FROM devices").fetchone()["n"] == 0


DEVICE = {"token": "ab" * 32, "environment": "sandbox", "permission": "granted"}


def proof(client: Client, subject: str, provider="apple") -> dict:
    nonce = client("POST", "auth/challenge")["nonce"]
    return {"idToken": fake.issue(provider, subject, nonce), "nonce": nonce}


def test_delete_needs_fresh_proof(ann, bob, seeded):
    ann.add("4.2.1")
    ann("DELETE", "me", {"reauthToken": "guess"}, 403)
    ann("POST", "auth/reauth", proof(ann, "bob"), 403)
    ann("POST", "auth/reauth", proof(ann, "ann", "google"), 401)
    token = ann("POST", "auth/reauth", proof(ann, "ann"))
    other = sign_in("ann")
    other("DELETE", "me", token, 403)  # bound to the session that asked
    bob("DELETE", "me", token, 403)
    ann("DELETE", "me", token, 204)
    ann("GET", "me", expect=401)
    other("GET", "me", expect=401)
    with db.tx() as conn:
        assert conn.execute("SELECT count(*) n FROM inventory").fetchone()["n"] == 0
    assert bob("GET", "me")
    assert sign_in("ann")("GET", "inventory")["items"] == []


def test_reauth_token_expires(ann):
    token = ann("POST", "auth/reauth", proof(ann, "ann"))
    forward(minutes=6)
    ann("DELETE", "me", token, 403)


def test_rate_limit(guest):
    for _ in range(60):
        guest("POST", "auth/challenge")
    r = guest.raw("POST", "auth/challenge")
    assert r.status_code == 429 and r.json()["retryAfter"] == 300


# Mac sign-in


def begin(guest, provider="apple"):
    nonce = guest("POST", "auth/challenge")["nonce"]
    return nonce, guest("POST", "auth/desktop/start", {"provider": provider, "nonce": nonce})


def form(client, url) -> dict:
    r = client.http.get(url)
    assert r.status_code == 200
    return dict(re.findall(r'name="(user_code|csrf)" value="([^"]+)"', r.text))


def test_desktop_flow(guest):
    nonce, login = begin(guest)
    poll = {"deviceCode": login["deviceCode"]}
    guest("POST", "auth/desktop/poll", poll, 204)
    browser = Client()
    assert login["deviceCode"] not in browser.http.get(login["verificationUrl"]).text
    fields = form(browser, login["verificationUrl"])
    # Reading the page approves nothing.
    guest("POST", "auth/desktop/poll", poll, 204)
    path = "/v1/auth/desktop/verify"
    approve = fields | {"action": "approve", "subject": "demo-a"}
    assert Client().http.post(path, data=approve).status_code == 403  # another browser
    assert browser.http.post(path, data=approve | {"csrf": "x"}).status_code == 403
    guest("POST", "auth/desktop/poll", poll, 204)
    assert browser.http.post(path, data=approve).status_code == 200
    assert browser.http.post(path, data=approve).status_code == 404
    token = guest("POST", "auth/desktop/poll", poll)["idToken"]
    guest("POST", "auth/desktop/poll", poll, 404)
    # The challenge was bound to Apple when the desktop login started.
    guest("POST", "auth/google", {"idToken": token, "nonce": nonce}, 401)
    guest("POST", "auth/apple", {"idToken": token, "nonce": nonce})


def test_desktop_denied_expired_and_bad_nonce(guest):
    _, login = begin(guest)
    browser = Client()
    fields = form(browser, login["verificationUrl"])
    browser.http.post("/v1/auth/desktop/verify", data=fields | {"action": "deny"})
    guest("POST", "auth/desktop/poll", {"deviceCode": login["deviceCode"]}, 403)
    _, login = begin(guest)
    forward(seconds=181)
    guest("POST", "auth/desktop/poll", {"deviceCode": login["deviceCode"]}, 404)
    guest("POST", "auth/desktop/start", {"provider": "apple", "nonce": "made-up"}, 401)


def test_desktop_provider_redirect(guest, monkeypatch, tmp_path):
    """Real provider branch with the token exchange replaced."""
    (tmp_path / "secret").write_text("not-a-secret")
    config.override(
        make(
            fake_identity=False,
            google_web_id="web-client",
            google_secret_file=str(tmp_path / "secret"),
        )
    )
    nonce, login = begin(guest, "google")
    browser = Client()
    fields = form(browser, login["verificationUrl"])
    r = browser.http.post("/v1/auth/desktop/verify", data=fields | {"action": "approve"})
    target = r.headers["location"]
    assert r.status_code == 303 and target.startswith("https://accounts.google.com/")
    assert f"nonce={nonce}" in target and "code_challenge_method=S256" in target
    state = re.search(r"state=([^&]+)", target)[1]
    seen = {}

    def exchange(provider, code, verifier, redirect):
        seen.update(code=code, verifier=verifier)
        return "id-token"

    monkeypatch.setattr(auth, "exchange", exchange)
    monkeypatch.setattr(auth, "verify_identity", lambda *a: "subject")
    url = f"/v1/auth/desktop/callback?state={state}&code=abc"
    assert Client().http.get(url).status_code == 403  # login CSRF from another browser
    assert browser.http.get(url).status_code == 200
    assert seen["code"] == "abc" and len(seen["verifier"]) >= 43
    assert browser.http.get(url).status_code == 404
    answer = guest("POST", "auth/desktop/poll", {"deviceCode": login["deviceCode"]})
    assert answer == {"idToken": "id-token"}


def test_unconfigured_provider_is_refused(guest):
    config.override(make(fake_identity=False))
    nonce = guest("POST", "auth/challenge")["nonce"]
    body = {"idToken": "x", "nonce": nonce}
    assert guest("POST", "auth/apple", body, 503)["code"] == "provider_not_configured"
    with pytest.raises(ApiError):
        desktop.start("apple", nonce)


def test_test_identities_never_run_in_production():
    with pytest.raises(RuntimeError, match="refused"):
        make(env="production", origin="https://api.example.com")
    with pytest.raises(RuntimeError, match="loopback or LAN"):
        make(origin="https://api.example.com")
    with pytest.raises(RuntimeError, match="PAIRING"):
        make(origin="http://mac.local:8787")
    with pytest.raises(RuntimeError, match="HTTPS"):
        make(env="production", origin="http://api.example.com", fake_identity=False)


def test_trial_identity_and_pairing(guest):
    config.override(make(origin="http://mac.local:8787", pairing_code="BCDF-GHJK"))
    nonce = guest("POST", "auth/challenge")["nonce"]
    body = {"account": "a", "nonce": nonce, "code": "wrong"}
    assert guest.http.post("/trial/identity", json=body).status_code == 403
    r = guest.http.post("/trial/identity", json=body | {"code": "bcdf-ghjk"})
    guest("POST", "auth/apple", {"idToken": r.json()["idToken"], "nonce": nonce})
    guest("POST", "auth/desktop/start", {"provider": "apple", "nonce": nonce}, 503)
    config.override(make(fake_identity=False))
    assert guest.http.post("/trial/identity", json=body).status_code == 404


def test_trial_server_also_takes_real_identities(guest, monkeypatch):
    """Real tokens keep every check. Only the key server is replaced here."""
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    class Keys:
        def get_signing_key_from_jwt(self, token):
            return SimpleNamespace(key=key.public_key())

    monkeypatch.setattr(auth, "_keys", {"apple": Keys(), "google": Keys()})
    client = "1-a.apps.googleusercontent.com"

    def send(provider, expect, signer=key, **claims):
        nonce = guest("POST", "auth/challenge")["nonce"]
        now = int(time.time())
        body = {
            "iss": auth.PROVIDERS[provider]["issuers"][0],
            "aud": "com.example.app" if provider == "apple" else client,
            "sub": "demo-a",
            "iat": now,
            "exp": now + 600,
            "nonce": nonce,
        } | claims
        token = jwt.encode(body, signer, algorithm="RS256")
        return guest("POST", "auth/" + provider, {"idToken": token, "nonce": nonce}, expect)

    send("apple", 401)  # no real application is configured yet
    config.override(make(apple_audiences=("com.example.app",), google_audiences=(client,)))
    send("apple", 200)
    send("google", 200)
    send("google", 401, aud="another-client")
    send("google", 401, nonce="something-else")
    send("google", 401, iss="https://evil.example")
    # Naming the test audience does not help without the test key.
    send("apple", 401, aud=fake.audience("apple"))
    other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    send("apple", 401, signer=other)
    attempt(guest, expect=200)
