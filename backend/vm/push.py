"""APNs delivery. The banner names the product and the CVE, the payload adds the alert id."""

import json
import logging
import time
import uuid
from datetime import datetime, timedelta

import httpx
import jwt

from . import db
from .config import secret, settings
from .engine import CVE_FIELDS, context
from .rules import LEVELS, delivery
from .text import push

log = logging.getLogger("vm.push")
HOSTS = {
    "sandbox": "https://api.sandbox.push.apple.com",
    "production": "https://api.push.apple.com",
}
LEASE = timedelta(minutes=2)
MAX_ATTEMPTS = 6
EXPIRE = timedelta(hours=24)
GONE = {"Unregistered", "BadDeviceToken", "DeviceTokenNotForTopic", "ExpiredToken"}


class Apns:
    def __init__(self, transport: httpx.BaseTransport | None = None):
        self.client = httpx.Client(http2=transport is None, timeout=15, transport=transport)
        self.key = secret(settings().apns_key_file)
        self._token = ("", 0.0)

    def token(self) -> str:
        """APNs wants the provider token renewed between 20 and 60 minutes."""
        if time.time() - self._token[1] > 40 * 60:
            s, issued = settings(), int(time.time())
            signed = jwt.encode(
                {"iss": s.apns_team_id, "iat": issued},
                self.key,
                algorithm="ES256",
                headers={"kid": s.apns_key_id},
            )
            self._token = (signed, issued)
        return self._token[0]

    def check(self) -> str:
        """Apple judges the key before the device, and no device has this address."""
        try:
            r = self.client.post(
                f"{HOSTS['production']}/3/device/{'0' * 64}",
                json={"aps": {}},
                headers={
                    "authorization": "bearer " + self.token(),
                    "apns-topic": settings().apns_topic,
                    "apns-push-type": "alert",
                },
            )
        except httpx.TransportError as error:
            return type(error).__name__
        reason = str(r.json().get("reason", ""))
        return "ok" if reason in GONE else f"{r.status_code} {reason}"

    def send(self, job: dict) -> tuple[str, str]:
        """Returns (sent | retry | gone | failed, detail)."""
        body = {
            "aps": {
                "alert": {
                    "title": "VulneMobil",
                    "body": push(
                        job["language"], job["cve_id"], job["product"], job.get("count", 1)
                    ),
                },
                # A file in the app. A version without it plays the default sound.
                "sound": job["sound"] + ".wav",
            },
            # expo-notifications exposes userInfo.body as content.data for remote pushes.
            "body": {"alertId": str(job["alert_id"])},
            "alertId": str(job["alert_id"]),
        }
        try:
            r = self.client.post(
                f"{HOSTS[job['environment']]}/3/device/{job['token']}",
                content=json.dumps(body, ensure_ascii=False).encode(),
                headers={
                    "authorization": "bearer " + self.token(),
                    "apns-topic": settings().apns_topic,
                    "apns-push-type": "alert",
                    "apns-priority": "10",
                    "apns-expiration": str(int(time.time() + EXPIRE.total_seconds())),
                    # A repeated send after a crash replaces the first banner.
                    "apns-id": str(uuid.uuid5(job["id"], "apns")),
                    "apns-collapse-id": str(job["alert_id"]),
                },
            )
        except httpx.HTTPError as error:
            return "retry", type(error).__name__
        if r.status_code == 200:
            return "sent", ""
        try:
            reason = str(r.json().get("reason", ""))
        except ValueError:
            reason = ""
        if r.status_code == 410 or reason in GONE:
            return "gone", reason
        if r.status_code in (403, 429) or r.status_code >= 500:
            return "retry", f"{r.status_code} {reason}"
        return "failed", f"{r.status_code} {reason}"


def allowed(job: dict) -> bool:
    """Outside production only devices named in VM_PUSH_TEST_DEVICES are contacted."""
    s = settings()
    return s.env == "production" or job["client_id"] in s.push_test_devices


def dispatch(sender, limit: int = 200) -> dict[str, int]:
    """Send everything due. Preferences and findings are checked again right before sending."""
    counts: dict[str, int] = {}
    for _ in range(limit):
        job = _claim()
        if job is None:
            break
        outcome = job.pop("outcome", None)
        if outcome is None:
            status, detail = sender.send(job)
            outcome = _finish(job, status, detail)
        counts[outcome] = counts.get(outcome, 0) + 1
    return counts


def _claim() -> dict | None:
    with db.tx() as conn:
        at = db.now(conn)
        job = conn.execute(
            "SELECT d.*, v.token, v.environment, v.client_id, v.permission, u.language, a.user_id, p.sound,"
            " a.cve_id, (SELECT n.name FROM findings f JOIN inventory i ON i.id = f.inventory_id"
            " JOIN products n ON n.id = i.product_id WHERE f.user_id = a.user_id"
            " AND f.cve_id = a.cve_id AND f.priority > 0"
            " ORDER BY f.priority DESC, i.created_at LIMIT 1) AS product"
            " FROM deliveries d JOIN devices v ON v.id = d.device_id"
            " JOIN alerts a ON a.id = d.alert_id JOIN users u ON u.id = a.user_id"
            " JOIN preferences p ON p.user_id = a.user_id"
            " WHERE d.status IN ('pending', 'sending') AND d.due_at <= %s"
            " ORDER BY d.due_at, d.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED",
            (at,),
        ).fetchone()
        if not job:
            return None
        verdict, due = _recheck(conn, job, at)
        if verdict == "later":
            conn.execute(
                "UPDATE deliveries SET status = 'pending', due_at = %s WHERE id = %s",
                (due, job["id"]),
            )
            return {"outcome": "later"}
        if verdict != "send":
            _set(conn, job["id"], "dropped", verdict)
            return {"outcome": "dropped"}
        count = 1
        if job["digest"]:
            first, count = _batch(conn, job, at)
            if first != job["id"]:
                return {"outcome": "batched"}
        conn.execute(
            "UPDATE deliveries SET status = 'sending', attempts = attempts + 1, due_at = %s"
            " WHERE id = %s",
            (at + LEASE, job["id"]),
        )
        return dict(job, attempts=job["attempts"] + 1, count=count)


def _recheck(conn, job: dict, at: datetime) -> tuple[str, datetime | None]:
    alert = conn.execute("SELECT * FROM alerts WHERE id = %s", (job["alert_id"],)).fetchone()
    if alert["read"] or alert["cancelled_at"] or alert["push_round"] != job["round"]:
        return "obsolete", None
    if alert["snooze_until"]:
        return "snoozed", None
    if job["permission"] != "granted":
        return "permission", None
    if at - job["created_at"] > EXPIRE + timedelta(days=1):
        return "expired", None
    if job["attempts"] >= MAX_ATTEMPTS:
        return "attempts", None
    if not allowed(job):
        return "not_a_test_device", None
    prefs = conn.execute(
        "SELECT * FROM preferences WHERE user_id = %s", (alert["user_id"],)
    ).fetchone()
    cve = conn.execute(
        f"SELECT {CVE_FIELDS} FROM cves WHERE cve_id = %s", (alert["cve_id"],)
    ).fetchone()
    how, due = delivery(prefs, alert, cve, context(conn, alert["user_id"], alert["cve_id"], at), at)
    if how == "off":
        return "preferences", None
    if how == "now" and due > at:
        return "later", due
    if how == "digest" and not job["digest"]:
        conn.execute("UPDATE deliveries SET digest = true WHERE id = %s", (job["id"],))
        return "later", due
    return "send", None


def _batch(conn, job: dict, at: datetime) -> tuple[uuid.UUID, int]:
    """One summary push per device. The most important alert represents the batch."""
    rows = conn.execute(
        "SELECT d.id, a.event FROM deliveries d JOIN alerts a ON a.id = d.alert_id"
        " WHERE d.device_id = %s AND d.digest AND d.status = 'pending' AND d.due_at <= %s"
        " FOR UPDATE OF d",
        (job["device_id"], at),
    ).fetchall()
    rows.sort(key=lambda r: (-LEVELS.get(r["event"], 1), r["id"] != job["id"], str(r["id"])))
    if not rows:
        return job["id"], 1
    first = rows[0]["id"]
    for r in rows[1:]:
        # Names the push that stands for it, so that push can say how many it carries.
        _set(conn, r["id"], "batched", str(first))
    carried = conn.execute(
        "SELECT count(*) AS n FROM deliveries WHERE device_id = %s AND status = 'batched'"
        " AND detail = %s",
        (job["device_id"], str(first)),
    ).fetchone()["n"]
    return first, 1 + carried


def _set(conn, delivery_id, status: str, detail: str) -> None:
    conn.execute(
        "UPDATE deliveries SET status = %s, detail = %s WHERE id = %s",
        (status, detail, delivery_id),
    )


def _finish(job: dict, status: str, detail: str) -> str:
    with db.tx() as conn:
        at = db.now(conn)
        if status == "sent":
            conn.execute(
                "UPDATE deliveries SET status = 'sent', sent_at = %s, detail = NULL WHERE id = %s",
                (at, job["id"]),
            )
            return "sent"
        log.warning("push %s: %s", status, detail)
        if status == "retry" and job["attempts"] < MAX_ATTEMPTS:
            wait = timedelta(seconds=30 * 4 ** (job["attempts"] - 1))
            conn.execute(
                "UPDATE deliveries SET status = 'pending', due_at = %s, detail = %s WHERE id = %s",
                (at + wait, detail, job["id"]),
            )
            return "retry"
        _set(conn, job["id"], "failed", detail)
        if status == "gone":
            conn.execute(
                "UPDATE devices SET permission = 'unregistered' WHERE id = %s", (job["device_id"],)
            )
        return "failed"
