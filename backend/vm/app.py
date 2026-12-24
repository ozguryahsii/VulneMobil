"""HTTP surface for contracts/openapi.yaml, API 1.12.0."""

import hashlib
import hmac
import json
import logging
import re
import secrets
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime
from html import escape
from pathlib import Path
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, available_timezones

from fastapi import Depends, FastAPI, Form, Header, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from psycopg.types.json import Jsonb
from pydantic import AfterValidator, AwareDatetime, BaseModel, ConfigDict, Field
from starlette.exceptions import HTTPException

from . import auth, db, demo, desktop, engine, feed, history, jobs, lookup, plans, releases
from .config import loopback, settings
from .errors import ApiError
from .rules import fold
from .text import ERRORS, language, pick

log = logging.getLogger("vm.http")


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings()
    yield
    db.close()


app = FastAPI(lifespan=lifespan, openapi_url=None, docs_url=None, redoc_url=None)


# Shared plumbing


@app.middleware("http")
async def envelope(request: Request, call_next):
    """Request id, safe headers and a log line without query strings, bodies or tokens."""
    request.state.id = str(uuid.uuid4())
    started = time.monotonic()
    size = request.headers.get("content-length", "0")
    if not size.isdigit() or int(size) > 65536:
        response = failure(request, ApiError("validation", ["body"]))
    else:
        try:
            response = await call_next(request)
        except Exception:
            log.exception("unhandled request=%s", request.state.id)
            response = failure(request, None)
    route = request.scope.get("route")
    log.info(
        "%s %s %s %dms request=%s",
        request.method,
        getattr(route, "path", "unmatched"),
        response.status_code,
        (time.monotonic() - started) * 1000,
        request.state.id,
    )
    response.headers["X-Request-ID"] = request.state.id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers.setdefault("Cache-Control", "no-store")
    return response


def failure(request: Request, error: ApiError | None) -> JSONResponse:
    code = error.code if error else "internal"
    lang = language(request.headers.get("accept-language"))
    body = {
        "code": code,
        "message": pick(ERRORS[code], lang),
        "requestId": getattr(request.state, "id", ""),
    }
    headers = {}
    if error and error.fields:
        body["fieldErrors"] = error.fields
    if error and error.retry_after:
        body["retryAfter"] = error.retry_after
        headers["Retry-After"] = str(error.retry_after)
    return JSONResponse(body, error.status if error else 500, headers)


@app.exception_handler(ApiError)
def _api_error(request: Request, error: ApiError):
    if request.url.path.startswith(desktop.PATH + "/") and "text/html" in request.headers.get(
        "accept", ""
    ):
        lang = language(request.headers.get("accept-language"))
        text = pick(ERRORS[error.code], lang)
        return html(desktop.page(f"<p>{text}</p>", lang == "en"), error.status)
    return failure(request, error)


@app.exception_handler(RequestValidationError)
def _invalid(request: Request, error: RequestValidationError):
    fields = [".".join(str(p) for p in e["loc"]) for e in error.errors()]
    return failure(request, ApiError("validation", list(dict.fromkeys(fields))))


@app.exception_handler(HTTPException)
def _http(request: Request, error: HTTPException):
    return failure(
        request, ApiError("method_not_allowed" if error.status_code == 405 else "not_found")
    )


def signed_in(authorization: Annotated[str | None, Header()] = None) -> dict:
    return auth.authenticate(authorization)


def spoken(accept_language: Annotated[str | None, Header()] = None) -> str:
    return language(accept_language)


def throttle(name: str, hits: int, seconds: int):
    def check(request: Request) -> None:
        host = request.client.host if request.client else "unknown"
        bucket = hashlib.sha256(f"{name}|{host}".encode()).hexdigest()[:32]
        auth.limit(bucket, hits, seconds)

    return Depends(check)


User = Annotated[dict, Depends(signed_in)]
Lang = Annotated[str, Depends(spoken)]
Limit = Annotated[int, Query(ge=1, le=100)]
Cursor = Annotated[str | None, Query(max_length=2000)]
Search = Annotated[str, Query(max_length=200)]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


def _zone(name: str) -> str:
    if name not in available_timezones():
        raise ValueError("unknown time zone")
    ZoneInfo(name)
    return name


def _step(value: float | None) -> float | None:
    if value is not None and abs(value * 10 - round(value * 10)) > 1e-6:
        raise ValueError("one decimal place")
    return None if value is None else round(value, 1)


Short = Annotated[str, Field(min_length=1, max_length=200)]
Count = Annotated[int, Field(ge=1, le=100000)]
Token = Annotated[str, Field(min_length=1, max_length=8000)]
Clock = Annotated[str, Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")]
# JSON carries dates as text, which strict mode would otherwise refuse.
Moment = Annotated[AwareDatetime, Field(strict=False)]


class Login(Body):
    idToken: Token
    nonce: Short


class Reauth(Login):
    authorizationCode: Annotated[str, Field(max_length=2000)] | None = None


class Refresh(Body):
    refreshToken: Short


class Profile(Body):
    language: Literal["tr", "en"]
    revision: int


class Delete(Body):
    reauthToken: Short


class Installation(Body):
    productId: Short
    version: Annotated[str, Field(max_length=100)] | None
    platform: Annotated[str, Field(max_length=100)] | None
    internet: bool | None
    critical: bool | None
    muted: bool
    environments: Count | None = None


class Edit(Installation):
    revision: int
    productName: Annotated[str, Field(max_length=500)] | None = None  # ignored


class Subscription(Body):
    kind: Literal["product", "vendor", "solution"]
    targetId: Short


class FindingEdit(Body):
    status: Literal["open", "resolved", "deferred"]
    reason: Annotated[str, Field(max_length=2000)]
    until: Moment | None
    revision: int


class PlanStart(Body):
    cveId: Short
    productId: Short
    inventoryId: Short | None  # None adds an installation
    version: Annotated[str, Field(max_length=100)] | None
    environments: Count
    accept: bool = False


class PlanEdit(Body):
    environments: Count
    fixed: Annotated[int, Field(ge=0, le=100000)]
    complete: bool = False
    newVersion: Annotated[str, Field(max_length=100)] | None = None
    accept: bool = False
    revision: int


class AlertEdit(Body):
    read: bool
    snoozeUntil: Moment | None
    revision: int


class Preferences(Body):
    mode: Literal["important", "urgent", "digest", "off", "all"]
    timezone: Annotated[str, AfterValidator(_zone)]
    quietStart: Clock | None
    quietEnd: Clock | None
    bypass: bool
    revision: int
    solutions: bool | None = None
    generalMinCvss: Annotated[float, Field(ge=0, le=10), AfterValidator(_step)] | None
    verifyCritical: bool
    activeExploitation: bool
    sound: Literal["ghost", "door", "bell", "wolf"] | None = None


class Device(Body):
    token: Annotated[str, Field(pattern=r"^[0-9a-fA-F]{32,400}$")]
    environment: Literal["sandbox", "production"]
    permission: Annotated[str, Field(max_length=40)]


class DesktopStart(Body):
    provider: Literal["apple", "google"]
    nonce: Short


class DesktopPoll(Body):
    deviceCode: Short


def key(value: str) -> uuid.UUID:
    try:
        return uuid.UUID(value)
    except ValueError as error:
        raise ApiError("not_found") from error


def owned(conn, table: str, user: dict, item_id: str) -> dict:
    """Rows of other accounts look exactly like missing rows."""
    row = conn.execute(
        f"SELECT * FROM {table} WHERE id = %s AND user_id = %s", (key(item_id), user["user_id"])
    ).fetchone()
    if not row:
        raise ApiError("not_found")
    return row


def locked(conn, user: dict) -> datetime:
    at = engine.lock_user(conn, user["user_id"])
    if at is None:
        raise ApiError("invalid_session")
    return at


def revised(row: dict, revision: int) -> None:
    if row["revision"] != revision:
        raise ApiError("conflict")


def once(conn, user: dict, operation: str, request_key: str, body: Body, at, create) -> dict:
    """Repeating a creation with the same key returns the first answer."""
    if not 1 <= len(request_key) <= 200:
        raise ApiError("validation", ["header.Idempotency-Key"])
    digest = hashlib.sha256(json.dumps(body.model_dump(), sort_keys=True).encode()).digest()
    row = conn.execute(
        "SELECT body_hash, response FROM idempotency"
        " WHERE user_id = %s AND operation = %s AND key = %s",
        (user["user_id"], operation, request_key),
    ).fetchone()
    if row:
        if row["body_hash"] != digest:
            raise ApiError("idempotency_conflict")
        return row["response"]
    response = create()
    conn.execute(
        "INSERT INTO idempotency VALUES (%s, %s, %s, %s, %s, %s)",
        (user["user_id"], operation, request_key, digest, Jsonb(response), at),
    )
    return response


def listing(conn, sql: str, args: dict, cursor, limit: int, scope: str, columns, view) -> dict:
    """Keyset page. columns are (sql expression, row key) in ascending order."""
    last = feed.decode(cursor, scope, len(columns))
    if last:
        try:
            for i, (_, name) in enumerate(columns):
                args[f"k{i}"] = (
                    feed.moment(last[i])
                    if name.endswith("_at")
                    else uuid.UUID(last[i])
                    if name == "id" and scope not in ("products", "vendors", "matches")
                    else int(last[i])
                    if name in ("other", "rare")
                    else last[i]
                )
        except (ValueError, AttributeError, TypeError) as error:
            raise ApiError("validation", ["cursor"]) from error
        left = ", ".join(c for c, _ in columns)
        sql += f" AND ({left}) > ({', '.join(f'%(k{i})s' for i in range(len(columns)))})"
    sql += f" ORDER BY {', '.join(c for c, _ in columns)} LIMIT %(n)s"
    at = db.now(conn)
    rows = conn.execute(sql, args | {"n": limit + 1}).fetchall()

    def position(row: dict) -> list:
        return [
            row[n].isoformat() if isinstance(row[n], datetime) else str(row[n]) for _, n in columns
        ]

    return feed.page(rows, limit, position, scope, view, at)


# Identity


@app.post("/v1/auth/challenge", dependencies=[throttle("challenge", 60, 300)])
def auth_challenge():
    with db.tx() as conn:
        return {"nonce": auth.challenge(conn)}


@app.post("/v1/auth/apple", dependencies=[throttle("login", 30, 300)])
def auth_apple(body: Login, lang: Lang):
    return auth.login("apple", body.idToken, body.nonce, lang)


@app.post("/v1/auth/google", dependencies=[throttle("login", 30, 300)])
def auth_google(body: Login, lang: Lang):
    return auth.login("google", body.idToken, body.nonce, lang)


@app.post("/v1/auth/refresh", dependencies=[throttle("refresh", 120, 300)])
def auth_refresh(body: Refresh):
    return auth.refresh(body.refreshToken)


@app.post("/v1/auth/logout", status_code=204)
def auth_logout(user: User):
    with db.tx() as conn:
        auth.revoke(conn, user["session_id"], db.now(conn))


@app.post("/v1/auth/reauth", dependencies=[throttle("login", 30, 300)])
def auth_reauth(body: Reauth, user: User):
    return {"reauthToken": auth.reauth(user, body.idToken, body.nonce, body.authorizationCode)}


@app.post("/v1/auth/desktop/start", dependencies=[throttle("desktop", 30, 300)])
def desktop_start(body: DesktopStart):
    return desktop.start(body.provider, body.nonce)


@app.post("/v1/auth/desktop/poll", dependencies=[throttle("poll", 600, 300)])
def desktop_poll(body: DesktopPoll):
    token = desktop.poll(body.deviceCode)
    return {"idToken": token} if token else Response(status_code=204)


def html(content: str, status: int = 200) -> HTMLResponse:
    return HTMLResponse(
        content,
        status,
        {
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline';"
            " form-action 'self' https://accounts.google.com https://appleid.apple.com;"
            " frame-ancestors 'none'; base-uri 'none'",
            "Referrer-Policy": "no-referrer",
        },
    )


@app.get("/v1/auth/desktop/verify", dependencies=[throttle("verify", 60, 300)])
def desktop_verify(request: Request, user_code: Annotated[str, Query(max_length=20)], lang: Lang):
    cookie = request.cookies.get(desktop.COOKIE) or secrets.token_urlsafe(32)
    response = html(desktop.show(user_code, cookie, lang == "en"))
    response.set_cookie(
        desktop.COOKIE,
        cookie,
        max_age=600,
        path=desktop.PATH,
        secure=settings().origin.startswith("https://"),
        httponly=True,
        samesite="lax",
    )
    return response


@app.post("/v1/auth/desktop/verify", dependencies=[throttle("verify", 60, 300)])
def desktop_confirm(
    request: Request,
    lang: Lang,
    user_code: Annotated[str, Form(max_length=20)],
    csrf: Annotated[str, Form(max_length=100)],
    action: Annotated[Literal["approve", "deny"], Form()],
    subject: Annotated[str, Form(max_length=20)] = "",
):
    cookie = request.cookies.get(desktop.COOKIE, "")
    target = desktop.confirm(user_code, csrf, cookie, action, subject)
    if target:
        return RedirectResponse(target, 303)
    return finished(action == "approve", lang)


@app.get("/v1/auth/desktop/callback", dependencies=[throttle("verify", 60, 300)])
def desktop_callback(
    request: Request,
    lang: Lang,
    state: Annotated[str, Query(max_length=200)],
    code: Annotated[str, Query(max_length=4000)] = "",
):
    return finished(desktop.callback(state, code, request.cookies.get(desktop.COOKIE, "")), lang)


def finished(ok: bool, lang: str) -> HTMLResponse:
    text = {
        (True, "tr"): "Giriş onaylandı. VulneMobil uygulamasına dönebilirsin.",
        (True, "en"): "Sign-in approved. You can return to VulneMobil.",
        (False, "tr"): "Giriş iptal edildi.",
        (False, "en"): "Sign-in cancelled.",
    }[ok, lang]
    return html(desktop.page(f"<p>{text}</p>", lang == "en"))


# Account


def me(row: dict) -> dict:
    return {
        "id": str(row["id"]),
        "provider": row["provider"],
        "language": row["language"],
        "revision": row["revision"],
    }


@app.get("/v1/me")
def get_me(user: User):
    with db.tx() as conn:
        return me(conn.execute("SELECT * FROM users WHERE id = %s", (user["user_id"],)).fetchone())


@app.patch("/v1/me")
def patch_me(body: Profile, user: User):
    with db.tx() as conn:
        locked(conn, user)
        row = conn.execute("SELECT * FROM users WHERE id = %s", (user["user_id"],)).fetchone()
        revised(row, body.revision)
        return me(
            conn.execute(
                "UPDATE users SET language = %s, revision = revision + 1 WHERE id = %s RETURNING *",
                (body.language, user["user_id"]),
            ).fetchone()
        )


@app.delete("/v1/me", status_code=204)
def delete_me(body: Delete, user: User):
    auth.delete_account(user, body.reauthToken)


# Catalog


Cpe = Annotated[str | None, Query(max_length=256)]


def find_products(q: str, cpe: str | None, cursor: str | None, limit: int) -> dict:
    with db.tx() as conn:
        if cpe:
            found = lookup.by_cpe(conn, cpe)[:limit]
            return {
                "items": [lookup.product(r) for r in found],
                "nextCursor": None,
                "asOf": db.now(conn),
            }
        if name := fold(q):
            # Among some 100,000 names the exact one comes first, with or without the vendor
            # in front of it, then those with most CVEs. One or two letters match too many
            # names to count for all of them.
            exact = "(search = vendor_search || ' ' || %(name)s OR search = %(name)s)"
            count = lookup.COUNT
            if len(name) < 3:
                count = f"CASE WHEN {exact} THEN {count} ELSE 0 END"
            return listing(
                conn,
                f"SELECT * FROM (SELECT p.*, (NOT {exact})::int AS other, -({count}) AS rare"
                f" FROM ({lookup.CATALOG}) AS p WHERE search LIKE %(q)s) AS found WHERE true",
                {"q": feed.like(q), "name": name},
                cursor,
                limit,
                "matches",
                [("other", "other"), ("rare", "rare"), ("id", "id")],
                lambda r: lookup.product(
                    {k: v for k, v in r.items() if k != "rare"}
                    if len(name) < 3 and r["other"]
                    else r
                ),
            )
        return listing(
            conn,
            f"SELECT * FROM ({lookup.CATALOG}) AS found WHERE search LIKE %(q)s",
            {"q": feed.like(q)},
            cursor,
            limit,
            "products",
            [("id", "id")],
            lookup.product,
        )


def one_product(conn, id: str) -> dict:
    row = conn.execute(lookup.CATALOG + " WHERE p.id = %s", (id,)).fetchone()
    if not row:
        raise ApiError("not_found")
    return row


@app.get("/v1/products")
def products(user: User, q: Search = "", cpe: Cpe = None, cursor: Cursor = None, limit: Limit = 30):
    return find_products(q, cpe, cursor, limit)


@app.get("/v1/public/products", dependencies=[throttle("products", 120, 300)])
def public_products(q: Search = "", cpe: Cpe = None, cursor: Cursor = None, limit: Limit = 30):
    """Never looks at the Authorization header, so a search is not tied to an account."""
    return find_products(q, cpe, cursor, limit)


@app.get("/v1/public/products/{id}/vulnerabilities", dependencies=[throttle("versions", 60, 300)])
def public_vulnerabilities(
    id: str,
    lang: Lang,
    version: Annotated[str | None, Query(max_length=100)] = None,
    distro: Annotated[str | None, Query(max_length=100)] = None,
    cursor: Cursor = None,
    limit: Limit = 30,
):
    """Never looks at the Authorization header and stores nothing about the question."""
    with db.tx() as conn:
        row = one_product(conn, id)
        return lookup.vulnerabilities(conn, row, version, distro, cursor, limit, lang, db.now(conn))


@app.get("/v1/products/{id}")
def get_product(id: str, user: User):
    with db.tx() as conn:
        return lookup.product(one_product(conn, id))


@app.get("/v1/products/{id}/versions")
def product_versions(id: str, user: User):
    with db.tx() as conn:
        return releases.offered(conn, one_product(conn, id))


@app.get("/v1/vendors")
def vendors(user: User, q: Search = "", cursor: Cursor = None, limit: Limit = 30):
    with db.tx() as conn:
        return listing(
            conn,
            "SELECT * FROM vendors WHERE search LIKE %(q)s",
            {"q": feed.like(q)},
            cursor,
            limit,
            "vendors",
            [("id", "id")],
            lambda r: {"id": r["id"], "name": r["name"]},
        )


# Inventory


UNIT = "inventory.*, (SELECT name FROM products WHERE id = product_id) AS product_name"


def unit(row: dict) -> dict:
    return {
        "id": str(row["id"]),
        "revision": row["revision"],
        "productId": row["product_id"],
        "productName": row["product_name"],
        "version": row["version"],
        "platform": row["platform"],
        "internet": row["internet"],
        "critical": row["critical"],
        "muted": row["muted"],
        "environments": row["environments"],
    }


def clean(text: str | None) -> str | None:
    return (text or "").strip() or None


def known_product(conn, product_id: str) -> None:
    if not conn.execute("SELECT FROM products WHERE id = %s", (product_id,)).rowcount:
        raise ApiError("validation", ["body.productId"])


@app.get("/v1/inventory")
def inventory(user: User, cursor: Cursor = None, limit: Limit = 30):
    with db.tx() as conn:
        return listing(
            conn,
            f"SELECT {UNIT} FROM inventory WHERE user_id = %(user)s",
            {"user": user["user_id"]},
            cursor,
            limit,
            "inventory",
            [("created_at", "created_at"), ("id", "id")],
            unit,
        )


@app.post("/v1/inventory")
def add_inventory(body: Installation, user: User, idempotency_key: Annotated[str, Header()]):
    with db.tx() as conn:
        at = locked(conn, user)

        def create() -> dict:
            known_product(conn, body.productId)
            row = conn.execute(
                "INSERT INTO inventory (id, user_id, product_id, version, platform, internet,"
                " critical, muted, environments, created_at)"
                " VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
                f" RETURNING {UNIT}",
                (
                    uuid.uuid4(),
                    user["user_id"],
                    body.productId,
                    clean(body.version),
                    clean(body.platform),
                    body.internet,
                    body.critical,
                    body.muted,
                    body.environments,
                    at,
                ),
            ).fetchone()
            engine.unit_changed(conn, row, at, created=True)
            return unit(row)

        return once(conn, user, "inventory", idempotency_key, body, at, create)


@app.patch("/v1/inventory/{id}")
def edit_inventory(id: str, body: Edit, user: User):
    with db.tx() as conn:
        at = locked(conn, user)
        old = owned(conn, "inventory", user, id)
        revised(old, body.revision)
        known_product(conn, body.productId)
        row = conn.execute(
            "UPDATE inventory SET product_id = %s, version = %s, platform = %s, internet = %s,"
            " critical = %s, muted = %s, revision = revision + 1 WHERE id = %s"
            f" RETURNING {UNIT}",
            (
                body.productId,
                clean(body.version),
                clean(body.platform),
                body.internet,
                body.critical,
                body.muted,
                old["id"],
            ),
        ).fetchone()
        if row["product_id"] != old["product_id"]:
            drop_findings(conn, user, old, at)
            conn.execute("DELETE FROM plans WHERE inventory_id = %s", (old["id"],))
        moved = any(row[k] != old[k] for k in ("product_id", "version", "platform"))
        engine.unit_changed(conn, row, at, created=False, moved=moved)
        if moved:
            plans.follow(conn, row["id"], at, upgraded=False)
        # Apps from before 1.6.0 do not send the field. That must not erase it.
        if body.environments and body.environments != old["environments"]:
            plans.share(conn, row["id"], body.environments)
        elif "environments" in body.model_fields_set and body.environments is None:
            conn.execute("UPDATE inventory SET environments = NULL WHERE id = %s", (row["id"],))
        row = conn.execute(f"SELECT {UNIT} FROM inventory WHERE id = %s", (row["id"],)).fetchone()
        return unit(row)


def drop_findings(conn, user: dict, row: dict, at: datetime) -> None:
    gone = [
        r["cve_id"]
        for r in conn.execute(
            "DELETE FROM findings WHERE inventory_id = %s RETURNING cve_id", (row["id"],)
        )
    ]
    engine.alerted(conn, user["user_id"], gone, at, set())


@app.delete("/v1/inventory/{id}", status_code=204)
def remove_inventory(id: str, user: User):
    with db.tx() as conn:
        at = locked(conn, user)
        row = owned(conn, "inventory", user, id)
        drop_findings(conn, user, row, at)
        conn.execute("DELETE FROM inventory WHERE id = %s", (row["id"],))


# Follows and bookmarks


def interest(row: dict) -> dict:
    return {"id": str(row["id"]), "kind": row["kind"], "targetId": row["target_id"]}


@app.get("/v1/subscriptions")
def subscriptions(user: User, cursor: Cursor = None, limit: Limit = 30):
    with db.tx() as conn:
        return listing(
            conn,
            "SELECT * FROM subscriptions WHERE user_id = %(user)s",
            {"user": user["user_id"]},
            cursor,
            limit,
            "subscriptions",
            [("created_at", "created_at"), ("id", "id")],
            interest,
        )


@app.post("/v1/subscriptions")
def subscribe(body: Subscription, user: User, idempotency_key: Annotated[str, Header()]):
    table = {
        "product": "products WHERE id",
        "vendor": "vendors WHERE id",
        "solution": "cves WHERE cve_id",
    }[body.kind]
    with db.tx() as conn:
        at = locked(conn, user)

        def create() -> dict:
            if not conn.execute(f"SELECT FROM {table} = %s", (body.targetId,)).rowcount:
                raise ApiError("validation", ["body.targetId"])
            return interest(
                conn.execute(
                    "INSERT INTO subscriptions VALUES (%s, %s, %s, %s, %s)"
                    " ON CONFLICT (user_id, kind, target_id) DO UPDATE SET kind = excluded.kind"
                    " RETURNING *",
                    (uuid.uuid4(), user["user_id"], body.kind, body.targetId, at),
                ).fetchone()
            )

        return once(conn, user, "subscriptions", idempotency_key, body, at, create)


@app.delete("/v1/subscriptions/{id}", status_code=204)
def unsubscribe(id: str, user: User):
    with db.tx() as conn:
        at = locked(conn, user)
        row = owned(conn, "subscriptions", user, id)
        conn.execute("DELETE FROM subscriptions WHERE id = %s", (row["id"],))
        if row["kind"] == "solution":
            engine.alerted(conn, user["user_id"], [row["target_id"]], at, set())


def known_cve(conn, cve_id: str) -> dict:
    row = conn.execute("SELECT * FROM cves WHERE cve_id = %s", (cve_id,)).fetchone()
    if not row:
        raise ApiError("not_found")
    return row


@app.get("/v1/bookmarks")
def bookmarks(user: User, cursor: Cursor = None, limit: Limit = 30):
    with db.tx() as conn:
        return listing(
            conn,
            "SELECT * FROM bookmarks WHERE user_id = %(user)s",
            {"user": user["user_id"]},
            cursor,
            limit,
            "bookmarks",
            [("created_at", "created_at"), ("cve_id", "cve_id")],
            lambda r: {"cveId": r["cve_id"]},
        )


@app.put("/v1/bookmarks/{cveId}")
def add_bookmark(cveId: str, user: User):
    with db.tx() as conn:
        at = locked(conn, user)
        known_cve(conn, cveId)
        conn.execute(
            "INSERT INTO bookmarks VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
            (user["user_id"], cveId, at),
        )
        return {"cveId": cveId}


@app.delete("/v1/bookmarks/{cveId}", status_code=204)
def remove_bookmark(cveId: str, user: User):
    with db.tx() as conn:
        done = conn.execute(
            "DELETE FROM bookmarks WHERE user_id = %s AND cve_id = %s", (user["user_id"], cveId)
        )
        if not done.rowcount:
            raise ApiError("not_found")


# CVE records


@app.get("/v1/public/cves")
def public_cves(
    response: Response, lang: Lang, q: Search = "", cursor: Cursor = None, limit: Limit = 30
):
    """Never looks at the Authorization header or at account tables."""
    response.headers["Cache-Control"] = "public, max-age=60"
    response.headers["Vary"] = "Accept-Language"
    with db.tx() as conn:
        return feed.public_feed(conn, q, cursor, limit, lang, db.now(conn))


@app.get("/v1/cves")
def cves(
    user: User,
    lang: Lang,
    scope: Literal["all", "personal", "following"] = "all",
    q: Search = "",
    vendorId: Annotated[str | None, Query(max_length=200)] = None,
    productId: Annotated[str | None, Query(max_length=200)] = None,
    severity: Literal["critical", "high", "medium", "low", "none", "unscored"] | None = None,
    priority: Literal["urgent", "high", "check", "review", "info"] | None = None,
    kev: bool | None = None,
    exploited: bool | None = None,
    fixStatus: Literal[tuple(sorted(feed.FIXES))] | None = None,
    bookmarked: bool | None = None,
    since: AwareDatetime | None = None,
    sort: Literal["personal", "published", "modified", "cve", "score"] = "published",
    cursor: Cursor = None,
    limit: Limit = 30,
):
    filters = {
        "scope": scope,
        "q": q,
        "vendorId": vendorId,
        "productId": productId,
        "severity": severity,
        "priority": priority,
        "kev": kev,
        "exploited": exploited,
        "fixStatus": fixStatus,
        "bookmarked": bookmarked,
        "since": since,
        "sort": sort,
        "cursor": cursor,
        "limit": limit,
    }
    with db.tx() as conn:
        return feed.personal_feed(conn, user["user_id"], filters, lang, db.now(conn))


@app.get("/v1/cves/{cveId}")
def cve(cveId: str, user: User, lang: Lang):
    with db.tx() as conn:
        row = known_cve(conn, cveId)
        return feed.render(conn, [row], lang, db.now(conn), user["user_id"])[0]


@app.get("/v1/cves/{cveId}/history")
def cve_history(cveId: str, user: User, cursor: Cursor = None, limit: Limit = 30):
    with db.tx() as conn:
        known_cve(conn, cveId)
        last = feed.decode(cursor, "history", 1)
        if last and not isinstance(last[0], int):
            raise ApiError("validation", ["cursor"])
        rows = conn.execute(
            "SELECT * FROM cve_history WHERE cve_id = %s AND id < %s ORDER BY id DESC LIMIT %s",
            (cveId, last[0] if last else 2**62, limit + 1),
        ).fetchall()
        return feed.page(
            rows,
            limit,
            lambda r: [r["id"]],
            "history",
            lambda r: {"event": r["event"], "at": r["at"]},
            db.now(conn),
        )


@app.get("/v1/sources/status")
def sources_status(user: User, cursor: Cursor = None, limit: Limit = 30):
    with db.tx() as conn:
        at = db.now(conn)
        feed.decode(cursor, "sources", 0)
        never = datetime.fromisoformat("1970-01-01T00:00:00+00:00")
        items = [
            {
                "id": s["id"],
                "title": s["title"],
                "url": s["url"],
                # The contract requires a date. The epoch means that no sync succeeded yet.
                "checkedAt": s["checked_at"] or never,
                "available": s["available"],
            }
            for s in feed.source_state(conn, at).values()
        ]
        return {"items": items, "nextCursor": None, "asOf": at}


# Findings


def finding(row: dict) -> dict:
    return {
        "id": str(row["id"]),
        "cveId": row["cve_id"],
        "inventoryId": str(row["inventory_id"]),
        "status": row["status"],
        "reason": row["reason"],
        "until": row["until"],
        "revision": row["revision"],
    }


@app.get("/v1/findings")
def findings(
    user: User,
    cveId: Annotated[str | None, Query(max_length=40)] = None,
    cursor: Cursor = None,
    limit: Limit = 30,
):
    with db.tx() as conn:
        return listing(
            conn,
            "SELECT f.*, i.created_at FROM findings f JOIN inventory i ON i.id = f.inventory_id"
            " WHERE f.user_id = %(user)s AND (f.priority > 0 OR f.status <> 'open')"
            " AND (%(cve)s::text IS NULL OR f.cve_id = %(cve)s)",
            {"user": user["user_id"], "cve": cveId},
            cursor,
            limit,
            "findings",
            [("f.cve_id", "cve_id"), ("f.id", "id")],
            finding,
        )


@app.patch("/v1/findings/{id}")
def edit_finding(id: str, body: FindingEdit, user: User):
    with db.tx() as conn:
        at = locked(conn, user)
        row = owned(conn, "findings", user, id)
        revised(row, body.revision)
        if (body.status == "deferred") != (body.until is not None):
            raise ApiError("validation", ["body.until"])
        if body.until and body.until <= at:
            raise ApiError("validation", ["body.until"])
        row = conn.execute(
            "UPDATE findings SET status = %s, reason = %s, until = %s, reminded = false,"
            " revision = revision + 1 WHERE id = %s RETURNING *",
            (body.status, body.reason, body.until, row["id"]),
        ).fetchone()
        engine.alerted(conn, user["user_id"], [row["cve_id"]], at, set())
        if row["status"] == "resolved":
            open_plan = conn.execute(
                "SELECT id FROM plans WHERE inventory_id = %s AND cve_id = %s"
                " AND completed_at IS NULL",
                (row["inventory_id"], row["cve_id"]),
            ).fetchone()
            if open_plan:
                plans.close(conn, open_plan["id"], None, at)
        return finding(row)


# Fix plans


@app.get("/v1/plans")
def list_plans(user: User, lang: Lang, cursor: Cursor = None, limit: Limit = 30):
    with db.tx() as conn:
        at = db.now(conn)
        return listing(
            conn,
            plans.SQL,
            {"user": user["user_id"]},
            cursor,
            limit,
            "plans",
            [("p.created_at", "created_at"), ("p.id", "id")],
            lambda row: plans.view(conn, row, lang, at),
        )


@app.post("/v1/plans")
def start_plan(body: PlanStart, user: User, lang: Lang, idempotency_key: Annotated[str, Header()]):
    with db.tx() as conn:
        at = locked(conn, user)

        def create() -> dict:
            unit = owned(conn, "inventory", user, body.inventoryId) if body.inventoryId else None
            if unit and unit["product_id"] != body.productId:
                raise ApiError("validation", ["body.productId"])
            new = {
                "product_id": body.productId,
                "version": clean(body.version),
                "environments": body.environments,
            }
            plan = plans.start(conn, user["user_id"], unit, new, body.cveId, body.accept, at)
            view = plans.view(conn, plans.load(conn, user["user_id"], plan), lang, at)
            return view | {"createdAt": view["createdAt"].isoformat()}

        return once(conn, user, "plans", idempotency_key, body, at, create)


@app.patch("/v1/plans/{id}")
def edit_plan(id: str, body: PlanEdit, user: User, lang: Lang):
    with db.tx() as conn:
        at = locked(conn, user)
        plan = owned(conn, "plans", user, id)
        revised(plan, body.revision)
        if plan["completed_at"]:
            raise ApiError("conflict")
        if body.fixed > body.environments:
            raise ApiError("validation", ["body.fixed"])
        if body.complete and body.fixed != body.environments:
            raise ApiError("validation", ["body.complete"])
        plans.progress(conn, plan, body.environments, body.fixed)
        if body.complete:
            plans.complete(conn, plan, clean(body.newVersion), body.accept, at)
        return plans.view(conn, plans.load(conn, user["user_id"], plan["id"]), lang, at)


@app.delete("/v1/plans/{id}", status_code=204)
def remove_plan(id: str, user: User):
    """Leaves the list only. The installation and its findings stay."""
    with db.tx() as conn:
        locked(conn, user)
        plan = owned(conn, "plans", user, id)
        conn.execute("DELETE FROM plans WHERE id = %s", (plan["id"],))


# Alerts


@app.get("/v1/alerts")
def alerts(user: User, lang: Lang, cursor: Cursor = None, limit: Limit = 30):
    with db.tx() as conn:
        at = db.now(conn)
        last = feed.decode(cursor, "alerts", 2)
        extra, args = "", {"user": user["user_id"], "n": limit + 1}
        if last:
            args |= {"at": feed.moment(last[0]), "id": key(str(last[1]))}
            extra = " AND (coalesce(a.notify_at, a.created_at), %(id)s) < (%(at)s, a.id)"
        rows = conn.execute(
            feed.ALERT_SQL
            + " AND a.cancelled_at IS NULL"
            + extra
            # A repeated alert returns to the top.
            + " ORDER BY coalesce(a.notify_at, a.created_at) DESC, a.id LIMIT %(n)s",
            args,
        ).fetchall()
        return feed.page(
            rows,
            limit,
            lambda r: [(r["notify_at"] or r["created_at"]).isoformat(), str(r["id"])],
            "alerts",
            lambda r: feed.alert(r, lang),
            at,
        )


def one_alert(conn, user: dict, id: str) -> dict:
    row = conn.execute(
        feed.ALERT_SQL + " AND a.id = %(id)s", {"user": user["user_id"], "id": key(id)}
    ).fetchone()
    if not row:
        raise ApiError("not_found")
    return row


@app.get("/v1/alerts/{id}")
def get_alert(id: str, user: User, lang: Lang):
    """A cancelled alert stays readable, because its push may already be on a lock screen."""
    with db.tx() as conn:
        return feed.alert(one_alert(conn, user, id), lang)


@app.patch("/v1/alerts/{id}")
def edit_alert(id: str, body: AlertEdit, user: User, lang: Lang):
    with db.tx() as conn:
        at = locked(conn, user)
        row = one_alert(conn, user, id)
        revised(row, body.revision)
        if body.snoozeUntil and body.snoozeUntil <= at:
            raise ApiError("validation", ["body.snoozeUntil"])
        conn.execute(
            "UPDATE alerts SET read = %s, snooze_until = %s, revision = revision + 1 WHERE id = %s",
            (body.read, body.snoozeUntil, row["id"]),
        )
        if body.read or body.snoozeUntil:
            engine.drop_pending(conn, row["id"], "read" if body.read else "snoozed")
        return feed.alert(one_alert(conn, user, id), lang)


@app.get("/v1/desktop/notifications")
def desktop_notifications(user: User, since: AwareDatetime):
    with db.tx() as conn:
        # Holding the account lock means no older alert can still be uncommitted at `at`.
        at = locked(conn, user)
        sound = conn.execute(
            "SELECT sound FROM preferences WHERE user_id = %s", (user["user_id"],)
        ).fetchone()["sound"]
        # When the computer's clock runs ahead, hand out ours so that nothing is skipped.
        ids = [] if since > at else feed.deliverable(conn, user["user_id"], since, at)
        return {"asOf": at, "alertIds": ids, "sound": sound}


# Preferences and devices


def prefs(row: dict) -> dict:
    return {
        "mode": row["mode"],
        "timezone": row["timezone"],
        "quietStart": row["quiet_start"],
        "quietEnd": row["quiet_end"],
        "bypass": row["bypass"],
        "revision": row["revision"],
        "solutions": row["solutions"],
        "generalMinCvss": None if row["general_min"] is None else float(row["general_min"]),
        "verifyCritical": row["verify_critical"],
        "activeExploitation": row["exploitation"],
        "sound": row["sound"],
    }


@app.get("/v1/preferences")
def get_preferences(user: User):
    with db.tx() as conn:
        return prefs(
            conn.execute(
                "SELECT * FROM preferences WHERE user_id = %s", (user["user_id"],)
            ).fetchone()
        )


@app.patch("/v1/preferences")
def edit_preferences(body: Preferences, user: User):
    if (body.quietStart is None) != (body.quietEnd is None):
        raise ApiError("validation", ["body.quietStart", "body.quietEnd"])
    with db.tx() as conn:
        at = locked(conn, user)
        old = conn.execute(
            "SELECT * FROM preferences WHERE user_id = %s", (user["user_id"],)
        ).fetchone()
        revised(old, body.revision)
        # Opting in, or lowering the threshold, starts from now. History is never sent.
        lower = body.generalMinCvss is not None and (
            old["general_min"] is None or body.generalMinCvss < float(old["general_min"])
        )
        row = conn.execute(
            "UPDATE preferences SET mode = %s, timezone = %s, quiet_start = %s, quiet_end = %s,"
            " bypass = %s, solutions = %s, general_min = %s, general_since = %s,"
            " verify_critical = %s, exploitation = %s, exploitation_since = %s,"
            " sound = %s, revision = revision + 1 WHERE user_id = %s RETURNING *",
            (
                body.mode,
                body.timezone,
                body.quietStart,
                body.quietEnd,
                body.bypass,
                old["solutions"] if body.solutions is None else body.solutions,
                body.generalMinCvss,
                at if lower else old["general_since"],
                body.verifyCritical,
                body.activeExploitation,
                at
                if body.activeExploitation and not old["exploitation"]
                else old["exploitation_since"],
                body.sound or old["sound"],
                user["user_id"],
            ),
        ).fetchone()
        stale = conn.execute(
            "SELECT cve_id FROM alerts WHERE user_id = %s AND NOT read AND cancelled_at IS NULL"
            " AND key IN ('general', 'exploited')",
            (user["user_id"],),
        ).fetchall()
        for r in stale:
            engine.sync(conn, user["user_id"], r["cve_id"], set(), at)
        return prefs(row)


@app.put("/v1/devices/{id}", status_code=204)
def put_device(id: str, body: Device, user: User):
    if not re.fullmatch(r"[A-Za-z0-9-]{8,64}", id):
        raise ApiError("validation", ["path.id"])
    with db.tx() as conn:
        at = locked(conn, user)
        # A phone belongs to the account that registered it last.
        conn.execute(
            "DELETE FROM devices WHERE token = %s AND environment = %s"
            " AND NOT (user_id = %s AND client_id = %s)",
            (body.token.lower(), body.environment, user["user_id"], id),
        )
        conn.execute(
            "INSERT INTO devices VALUES (%s, %s, %s, %s, %s, %s, %s, %s)"
            " ON CONFLICT (user_id, client_id) DO UPDATE SET session_id = excluded.session_id,"
            " token = excluded.token, environment = excluded.environment,"
            " permission = excluded.permission, updated_at = excluded.updated_at",
            (
                uuid.uuid4(),
                user["user_id"],
                user["session_id"],
                id,
                body.token.lower(),
                body.environment,
                body.permission,
                at,
            ),
        )


@app.delete("/v1/devices/{id}", status_code=204)
def remove_device(id: str, user: User):
    """Repeating the request is fine. Clients unlink again on sign-out."""
    with db.tx() as conn:
        conn.execute(
            "DELETE FROM devices WHERE user_id = %s AND client_id = %s", (user["user_id"], id)
        )


# Operations. Not part of the client contract.


@app.get("/legal/{part}")
def legal(part: Literal["privacy", "terms", "support"], lang: Lang):
    """The texts of the app as a page. The App Store requires public addresses for them and for support."""
    words = json.loads((Path(__file__).parent / "legal.json").read_text())
    text, own = words[lang], escape(f"{words['operator']} · {words['contact']}")
    note = f"{text['by']}: {own}" if words["operator"] else text["draft"]
    body = "".join(f"<h3>{escape(h)}</h3><p>{escape(p)}</p>" for h, p in text[part]["parts"])
    head = f"<h2>{text[part]['title']}</h2><p>{note}<br>{text['date']}: {words['updated']}</p>"
    return html(desktop.page(head + body, lang == "en"))


@app.get("/healthz")
def health():
    with db.tx() as conn:
        conn.execute("SELECT version FROM schema_migrations LIMIT 1")
    return {"ok": True}


def paired(code: str) -> None:
    s = settings()
    if not s.fake_identity:
        raise ApiError("not_found")

    def plain(text: str) -> bytes:
        return re.sub(r"[^a-z]", "", fold(text)).encode()

    if s.pairing_code and not hmac.compare_digest(plain(code), plain(s.pairing_code)):
        raise ApiError("forbidden")


class Trial(Body):
    account: Literal["a", "b"]
    code: Annotated[str, Field(max_length=40)]
    nonce: Short


@app.post("/trial/identity", dependencies=[throttle("trial", 20, 300)])
def trial_identity(body: Trial):
    """Test accounts for the local trial build. Absent unless VM_FAKE_IDENTITY=1 in test."""
    paired(body.code)
    from . import fake

    return {"idToken": fake.issue("apple", f"demo-{body.account}", body.nonce)}


class TrialStatus(Body):
    code: Annotated[str, Field(max_length=40)]


@app.post("/trial/status")
def trial_status(body: TrialStatus):
    """How far the older CVEs are loaded. Shown in the menu of the Mac trial app."""
    paired(body.code)
    state = history.progress()
    done = state.get("phase") in ("scores", "done")
    share = state["index"] / max(state["total"], 1) if state.get("total") else 0
    return {"started": bool(state), "percent": 100 if done else int(share * 100)}


class TrialStep(Body):
    step: Literal["publish", "patch", "kev", "withdraw", "conflict", "outage", "recover", "reset"]
    code: Annotated[str, Field(max_length=40)]


@app.post("/trial/step", status_code=204)
def trial_step(body: TrialStep, request: Request):
    """Synthetic events from the menu of the Mac trial app, on this computer only."""
    paired(body.code)
    if not request.client or not loopback(request.client.host):
        raise ApiError("forbidden")
    try:
        demo.step(body.step)
    except ValueError as error:
        raise ApiError("validation", ["body.step"]) from error
    jobs.process()
