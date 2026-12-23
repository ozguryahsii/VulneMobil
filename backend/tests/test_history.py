"""The full CVE history arrives in short steps, silently, and survives interruptions."""

import io
import json
import zipfile

import httpx
import pytest
from conftest import make
from test_ingest import NOW, Web, cve, stamp, web  # noqa: F401

from vm import config, db, engine, history, ingest

STORE = "https://release-assets.githubusercontent.com/archive"


def archive(*records: dict) -> bytes:
    inner = io.BytesIO()
    with zipfile.ZipFile(inner, "w") as z:
        for r in records:
            z.writestr(f"cves/{r['cveMetadata']['cveId']}.json", json.dumps(r))
        z.writestr("cves/2097/0xxx/CVE-2097-9999.json", "{}")
        z.writestr("cves/delta.json", "{}")
    outer = io.BytesIO()
    with zipfile.ZipFile(outer, "w") as z:
        z.writestr("cves.zip", inner.getvalue())
    return outer.getvalue()


def old(number: int, **more) -> dict:
    return cve(number, published=stamp(days=900), updated=stamp(days=800), **more)


class Archive(Web):
    """GitHub answers with a redirect to its storage, which serves byte ranges."""

    def __init__(self, *records):
        super().__init__()
        self.data, self.location, self.pages = archive(*records), STORE, []

    def handle(self, request):
        url = str(request.url)
        if url.startswith(history.RELEASES):
            if not url.endswith(f"/{self.day}_all_CVEs_at_midnight.zip.zip"):
                return httpx.Response(404)
            return httpx.Response(302, headers={"location": self.location})
        if url == STORE:
            start = int(request.headers["range"][6:-1])
            if start >= len(self.data):
                return httpx.Response(416)
            return httpx.Response(206, content=self.data[start:])
        if url.startswith(ingest.NVD_URL) and "lastMod" not in url:
            at = int(request.url.params["startIndex"])
            rows = self.pages[at : at + 1]
            body = {"resultsPerPage": len(rows), "totalResults": len(self.pages)}
            return httpx.Response(200, json=body | {"vulnerabilities": rows})
        return super().handle(request)

    def step(self) -> dict:
        history._resume = 0
        return history.step(ingest.client(httpx.MockTransport(self.handle)))

    def finish(self) -> dict:
        for _ in range(50):
            state = self.step()
            assert "error" not in state, state
            if state["phase"] == "done":
                return state
        raise AssertionError("History never ends")


@pytest.fixture
def source(tmp_path):
    config.override(make(history_dir=str(tmp_path / "history"), history_seconds=0))
    history._open = None

    def build(*records):
        w = Archive(*records)
        w.day = NOW.date().isoformat()
        return w

    return build


def started(w):
    w.announce()
    w.sync("cve")
    w.sync("kev")
    return w


def test_old_vulnerabilities_reach_an_old_version(source, ann, bob, tmp_path):
    ann.prefer(generalMinCvss=0, activeExploitation=True)
    w = started(source(old(1), old(2), cve(3, published=stamp(days=2))))
    w.announce(cve(4), minutes=1)
    w.sync("cve")  # makes the product known before the history is there
    unit = ann.add("1.2.0", "acme:gate")
    before = ann.alerts()
    score = {"source": "nvd@nist.gov", "cvssData": {"version": "3.1", "baseScore": 9.8}}
    w.pages = [
        {"cve": {"id": f"CVE-2097-{n:04}", "metrics": {"cvssMetricV31": [score]}}} for n in (1, 2)
    ]
    w.finish()
    engine.process_changes()

    found = {f["cveId"] for f in ann("GET", "findings")["items"]}
    assert found == {"CVE-2097-0001", "CVE-2097-0002", "CVE-2097-0003", "CVE-2097-0004"}
    assert ann.alerts() == before  # known since long ago, so nothing rings
    assert ann("GET", "cves/CVE-2097-0001")["cvss"][0]["score"] == 9.8
    # A new installation sees the same, a fixed version sees nothing.
    bob.add("1.2.0", "acme:gate")
    assert {f["cveId"] for f in bob("GET", "findings")["items"]} == found
    bob.add("1.5.0", "acme:gate")
    assert len(bob("GET", "findings")["items"]) == 4
    assert unit["version"] == "1.2.0"
    assert list((tmp_path / "history").iterdir()) == []  # the archive is not kept
    assert w.step() == {}

    # Later news about an old record is still news.
    w.kev.append("CVE-2097-0001")
    w.sync("kev")
    assert "CVE-2097-0001" in {a["cveId"] for a in ann.alerts()}


def test_interrupted_import_continues(source, monkeypatch):
    monkeypatch.setattr(history, "BATCH", 1)
    w = started(source(*(old(n) for n in range(1, 6))))
    while w.step()["phase"] == "download":
        pass
    assert w.step()["index"] == 1  # the unreadable record
    assert w.step()["index"] == 2
    # A crash inside a batch takes neither records nor position with it.
    real = ingest.store
    monkeypatch.setattr(ingest, "store", lambda *a: 1 / 0)
    with pytest.raises(ZeroDivisionError):
        w.step()
    monkeypatch.setattr(ingest, "store", real)
    history._open = None  # a new process
    assert history.progress()["index"] == 2
    w.finish()
    with db.tx() as conn:
        assert conn.execute("SELECT count(*) n FROM cves").fetchone()["n"] == 5


def test_download_continues_and_stays_on_github(source, tmp_path):
    w = started(source(old(1)))
    w.location = "https://elsewhere.example/archive"
    assert "Unexpected redirect" in w.step()["error"]
    w.location = STORE
    part = tmp_path / "history" / f"cves-{w.day}.part"
    part.write_bytes(w.data[:100])
    w.finish()
    assert history.progress()["phase"] == "done"


def test_damaged_archive_starts_over(source):
    w = started(source(old(1)))
    good, w.data = w.data, b"x" * 500
    assert "error" not in w.step()  # downloaded, not opened yet
    assert "BadZipFile" in w.step()["error"]
    w.data = good
    w.finish()


def test_long_absence_is_repaired(source, ann):
    w = started(source(old(1)))
    w.finish()
    ann.add("1.2.0", "acme:gate")
    with db.tx() as conn:
        conn.execute(
            "UPDATE sources SET cursor = cursor || %s WHERE id = 'cve'",
            (json.dumps({"fetchTime": stamp(days=90)}),),
        )
    w.announce(minutes=1)
    assert "error" in w.sync("cve")
    w.data = archive(old(1), cve(2, published=stamp(days=3), updated=stamp(days=3)))
    w.finish()
    engine.process_changes()
    assert "error" not in w.sync("cve")
    assert {a["cveId"] for a in ann.alerts()} == {"CVE-2097-0002"}


def test_history_is_off_without_a_directory(source):
    w = started(source(old(1)))
    config.override(make())
    assert w.step() == {}
