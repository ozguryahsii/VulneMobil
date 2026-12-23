"""Settings come from VM_* variables. Secrets are file paths, never values."""

import ipaddress
import os
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit


def _list(name: str) -> tuple[str, ...]:
    return tuple(x.strip() for x in os.environ.get(name, "").split(",") if x.strip())


def _get(name: str, default: str = "") -> str:
    return os.environ.get(name, default)


@dataclass(frozen=True)
class Settings:
    env: str = field(default_factory=lambda: _get("VM_ENV", "production"))
    database_url: str = field(default_factory=lambda: _get("VM_DATABASE_URL"))
    redis_url: str = field(default_factory=lambda: _get("VM_REDIS_URL", "redis://127.0.0.1:6379/0"))
    origin: str = field(default_factory=lambda: _get("VM_PUBLIC_ORIGIN"))
    timezone: str = field(default_factory=lambda: _get("VM_DEFAULT_TIMEZONE", "Europe/Istanbul"))
    fake_identity: bool = field(default_factory=lambda: _get("VM_FAKE_IDENTITY") == "1")
    pairing_code: str = field(default_factory=lambda: _get("VM_PAIRING_CODE"))

    apple_audiences: tuple[str, ...] = field(default_factory=lambda: _list("VM_APPLE_AUDIENCES"))
    apple_service_id: str = field(default_factory=lambda: _get("VM_APPLE_SERVICE_ID"))
    apple_team_id: str = field(default_factory=lambda: _get("VM_APPLE_TEAM_ID"))
    apple_key_id: str = field(default_factory=lambda: _get("VM_APPLE_KEY_ID"))
    apple_key_file: str = field(default_factory=lambda: _get("VM_APPLE_KEY_FILE"))
    google_audiences: tuple[str, ...] = field(default_factory=lambda: _list("VM_GOOGLE_AUDIENCES"))
    google_web_id: str = field(default_factory=lambda: _get("VM_GOOGLE_WEB_CLIENT_ID"))
    google_secret_file: str = field(
        default_factory=lambda: _get("VM_GOOGLE_WEB_CLIENT_SECRET_FILE")
    )

    push: str = field(default_factory=lambda: _get("VM_PUSH", "off"))
    apns_key_file: str = field(default_factory=lambda: _get("VM_APNS_KEY_FILE"))
    apns_key_id: str = field(default_factory=lambda: _get("VM_APNS_KEY_ID"))
    apns_team_id: str = field(default_factory=lambda: _get("VM_APNS_TEAM_ID"))
    apns_topic: str = field(default_factory=lambda: _get("VM_APNS_TOPIC", "com.vulnemobil.app"))
    push_test_devices: tuple[str, ...] = field(
        default_factory=lambda: _list("VM_PUSH_TEST_DEVICES")
    )
    bootstrap_hours: int = field(default_factory=lambda: int(_get("VM_BOOTSTRAP_HOURS", "24")))
    # The full CVE history is loaded only when a working directory is given.
    history_dir: str = field(default_factory=lambda: _get("VM_HISTORY_DIR"))
    history_seconds: float = field(default_factory=lambda: float(_get("VM_HISTORY_SECONDS", "2")))
    nvd_key_file: str = field(default_factory=lambda: _get("VM_NVD_API_KEY_FILE"))

    def check(self) -> "Settings":
        if self.env not in ("production", "test"):
            raise RuntimeError("VM_ENV must be production or test")
        if not self.database_url:
            raise RuntimeError("VM_DATABASE_URL is required")
        url = urlsplit(self.origin)
        if not url.hostname or f"{url.scheme}://{url.netloc}" != self.origin:
            raise RuntimeError("VM_PUBLIC_ORIGIN must be an origin without a path")
        if url.scheme != "https" and self.env == "production":
            raise RuntimeError("VM_PUBLIC_ORIGIN must use HTTPS in production")
        if self.fake_identity:
            if self.env != "test":
                raise RuntimeError("VM_FAKE_IDENTITY is refused outside VM_ENV=test")
            if not local(url.hostname):
                raise RuntimeError("VM_FAKE_IDENTITY needs a loopback or LAN origin")
            if not loopback(url.hostname) and len(self.pairing_code) < 8:
                raise RuntimeError("LAN access to test accounts needs VM_PAIRING_CODE")
        if self.push not in ("off", "apns"):
            raise RuntimeError("VM_PUSH must be off or apns")
        if self.push == "apns" and not (
            self.apns_key_file and self.apns_key_id and self.apns_team_id
        ):
            raise RuntimeError("VM_PUSH=apns needs VM_APNS_KEY_FILE, _KEY_ID and _TEAM_ID")
        return self


def loopback(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def local(host: str) -> bool:
    if loopback(host) or host.endswith(".local"):
        return True
    try:
        return ipaddress.ip_address(host).is_private
    except ValueError:
        return False


def secret(path: str) -> str:
    return Path(path).read_text().strip()


_settings: Settings | None = None


def settings() -> Settings:
    global _settings
    if _settings is None:
        _settings = Settings().check()
    return _settings


def override(value: Settings | None) -> None:
    """Used by tests and the local launcher."""
    global _settings
    _settings = value
