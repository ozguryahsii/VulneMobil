"""Synthetic records for VM_ENV=test, matching the scenario in apps/mobile/demo.ts."""

from datetime import timedelta

from . import db
from .config import settings
from .ingest import EMPTY_FIX, mark_exploited, store

FIRST, SECOND = "CVE-2099-1001", "CVE-2099-1002"
TEXTS = {
    FIRST: {
        "tr": {
            "title": "DEMO • Hizmet kesintisi",
            "summary": "Ağ geçidi yanıt vermeyi durdurabilir.",
        },
        "en": {"title": "DEMO • Service disruption", "summary": "The gateway may stop responding."},
    },
    SECOND: {
        "tr": {
            "title": "DEMO • Oturum bilgilerinin açığa çıkması",
            "summary": "Oturum verileri yetkisiz kişilerce görülebilir.",
        },
        "en": {"title": "DEMO • Session exposure", "summary": "Session data could be exposed."},
    },
}
FIX = EMPTY_FIX | {"refs": ["demo"]}
PATCHED = FIX | {
    "fixed": ["4.2.4"],
    "steps": {
        "tr": "Yedek al ve 4.2.4 sürümüne güncelle.",
        "en": "Back up and update to 4.2.4.",
    },
    "verification": {
        "tr": ["Hakkında ekranında sürümü kontrol et."],
        "en": ["Check version in About."],
    },
}
WORKAROUND = FIX | {
    "workarounds": {
        "tr": "Etkilenen özelliği geçici olarak kapat.",
        "en": "Temporarily disable the affected feature.",
    }
}
STEPS = (
    "seed",
    "publish",
    "patch",
    "kev",
    "withdraw",
    "conflict",
    "workaround",
    "outage",
    "recover",
    "reset",
)


def record(cve_id: str, at, status="not_available", fix=FIX, score=None, published=None) -> dict:
    return {
        "cve_id": cve_id,
        "status": "published",
        "published_at": published or at,
        "modified_at": at,
        "texts": TEXTS[cve_id],
        "cvss": [] if score is None else [{"score": score, "version": "3.1", "sourceId": "demo"}],
        "coverage": [
            {
                "vendor": "DEMO • Örnek Üretici",
                "product": "DEMO • Örnek Bulut Geçidi",
                "product_id": "demo",
                "source_id": "demo",
                "platform": None,
                "default_status": None,
                "versions": [
                    {"from": "4.2.0", "before": "4.2.4", "status": "affected", "type": "semver"}
                ],
            }
        ],
        "refs": [],
        "fix_status": status,
        "fix": fix,
        "source_id": "demo",
    }


def step(name: str) -> None:
    if settings().env != "test":
        raise RuntimeError("Synthetic records are refused outside VM_ENV=test")
    with db.tx() as conn:
        at = db.now(conn)
        row = conn.execute("SELECT published_at FROM cves WHERE cve_id = %s", (SECOND,)).fetchone()
        published = row["published_at"] if row else None
        if name not in ("seed", "reset", "publish") and not row:
            raise ValueError("Run publish first")
        if name == "reset":
            conn.execute("DELETE FROM cves WHERE cve_id IN (%s, %s)", (FIRST, SECOND))
        if name in ("seed", "reset"):
            conn.execute(
                "INSERT INTO sources (id, title, stale_after, checked_at)"
                " VALUES ('demo', 'DEMO', '100 years', %s) ON CONFLICT (id)"
                " DO UPDATE SET error = NULL, checked_at = excluded.checked_at",
                (at,),
            )
            if not conn.execute("SELECT FROM cves WHERE cve_id = %s", (FIRST,)).rowcount:
                store(conn, record(FIRST, at - timedelta(days=30)), live=False)
        elif name == "publish":
            store(conn, record(SECOND, at, score=9.4, published=published))
        elif name == "patch":
            store(conn, record(SECOND, at, "fixed", PATCHED, 9.4, published))
        elif name == "workaround":
            store(conn, record(SECOND, at, "workaround_only", WORKAROUND, 9.4, published))
        elif name == "conflict":
            store(conn, record(SECOND, at, "conflicting", FIX, 9.4, published))
        elif name == "withdraw":
            store(
                conn,
                {"cve_id": SECOND, "status": "withdrawn", "modified_at": at, "notice": {}},
            )
        elif name == "kev":
            mark_exploited(conn, SECOND, "kev", at, at, announce=True)
        else:
            conn.execute(
                "UPDATE sources SET error = %s WHERE id = 'demo'",
                ("synthetic outage" if name == "outage" else None,),
            )
