"""Identity proof, single-use challenges, rotating sessions and account deletion."""

import hashlib
import hmac
import logging
import secrets
import time
import uuid
from datetime import timedelta

import httpx
import jwt

from . import db
from .config import secret, settings
from .errors import ApiError

log = logging.getLogger("vm.auth")
CHALLENGE_TTL = timedelta(minutes=10)
ACCESS_TTL = timedelta(minutes=15)
REFRESH_TTL = timedelta(days=60)
REAUTH_TTL = timedelta(minutes=5)
RETRY_WINDOW = timedelta(seconds=60)
MAX_PROOF_AGE = timedelta(minutes=10)
PROVIDERS = {
    "apple": {
        "issuers": ["https://appleid.apple.com"],
        "keys": "https://appleid.apple.com/auth/keys",
        "algorithms": ["RS256", "ES256"],
    },
    "google": {
        "issuers": ["https://accounts.google.com", "accounts.google.com"],
        "keys": "https://www.googleapis.com/oauth2/v3/certs",
        "algorithms": ["RS256"],
    },
}
_keys: dict[str, jwt.PyJWKClient] = {}


def digest(value: str) -> bytes:
    return hashlib.sha256(value.encode()).digest()


def audiences(provider: str) -> list[str]:
    s = settings()
    if provider == "apple":
        return [*s.apple_audiences, *filter(None, [s.apple_service_id])]
    return [*s.google_audiences, *filter(None, [s.google_web_id])]


def synthetic(provider: str, token: str) -> bool:
    """Only picks which key and audience the token must pass. It proves nothing by itself."""
    from . import fake

    try:
        claims = jwt.decode(token, options={"verify_signature": False})
    except jwt.PyJWTError as error:
        raise ApiError("invalid_identity") from error
    return claims.get("aud") == fake.audience(provider)


def verify_identity(provider: str, token: str, nonce: str) -> str:
    """Returns the stable subject. Checks signature, issuer, audience, age and nonce."""
    rules = PROVIDERS[provider]
    if settings().fake_identity and (not audiences(provider) or synthetic(provider, token)):
        from . import fake

        key, allowed, algorithms = fake.public_key(), [fake.audience(provider)], ["RS256"]
    else:
        allowed, algorithms = audiences(provider), rules["algorithms"]
        if not allowed:
            raise ApiError("provider_not_configured")
        client = _keys.setdefault(
            provider,
            jwt.PyJWKClient(
                rules["keys"],
                cache_keys=True,
                lifespan=3600,
                timeout=10,
                # Python inside the Mac app has no certificate list of its own.
                ssl_context=httpx.create_ssl_context(),
            ),
        )
        try:
            key = client.get_signing_key_from_jwt(token).key
        except jwt.PyJWKClientConnectionError as error:
            raise ApiError("provider_unavailable") from error
        except jwt.PyJWTError as error:
            raise ApiError("invalid_identity") from error
    try:
        claims = jwt.decode(
            token,
            key,
            algorithms=algorithms,
            audience=allowed,
            issuer=rules["issuers"],
            leeway=30,
            options={"require": ["exp", "iat", "iss", "aud", "sub"]},
        )
    except jwt.PyJWTError as error:
        log.info("identity rejected provider=%s reason=%s", provider, type(error).__name__)
        raise ApiError("invalid_identity") from error
    if time.time() - claims["iat"] > MAX_PROOF_AGE.total_seconds():
        raise ApiError("invalid_identity")
    if not claims.get("nonce"):
        # GoogleSignin.signIn() cannot pass our nonce yet. Never accept an unbound token.
        raise ApiError("nonce_missing")
    if not hmac.compare_digest(str(claims["nonce"]).encode(), nonce.encode()):
        raise ApiError("invalid_identity")
    if not isinstance(claims["sub"], str) or not claims["sub"]:
        raise ApiError("invalid_identity")
    return claims["sub"]


def challenge(conn) -> str:
    nonce = secrets.token_urlsafe(32)
    conn.execute(
        "INSERT INTO challenges (nonce_hash, expires_at) VALUES (%s, %s)",
        (digest(nonce), db.now(conn) + CHALLENGE_TTL),
    )
    return nonce


def consume(conn, provider: str, nonce: str) -> None:
    """Atomic. Two parallel requests with one nonce cannot both succeed."""
    done = conn.execute(
        "UPDATE challenges SET used_at = %s, provider = %s WHERE nonce_hash = %s"
        " AND used_at IS NULL AND expires_at > %s AND (provider IS NULL OR provider = %s)",
        (now := db.now(conn), provider, digest(nonce), now, provider),
    )
    if done.rowcount != 1:
        raise ApiError("invalid_identity")


def login(provider: str, token: str, nonce: str, language: str) -> dict:
    subject = verify_identity(provider, token, nonce)
    with db.tx() as conn:
        consume(conn, provider, nonce)
        now = db.now(conn)
        # Accounts are linked only by provider and subject, never by e-mail.
        user = conn.execute(
            "INSERT INTO users (id, provider, subject, language, created_at)"
            " VALUES (%s, %s, %s, %s, %s) ON CONFLICT (provider, subject)"
            " DO UPDATE SET subject = excluded.subject RETURNING id",
            (uuid.uuid4(), provider, subject, language, now),
        ).fetchone()["id"]
        conn.execute(
            "INSERT INTO preferences (user_id, timezone) VALUES (%s, %s) ON CONFLICT DO NOTHING",
            (user, settings().timezone),
        )
        access, refresh = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
        conn.execute(
            "INSERT INTO sessions (id, user_id, access_hash, access_expires, refresh_hash,"
            " refresh_expires, created_at) VALUES (%s, %s, %s, %s, %s, %s, %s)",
            (
                uuid.uuid4(),
                user,
                digest(access),
                now + ACCESS_TTL,
                digest(refresh),
                now + REFRESH_TTL,
                now,
            ),
        )
    return {"accessToken": access, "refreshToken": refresh, "expiresAt": now + ACCESS_TTL}


def refresh(token: str) -> dict:
    """Rotates the pair. Reusing an old refresh token revokes the session.

    One exception keeps a phone signed in when the response was lost: the previous token
    works once more within a minute if nobody has used the pair that replaced it.
    """
    failed = False
    with db.tx() as conn:
        now, old = db.now(conn), digest(token)
        s = conn.execute(
            "SELECT * FROM sessions WHERE (refresh_hash = %s OR previous_hash = %s)"
            " AND revoked_at IS NULL AND refresh_expires > %s FOR UPDATE",
            (old, old, now),
        ).fetchone()
        if not s:
            raise ApiError("invalid_session")
        current = s["refresh_hash"] == old
        if not current and (s["used"] or now - s["rotated_at"] > RETRY_WINDOW):
            revoke(conn, s["id"], now)
            failed = True
        else:
            access, new = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
            conn.execute(
                "UPDATE sessions SET access_hash = %s, access_expires = %s, refresh_hash = %s,"
                " refresh_expires = %s, previous_hash = %s, rotated_at = %s, used = false"
                " WHERE id = %s",
                (
                    digest(access),
                    now + ACCESS_TTL,
                    digest(new),
                    now + REFRESH_TTL,
                    old,
                    now if current else s["rotated_at"],
                    s["id"],
                ),
            )
    if failed:
        log.warning("refresh token reuse, session revoked")
        raise ApiError("invalid_session")
    return {"accessToken": access, "refreshToken": new, "expiresAt": now + ACCESS_TTL}


def revoke(conn, session_id, now) -> None:
    """Sign-out also unlinks the phones registered by this session."""
    conn.execute("UPDATE sessions SET revoked_at = %s WHERE id = %s", (now, session_id))
    conn.execute("DELETE FROM devices WHERE session_id = %s", (session_id,))


def authenticate(header: str | None) -> dict:
    scheme, _, token = (header or "").partition(" ")
    if scheme.casefold() != "bearer" or not token:
        raise ApiError("invalid_session")
    with db.tx() as conn:
        s = conn.execute(
            "SELECT s.id AS session_id, s.used, u.id AS user_id, u.provider, u.subject, u.language"
            " FROM sessions s JOIN users u ON u.id = s.user_id"
            " WHERE s.access_hash = %s AND s.revoked_at IS NULL AND s.access_expires > %s",
            (digest(token), db.now(conn)),
        ).fetchone()
        if not s:
            raise ApiError("invalid_session")
        if not s["used"]:
            conn.execute("UPDATE sessions SET used = true WHERE id = %s", (s["session_id"],))
    return s


def reauth(user: dict, token: str, nonce: str, code: str | None = None) -> str:
    subject = verify_identity(user["provider"], token, nonce)
    if not hmac.compare_digest(subject.encode(), user["subject"].encode()):
        raise ApiError("forbidden")
    with db.tx() as conn:
        consume(conn, user["provider"], nonce)
        proof = secrets.token_urlsafe(32)
        # The browser sign-in already traded its code, so that grant only has to be found.
        grant = conn.execute(
            "DELETE FROM apple_grants WHERE proof_hash = %s AND expires_at > %s"
            " RETURNING token, client_id",
            (digest(token), db.now(conn)),
        ).fetchone()
        conn.execute(
            "INSERT INTO reauth_tokens (token_hash, session_id, expires_at, apple_token,"
            " apple_client) VALUES (%s, %s, %s, %s, %s)",
            (
                digest(proof),
                user["session_id"],
                db.now(conn) + REAUTH_TTL,
                grant and grant["token"],
                grant and grant["client_id"],
            ),
        )
    if code and not grant and user["provider"] == "apple" and revocable(token):
        _keep_grant(proof, token, subject, code)
    return proof


def revocable(token: str) -> bool:
    """Withdrawing access at Apple needs our Apple key. Test accounts have nothing there."""
    s = settings()
    if s.fake_identity and synthetic("apple", token):
        return False
    return bool(s.apple_team_id and s.apple_key_id and s.apple_key_file)


def _keep_grant(proof: str, token: str, subject: str, code: str) -> None:
    """A failure here must not keep anybody from deleting their account."""
    client = jwt.decode(token, options={"verify_signature": False})["aud"]
    try:
        answer = _apple("token", client, {"grant_type": "authorization_code", "code": code})
        claims = jwt.decode(answer["id_token"], options={"verify_signature": False})
        if claims["sub"] != subject:
            raise ValueError("Another account")
        grant = answer["refresh_token"]
    except (httpx.HTTPError, jwt.PyJWTError, KeyError, ValueError, OSError) as error:
        log.warning("apple grant not kept reason=%s", type(error).__name__)
        return
    with db.tx() as conn:
        conn.execute(
            "UPDATE reauth_tokens SET apple_token = %s, apple_client = %s WHERE token_hash = %s",
            (grant, client, digest(proof)),
        )


def _apple(path: str, client: str, form: dict) -> dict:
    s = settings()
    with db.tx() as conn:
        issued = int(db.now(conn).timestamp())
    claims = {
        "iss": s.apple_team_id,
        "iat": issued,
        "exp": issued + 300,
        "aud": "https://appleid.apple.com",
        "sub": client,
    }
    key = secret(s.apple_key_file)
    signed = jwt.encode(claims, key, algorithm="ES256", headers={"kid": s.apple_key_id})
    r = httpx.post(
        "https://appleid.apple.com/auth/" + path,
        data=form | {"client_id": client, "client_secret": signed},
        timeout=15,
    )
    r.raise_for_status()
    return r.json() if r.content else {}


def check_key(client: str) -> str:
    """Apple judges the key before the code, and this code belongs to nobody."""
    try:
        _apple("token", client, {"grant_type": "authorization_code", "code": "check"})
    except httpx.HTTPStatusError as error:
        reason = str(error.response.json().get("error", ""))
        return "ok" if reason == "invalid_grant" else reason
    except httpx.TransportError as error:
        return type(error).__name__
    return "unexpected answer"


def withdraw_access() -> int:
    """Tells Apple about deleted accounts. Repeats for about a day while Apple is away."""
    done = 0
    while True:
        with db.tx() as conn:
            row = conn.execute(
                "SELECT * FROM revocations WHERE next_at <= %s ORDER BY id LIMIT 1"
                " FOR UPDATE SKIP LOCKED",
                (db.now(conn),),
            ).fetchone()
            if not row:
                return done
            form = {"token": row["token"], "token_type_hint": "refresh_token"}
            try:
                _apple("revoke", row["client_id"], form)
                finished = True
            except (httpx.HTTPError, ValueError, OSError) as error:
                finished = row["attempts"] >= 11
                log.warning("apple revocation failed reason=%s", type(error).__name__)
            if finished:
                conn.execute("DELETE FROM revocations WHERE id = %s", (row["id"],))
                done += 1
            else:
                wait = timedelta(minutes=2 ** row["attempts"])
                conn.execute(
                    "UPDATE revocations SET attempts = attempts + 1, next_at = %s WHERE id = %s",
                    (db.now(conn) + wait, row["id"]),
                )


def delete_account(user: dict, proof: str) -> None:
    with db.tx() as conn:
        now = db.now(conn)
        done = conn.execute(
            "UPDATE reauth_tokens SET used_at = %s WHERE token_hash = %s AND session_id = %s"
            " AND used_at IS NULL AND expires_at > %s RETURNING apple_token, apple_client",
            (now, digest(proof), user["session_id"], now),
        ).fetchone()
        if not done:
            raise ApiError("forbidden")
        if done["apple_token"]:
            conn.execute(
                "INSERT INTO revocations (token, client_id, next_at) VALUES (%s, %s, %s)",
                (done["apple_token"], done["apple_client"], now),
            )
        # Sessions, devices, inventory, alerts and pending pushes go with the account.
        conn.execute("DELETE FROM users WHERE id = %s", (user["user_id"],))


def limit(bucket: str, hits: int, seconds: int) -> None:
    """Fixed window counter shared by all server processes."""
    with db.tx() as conn:
        row = conn.execute(
            "INSERT INTO rate_limits VALUES (%s, to_timestamp(floor(extract(epoch FROM now())"
            " / %s) * %s), 1) ON CONFLICT (bucket, window_start)"
            " DO UPDATE SET hits = rate_limits.hits + 1 RETURNING hits",
            (bucket, seconds, seconds),
        ).fetchone()
    if row["hits"] > hits:
        raise ApiError("rate_limited", retry_after=seconds)


def exchange(provider: str, code: str, verifier: str, redirect: str) -> str:
    """Desktop browser sign-in. Trades the authorization code for an ID token."""
    s = settings()
    form = {"grant_type": "authorization_code", "code": code, "redirect_uri": redirect}
    try:
        if provider == "google":
            r = httpx.post(
                "https://oauth2.googleapis.com/token",
                data=form
                | {
                    "client_id": s.google_web_id,
                    "client_secret": secret(s.google_secret_file),
                    "code_verifier": verifier,
                },
                timeout=15,
            )
            r.raise_for_status()
            answer = r.json()
        else:
            answer = _apple("token", s.apple_service_id, form)
    except httpx.HTTPStatusError as error:
        status = error.response.status_code
        log.warning("code exchange failed provider=%s status=%s", provider, status)
        raise ApiError("invalid_identity") from error
    except httpx.HTTPError as error:
        raise ApiError("provider_unavailable") from error
    if not (token := answer.get("id_token")):
        raise ApiError("invalid_identity")
    if provider == "apple" and answer.get("refresh_token"):
        # Needed only if this sign-in turns out to be the proof for deleting the account.
        with db.tx() as conn:
            conn.execute(
                "INSERT INTO apple_grants VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING",
                (
                    digest(token),
                    answer["refresh_token"],
                    s.apple_service_id,
                    db.now(conn) + CHALLENGE_TTL,
                ),
            )
    return token


def desktop_ready(provider: str) -> bool:
    s = settings()
    if s.fake_identity:
        # Over a LAN the pairing code protects test accounts, and this page does not ask for it.
        return not s.pairing_code
    if provider == "google":
        return bool(s.google_web_id and s.google_secret_file)
    return bool(s.apple_service_id and s.apple_team_id and s.apple_key_id and s.apple_key_file)
