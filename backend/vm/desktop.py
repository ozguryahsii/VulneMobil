"""Mac sign-in: the app shows a code, the system browser approves it, the app polls."""

import base64
import hmac
import html
import secrets
import uuid
from datetime import timedelta
from urllib.parse import urlencode

from . import auth, db
from .config import settings
from .errors import ApiError

TTL = timedelta(minutes=3)
ALPHABET = "BCDFGHJKLMNPQRSTVWXZ"
COOKIE = "vm_desktop"
PATH = "/v1/auth/desktop"


def start(provider: str, nonce: str) -> dict:
    if not auth.desktop_ready(provider):
        raise ApiError("provider_not_configured")
    with db.tx() as conn:
        now = db.now(conn)
        bound = conn.execute(
            "UPDATE challenges SET provider = %s WHERE nonce_hash = %s AND provider IS NULL"
            " AND used_at IS NULL AND expires_at > %s",
            (provider, auth.digest(nonce), now),
        )
        if bound.rowcount != 1:
            raise ApiError("invalid_identity")
        device = secrets.token_urlsafe(32)
        letters = "".join(secrets.choice(ALPHABET) for _ in range(8))
        code = f"{letters[:4]}-{letters[4:]}"
        conn.execute(
            "INSERT INTO desktop_logins (id, provider, nonce, device_hash, user_code, expires_at)"
            " VALUES (%s, %s, %s, %s, %s, %s)",
            (uuid.uuid4(), provider, nonce, auth.digest(device), code, now + TTL),
        )
    url = f"{settings().origin}{PATH}/verify?" + urlencode({"user_code": code})
    return {"verificationUrl": url, "deviceCode": device, "userCode": code}


def poll(device: str) -> str | None:
    with db.tx() as conn:
        row = conn.execute(
            "SELECT id, status, id_token FROM desktop_logins"
            " WHERE device_hash = %s AND expires_at > %s FOR UPDATE",
            (auth.digest(device), db.now(conn)),
        ).fetchone()
        if not row or row["status"] == "delivered":
            raise ApiError("not_found")
        if row["status"] == "denied":
            raise ApiError("forbidden")
        if row["status"] != "approved":
            return None
        conn.execute(
            "UPDATE desktop_logins SET status = 'delivered', id_token = NULL WHERE id = %s",
            (row["id"],),
        )
        return row["id_token"]


def _find(conn, where: str, value) -> dict:
    row = conn.execute(
        f"SELECT * FROM desktop_logins WHERE {where} = %s AND expires_at > %s FOR UPDATE",
        (value, db.now(conn)),
    ).fetchone()
    if not row:
        raise ApiError("not_found")
    return row


def csrf(cookie: str, code: str) -> str:
    return hmac.new(cookie.encode(), code.encode(), "sha256").hexdigest()


def show(code: str, cookie: str, en: bool) -> str:
    """Read only. Opening or prefetching the link approves nothing."""
    with db.tx() as conn:
        row = _find(conn, "user_code", code)
    if row["status"] != "pending":
        raise ApiError("not_found")
    name = row["provider"].capitalize()
    test = ""
    if settings().fake_identity:
        label = "Test account" if en else "Test hesabı"
        test = (
            f'<fieldset><legend>{label}</legend><label><input type="radio" name="subject"'
            ' value="demo-a" checked> A</label> <label><input type="radio" name="subject"'
            ' value="demo-b"> B</label></fieldset>'
        )
    lead = (
        f"Does the VulneMobil app show this same code? Continue with {name} only if you just started this sign-in."
        if en
        else f"VulneMobil uygulamasında aynı kod mu görünüyor? Yalnız bu girişi sen başlattıysan {name} ile devam et."
    )
    yes, no = (
        (f"Codes match, continue with {name}", "Cancel")
        if en
        else (f"Kodlar aynı, {name} ile devam et", "Vazgeç")
    )
    return page(
        f"<p>{lead}</p><p class=code>{html.escape(row['user_code'])}</p>"
        f'<form method="post" action="{PATH}/verify">'
        f'<input type="hidden" name="user_code" value="{html.escape(row["user_code"])}">'
        f'<input type="hidden" name="csrf" value="{csrf(cookie, row["user_code"])}">{test}'
        f'<button name="action" value="approve">{yes}</button>'
        f'<button class="plain" name="action" value="deny">{no}</button></form>',
        en,
    )


def confirm(code: str, token: str, cookie: str, action: str, subject: str) -> str | None:
    """Returns the provider URL, or None when finished here."""
    if not cookie or not hmac.compare_digest(token.encode(), csrf(cookie, code).encode()):
        raise ApiError("forbidden")
    with db.tx() as conn:
        row = _find(conn, "user_code", code)
        if row["status"] != "pending":
            raise ApiError("not_found")
        if action != "approve":
            conn.execute("UPDATE desktop_logins SET status = 'denied' WHERE id = %s", (row["id"],))
            return None
        if settings().fake_identity:
            from . import fake

            if subject not in ("demo-a", "demo-b"):
                raise ApiError("validation", ["subject"])
            _approve(conn, row, fake.issue(row["provider"], subject, row["nonce"]))
            return None
        state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
        conn.execute(
            "UPDATE desktop_logins SET status = 'confirmed', browser_hash = %s, state_hash = %s,"
            " verifier = %s WHERE id = %s",
            (auth.digest(cookie), auth.digest(state), verifier, row["id"]),
        )
    s = settings()
    query = {
        "response_type": "code",
        "redirect_uri": f"{s.origin}{PATH}/callback",
        "state": state,
        "nonce": row["nonce"],
    }
    if row["provider"] == "google":
        proof = base64.urlsafe_b64encode(auth.digest(verifier)).rstrip(b"=").decode()
        query |= {
            "client_id": s.google_web_id,
            "scope": "openid",
            "prompt": "select_account",
            "code_challenge": proof,
            "code_challenge_method": "S256",
        }
        return "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(query)
    # Without scopes Apple answers with a GET redirect, so a Lax cookie is enough.
    query |= {"client_id": s.apple_service_id, "response_mode": "query"}
    return "https://appleid.apple.com/auth/authorize?" + urlencode(query)


def callback(state: str, code: str, cookie: str) -> bool:
    with db.tx() as conn:
        row = _find(conn, "state_hash", auth.digest(state))
        if row["status"] != "confirmed" or not hmac.compare_digest(
            row["browser_hash"], auth.digest(cookie)
        ):
            raise ApiError("forbidden")
        # The state is spent before the exchange, whatever its outcome.
        conn.execute(
            "UPDATE desktop_logins SET state_hash = NULL, status = %s WHERE id = %s",
            ("confirmed" if code else "denied", row["id"]),
        )
    if not code:
        return False
    token = auth.exchange(
        row["provider"], code, row["verifier"], f"{settings().origin}{PATH}/callback"
    )
    auth.verify_identity(row["provider"], token, row["nonce"])
    with db.tx() as conn:
        _approve(conn, _find(conn, "id", row["id"]), token)
    return True


def _approve(conn, row: dict, token: str) -> None:
    conn.execute(
        "UPDATE desktop_logins SET status = 'approved', id_token = %s, verifier = NULL"
        " WHERE id = %s",
        (token, row["id"]),
    )


def page(body: str, en: bool) -> str:
    return (
        f'<!doctype html><html lang="{"en" if en else "tr"}"><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width"><title>VulneMobil</title><style>'
        "body{background:#070f24;color:#fff;font:17px/1.5 system-ui;max-width:30rem;"
        "margin:12vh auto;padding:0 1.5rem}.code{font:700 2.2rem ui-monospace,monospace;"
        "letter-spacing:.12em;color:#ffd128}button{display:block;width:100%;min-height:48px;"
        "margin:.8rem 0;border:0;border-radius:12px;background:#ffd128;color:#070f24;"
        "font:600 1rem system-ui;cursor:pointer}.plain{background:#22304f;color:#fff}"
        "fieldset{border:1px solid #42527a;border-radius:12px}label{margin-right:1.5rem}"
        f"</style><h1>VulneMobil</h1>{body}</html>"
    )
