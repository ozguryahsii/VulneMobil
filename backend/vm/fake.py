"""Synthetic identity provider for VM_ENV=test. Settings.check() refuses it in production.

The signing key exists only in this process, so its tokens are worthless elsewhere.
"""

import time

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa

from .auth import PROVIDERS
from .config import settings

_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def public_key():
    return _key.public_key()


def audience(provider: str) -> str:
    return f"vulnemobil-test-{provider}"


def issue(provider: str, subject: str, nonce: str | None, **claims) -> str:
    if settings().env != "test":
        raise RuntimeError("Test identities are disabled")
    now = int(time.time())
    body = {
        "iss": PROVIDERS[provider]["issuers"][0],
        "aud": audience(provider),
        "sub": subject,
        "iat": now,
        "exp": now + 600,
        "nonce": nonce,
    } | claims
    return jwt.encode({k: v for k, v in body.items() if v is not None}, _key, algorithm="RS256")
