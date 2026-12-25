"""Tests run against a real PostgreSQL. VM_TEST_DATABASE_URL must name a disposable database."""

import json
import os
import uuid
from datetime import timedelta
from pathlib import Path

import psycopg
import pytest
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator, FormatChecker

from vm import config, db, demo, engine, fake
from vm.app import app

ROOT = Path(__file__).parents[2]
SPEC = json.loads((ROOT / "contracts/openapi.yaml").read_text())
URL = os.environ.get("VM_TEST_DATABASE_URL", "postgresql://postgres@127.0.0.1:5544/vm_test")
ORIGIN = "http://127.0.0.1:8787"


def make(**kwargs) -> config.Settings:
    base = {"env": "test", "database_url": URL, "origin": ORIGIN, "fake_identity": True}
    return config.Settings(**(base | kwargs)).check()


@pytest.fixture(scope="session", autouse=True)
def database():
    head, _, name = URL.rpartition("/")
    assert name.endswith("_test"), "Refusing to reset a database that is not named *_test"
    with psycopg.connect(head + "/postgres", autocommit=True) as conn:
        conn.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        conn.execute(f'CREATE DATABASE "{name}"')
    config.override(make())
    db.migrate()
    yield
    db.close()


@pytest.fixture(autouse=True)
def clean(database):
    config.override(make())
    db.offset = timedelta(0)
    with db.tx() as conn:
        tables = conn.execute(
            "SELECT string_agg(quote_ident(tablename), ', ') t FROM pg_tables"
            " WHERE schemaname = 'public' AND tablename <> 'schema_migrations'"
        ).fetchone()["t"]
        conn.execute(f"TRUNCATE {tables} CASCADE")
    yield


class Client:
    """Calls the API like the apps do and checks every answer against the contract."""

    seen: set[tuple[str, str]] = set()

    def __init__(self, session: dict | None = None, language: str = "tr"):
        self.http = TestClient(app, base_url=ORIGIN, follow_redirects=False)
        self.session, self.language = session, language

    def raw(self, method: str, path: str, body=None, key: str | None = None):
        headers = {"Accept-Language": self.language}
        if self.session:
            headers["Authorization"] = "Bearer " + self.session["accessToken"]
        if key:
            headers["Idempotency-Key"] = key
        r = self.http.request(method, "/v1/" + path, json=body, headers=headers)
        self.check(method, r)
        return r

    def check(self, method: str, r) -> None:
        path = r.request.url.path
        for template, operations in SPEC["paths"].items():
            parts, given = template.split("/"), path.split("/")
            if len(parts) != len(given) or not all(
                a == b or a.startswith("{") for a, b in zip(parts, given, strict=True)
            ):
                continue
            if method.lower() not in operations:
                continue
            answers = operations[method.lower()]["responses"]
            code = str(r.status_code)
            answer = answers.get(code) or answers.get(code[0] + "XX")
            assert answer, f"{method} {template} returned undocumented {code}: {r.text}"
            media = answer.get("content", {}).get("application/json")
            if media:
                schema = {"components": SPEC["components"], **media["schema"]}
                Draft202012Validator(schema, format_checker=FormatChecker()).validate(r.json())
            Client.seen.add((method.lower(), template))
            return
        raise AssertionError(f"{method} {path} is not in the contract")

    def __call__(self, method: str, path: str, body=None, expect: int = 200, key=None):
        if method == "POST" and path in ("inventory", "subscriptions", "plans"):
            key = key or str(uuid.uuid4())
        r = self.raw(method, path, body, key)
        assert r.status_code == expect, r.text
        return r.json() if r.content else None

    # Shortcuts

    def add(self, version=None, product="demo", **fields) -> dict:
        base = {"platform": None, "internet": None, "critical": None, "muted": False}
        return self("POST", "inventory", {"productId": product, "version": version} | base | fields)

    def edit(self, unit: dict, expect=200, **fields) -> dict:
        body = {k: v for k, v in (unit | fields).items() if k != "id"}
        return self("PATCH", "inventory/" + unit["id"], body, expect)

    def prefer(self, **fields) -> dict:
        return self("PATCH", "preferences", self("GET", "preferences") | fields)

    def alerts(self) -> list[dict]:
        return self("GET", "alerts")["items"]

    def events(self) -> list[str]:
        return [a["event"] for a in self.alerts()]

    def follow(self, cve: str = demo.SECOND) -> dict:
        return self("POST", "subscriptions", {"kind": "solution", "targetId": cve})


def sign_in(subject: str, provider: str = "apple", language: str = "tr") -> Client:
    guest = Client(language=language)
    nonce = guest("POST", "auth/challenge")["nonce"]
    token = fake.issue(provider, subject, nonce)
    session = guest("POST", "auth/" + provider, {"idToken": token, "nonce": nonce})
    return Client(session, language)


@pytest.fixture
def guest() -> Client:
    return Client()


@pytest.fixture
def ann() -> Client:
    return sign_in("ann")


@pytest.fixture
def bob() -> Client:
    return sign_in("bob", "google")


def run(step: str) -> None:
    demo.step(step)
    engine.process_changes()


@pytest.fixture
def seeded() -> None:
    demo.step("seed")


def forward(**kwargs) -> None:
    db.offset += timedelta(**kwargs)
