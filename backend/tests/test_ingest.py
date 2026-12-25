import gzip
import json
import subprocess
import zipfile
from datetime import UTC, datetime, timedelta

import httpx
import psycopg
import pytest
from conftest import URL, forward, make

from vm import config, db, engine, ingest, jobs

NOW = datetime.now(UTC).replace(microsecond=0)


def stamp(**ago) -> str:
    return (NOW - timedelta(**ago)).isoformat().replace("+00:00", "Z")


def cve(number=1, state="PUBLISHED", updated=None, published=None, adp=None, **cna) -> dict:
    return {
        "cveMetadata": {
            "cveId": f"CVE-2097-{number:04}",
            "state": state,
            "datePublished": published or stamp(hours=1),
            "dateUpdated": updated or stamp(hours=1),
        },
        "containers": {
            "cna": {
                "providerMetadata": {"shortName": "acme"},
                "descriptions": [{"lang": "en", "value": "Synthetic flaw."}],
                "affected": [
                    {
                        "vendor": "Acme",
                        "product": "Gate",
                        "versions": [
                            {
                                "version": "1.0",
                                "lessThan": "1.5",
                                "status": "affected",
                                "versionType": "semver",
                            }
                        ],
                    }
                ],
            }
            | cna,
            "adp": adp or [],
        },
    }


class Web:
    """Synthetic upstream. Anything not listed answers 404."""

    def __init__(self):
        self.records, self.log, self.calls = {}, [], []
        self.kev: list[str] = ["CVE-2096-0001"]
        self.files, self.down = {}, False

    def announce(self, *records: dict, minutes=0) -> None:
        for r in records:
            self.records[ingest.record_url(r["cveMetadata"]["cveId"])] = r
        entry = {
            "fetchTime": (NOW + timedelta(minutes=minutes)).isoformat(),
            "new": [
                {
                    "cveId": r["cveMetadata"]["cveId"],
                    "dateUpdated": r["cveMetadata"]["dateUpdated"],
                }
                for r in records
            ],
            "updated": [],
        }
        self.log.insert(0, entry)

    def handle(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        self.calls.append(request)
        if self.down:
            return httpx.Response(503)
        old = {"fetchTime": stamp(days=20), "new": [], "updated": []}
        if url == ingest.RAW + "/delta.json":
            return httpx.Response(200, json=self.log[0])
        if url == ingest.RAW + "/deltaLog.json":
            return httpx.Response(200, json=[*self.log, old])
        if url == ingest.KEV_URL:
            rows = [{"cveID": c, "dateAdded": "2026-12-01"} for c in self.kev]
            body = {"catalogVersion": "1", "count": len(rows), "vulnerabilities": rows}
            return httpx.Response(200, json=body)
        if url in self.records:
            return httpx.Response(200, json=self.records[url])
        if url.split("?")[0] in self.files:
            return httpx.Response(200, content=self.files[url.split("?")[0]])
        return httpx.Response(404)

    def sync(self, source: str) -> dict:
        http = ingest.client(httpx.MockTransport(self.handle))
        result = ingest.run(source, jobs.JOBS[source], http)
        engine.process_changes()
        return result


@pytest.fixture
def web():
    w = Web()
    w.announce()
    w.sync("cve")
    w.sync("kev")
    return w


def test_range_limits_reach_the_client(web, ann):
    versions = [
        {"version": "1.0", "lessThan": "1.5", "status": "affected", "versionType": "semver"},
        {"version": "2.0", "lessThanOrEqual": "2.4", "status": "affected", "versionType": "semver"},
        {"version": "3.1", "status": "affected"},
        {"version": "4.0", "lessThanOrEqual": "*", "status": "affected", "versionType": "semver"},
    ]
    affected = [{"vendor": "Acme", "product": "Gate", "versions": versions}]
    web.announce(cve(3, affected=affected), minutes=1)
    web.sync("cve")
    ranges = ann("GET", "cves/CVE-2097-0003")["products"]
    assert {r["productName"] for r in ranges} == {"Gate"}
    limits = [(r["fromInclusive"], r["untilExclusive"], r.get("untilInclusive")) for r in ranges]
    assert limits == [
        ("1.0", "1.5", None),
        ("2.0", "", "2.4"),
        ("3.1", "", "3.1"),
        ("4.0", "", None),
    ]


def test_new_record_to_fix(web, ann):
    web.announce(cve(1), minutes=1)
    assert web.sync("cve") == {"new": 1}
    ann.add("1.2.0", "acme:gate")
    assert ann.alerts() == []
    scored = {"metrics": [{"cvssV3_1": {"version": "3.1", "baseScore": 9.8}}]}
    web.announce(cve(2, **scored), minutes=2)
    web.sync("cve")
    assert ann.events() == ["high"]
    ann.follow("CVE-2097-0002")
    fix = {
        "solutions": [{"lang": "en", "value": "Update to 1.5."}],
        "references": [{"url": "https://acme.example/1", "tags": ["vendor-advisory"]}],
    }
    web.announce(cve(2, updated=stamp(minutes=1), **scored, **fix), minutes=3)
    assert web.sync("cve") == {"updated": 1}
    assert sorted(ann.events()) == ["high", "patch"]
    got = ann("GET", "cves/CVE-2097-0002")
    assert got["remediation"]["status"] == "fixed"
    assert got["remediation"]["fixedVersions"] == ["1.5"]
    assert got["remediation"]["steps"] == ["Update to 1.5."]
    refs = {s["id"] for s in got["sources"]}
    assert set(got["remediation"]["sourceRefs"]) <= refs
    # Same announcement again.
    assert web.sync("cve") == {}
    assert len(ann.alerts()) == 2


def test_first_sync_and_old_records_are_silent(ann):
    ann.prefer(generalMinCvss=0, activeExploitation=True)
    scored = {"metrics": [{"cvssV3_1": {"version": "3.1", "baseScore": 9.8}}]}
    w = Web()
    w.announce(cve(1, **scored))
    w.kev = ["CVE-2097-0001"]
    w.sync("cve")
    w.sync("kev")
    assert ann.alerts() == []
    assert ann("GET", "cves/CVE-2097-0001")["kev"] is True
    w.announce(cve(3, published=stamp(days=900), **scored), minutes=1)
    w.sync("cve")
    assert ann.alerts() == []


def test_kev_for_unknown_old_record(web, ann):
    ann.prefer(activeExploitation=True)
    old = cve(7, published=stamp(days=900), updated=stamp(days=800))
    web.records[ingest.record_url("CVE-2097-0007")] = old
    web.kev.append("CVE-2097-0007")
    web.sync("kev")
    assert ann.events() == ["exploited"]
    web.sync("kev")
    assert len(ann.alerts()) == 1
    web.kev.pop()
    web.sync("kev")
    assert ann.alerts() == [] and ann("GET", "cves/CVE-2097-0007")["kev"] is None


def test_kev_guards(web):
    web.kev = [f"CVE-2096-{i:04}" for i in range(1, 30)]
    web.sync("kev")
    web.kev = web.kev[:3]
    assert "shrank" in web.sync("kev")["error"]


def test_withdrawal(web, ann):
    ann.prefer(generalMinCvss=1)
    scored = {"metrics": [{"cvssV3_1": {"version": "3.1", "baseScore": 9.8}}]}
    web.announce(cve(1, **scored), minutes=1)
    web.sync("cve")
    assert ann.events() == ["general"]
    gone = cve(1, "REJECTED", stamp(minutes=1), rejectedReasons=[{"lang": "en", "value": "Dup."}])
    web.announce(gone, minutes=2)
    web.sync("cve")
    got = ann("GET", "cves/CVE-2097-0001")
    assert ann.alerts() == [] and got["status"] == "withdrawn" and got["summary"] == "Dup."


def test_outage_keeps_data(web, ann):
    web.announce(cve(1), minutes=1)
    web.sync("cve")
    web.down = True
    assert "503" in web.sync("cve")["error"]
    got = ann("GET", "cves/CVE-2097-0001")
    assert got["sources"][0]["available"] is False and got["title"] == "Synthetic flaw."
    status = {s["id"]: s for s in ann("GET", "sources/status")["items"]}
    assert status["cve"]["available"] is False and status["kev"]["available"] is True
    web.down = False
    web.sync("cve")
    assert ann("GET", "cves/CVE-2097-0001")["sources"][0]["available"] is True
    forward(hours=27)
    from conftest import sign_in

    late = sign_in("ann")("GET", "sources/status")["items"]
    assert not any(s["available"] for s in late)  # silence also counts as stale


def test_broken_record_is_retried(web, ann):
    good = cve(1)
    web.announce(good, minutes=1)
    web.records.clear()
    assert web.sync("cve") == {"retry": 1}
    web.records[ingest.record_url("CVE-2097-0001")] = good
    assert web.sync("cve") == {}
    forward(minutes=6)
    assert web.sync("cve")["new"] == 1
    with db.tx() as conn:
        left = conn.execute("SELECT cve_id FROM retries").fetchall()
    assert [r["cve_id"] for r in left] == ["CVE-2096-0001"]  # listed by KEV, not published


def test_stale_cache_copy_is_not_accepted(web):
    fresh = cve(1, updated=stamp(minutes=1))
    web.announce(fresh, minutes=1)
    web.records[ingest.record_url("CVE-2097-0001")] = cve(1, updated=stamp(minutes=30))
    assert web.sync("cve") == {"retry": 1}


def says(number: int, text: str, field="exploits", **more) -> dict:
    return cve(number, **{field: [{"lang": "en", "value": text}]}, **more)


@pytest.mark.parametrize(
    "text",
    [
        "Acme is aware of malicious use of the vulnerability that is described in this advisory.",
        "In May 2026, Acme became aware of attempted exploitation of this vulnerability.",
        "Acme is aware of a report that this issue may have been exploited.",
        "A flaw in Gate. We have had reports of this vulnerability being exploited in the wild.",
    ],
)
def test_vendor_statement_confirms_exploitation(text):
    for field in ("exploits", "descriptions"):
        assert ingest.normalize(says(1, text, field))["attacked"]


@pytest.mark.parametrize(
    "text",
    [
        "Acme is not aware of any malicious use of this vulnerability.",
        "Acme is aware that proof-of-concept exploit code is available.",
        "Acme is aware of the public announcement or malicious use of the vulnerability.",
        "No POC available. Not known to be exploited",
        "This could be exploited in the wild if the port is open.",
        "Acme is aware of active exploitation of CVE-2096-0009 only.",
        "It is unlikely that this has been exploited in the wild.",
        "An attacker can send a crafted packet.",
    ],
)
def test_unclear_statement_is_not_proof(text):
    assert not ingest.normalize(says(1, text))["attacked"]


def test_only_the_vendor_can_state_it():
    text = "This was exploited in the wild."
    other = {"providerMetadata": {"shortName": "VulnDatabase"}}
    assert ingest.normalize(says(1, text))["attacked"]
    assert not ingest.normalize(says(1, text, **other))["attacked"]


def test_vendor_statement_alerts_once_and_can_be_withdrawn(web, ann):
    ann.prefer(activeExploitation=True)
    link = "https://acme.example/advisory"
    refs = [{"url": link, "tags": ["vendor-advisory"]}]
    web.announce(cve(1, references=refs), minutes=1)
    web.sync("cve")
    assert ann.alerts() == []
    text = "Acme is aware of malicious use of this vulnerability."
    for minute in (2, 3):
        record = says(1, text, references=refs, updated=stamp(minutes=30 - minute))
        web.announce(record, minutes=minute)
        web.sync("cve")
    (alert,) = ann.alerts()
    assert alert["event"] == "exploited" and "üretici" in alert["reason"]
    got = ann("GET", "cves/CVE-2097-0001")
    assert got["kev"] is None
    assert link in [s["url"] for s in got["sources"] if s["id"] == "vendor"]

    # CISA confirms later: no second alert, and its entry survives the vendor's change of mind.
    web.kev.append("CVE-2097-0001")
    web.sync("kev")
    assert len(ann.alerts()) == 1
    web.announce(cve(1, updated=stamp(minutes=10)), minutes=4)
    web.sync("cve")
    ids = [s["id"] for s in ann("GET", "cves/CVE-2097-0001")["sources"]]
    assert "kev" in ids and "vendor" not in ids

    web.announce(says(2, text), minutes=5)
    web.sync("cve")
    assert len(ann.alerts()) == 2
    web.announce(cve(2, updated=stamp(minutes=5)), minutes=6)
    web.sync("cve")
    assert [a["cveId"] for a in ann.alerts()] == ["CVE-2097-0001"]


def test_gap_needs_backfill(web):
    with db.tx() as conn:
        conn.execute(
            "UPDATE sources SET cursor = %s WHERE id = 'cve'",
            (json.dumps({"fetchTime": stamp(days=90)}),),
        )
    web.announce(minutes=1)
    assert "backfill" in web.sync("cve")["error"]


def test_normalize_details():
    item = ingest.normalize(
        cve(
            affected=[
                {"vendor": "n/a", "product": "n/a"},
                {"vendor": "A", "product": "B", "platforms": ["Windows", "Linux"], "versions": []},
            ],
            workarounds=[{"lang": "en", "value": "Disable it."}],
            references=[{"url": "http://insecure.example"}, {"url": "javascript:alert(1)"}],
        )
    )
    assert [c["platform"] for c in item["coverage"]] == ["Windows", "Linux"]
    assert item["fix_status"] == "workaround_only" and item["refs"] == []
    assert ingest.normalize(cve())["fix_status"] == "unverified"  # a bound alone proves no fix
    assert ingest.normalize(cve(affected=[]))["fix_status"] == "not_available"
    assert ingest.normalize(cve(tags=["unsupported-when-assigned"]))["fix_status"] == "wont_fix"


def test_epss_redirect():
    """The current file points at the dated one. Only that is followed."""
    folder = ingest.EPSS_URL.rpartition("/")[0]

    def answer(location):
        def reply(request):
            if str(request.url) == ingest.EPSS_URL:
                return httpx.Response(302, headers={"Location": location})
            return httpx.Response(200, text=str(request.url))

        return ingest.fetch_epss(ingest.client(httpx.MockTransport(reply))).text

    dated = "epss_scores-2026-12-22.csv.gz"
    assert answer(dated) == answer(f"{folder}/{dated}") == f"{folder}/{dated}"
    for bad in ("", "epss_scores-current.csv.gz", f"https://example.com/{dated}", f"/x/{dated}"):
        with pytest.raises(ingest.SourceError):
            answer(bad)


def test_epss_and_nvd(web, ann):
    web.announce(cve(1), minutes=1)
    web.sync("cve")
    text = f"#model_version:v1,score_date:{stamp(hours=2)}\ncve,epss,percentile\nCVE-2097-0001,0.42,0.9\n"
    web.files[ingest.EPSS_URL] = gzip.compress(text.encode())
    assert web.sync("epss") == {"updated": 1}
    assert web.sync("epss") == {"updated": 0}  # the same day again
    metric = {
        "source": "nvd@nist.gov",
        "cvssData": {"version": "3.1", "baseScore": 8.8},
    }
    page = {
        "resultsPerPage": 1,
        "totalResults": 1,
        "vulnerabilities": [
            {"cve": {"id": "CVE-2097-0001", "metrics": {"cvssMetricV31": [metric]}}}
        ],
    }
    web.files[ingest.NVD_URL] = json.dumps(page).encode()
    assert web.sync("nvd") == {"updated": 1}
    got = ann("GET", "cves/CVE-2097-0001")
    assert got["epss"] == 0.42 and got["cvss"][0] == {
        "score": 8.8,
        "version": "3.1",
        "sourceId": "nvd",
    }
    # A CVE update must not lose the NVD score.
    web.announce(cve(1, updated=stamp(minutes=1)), minutes=2)
    web.sync("cve")
    assert ann("GET", "cves/CVE-2097-0001")["cvss"][0]["score"] == 8.8


def test_sources_never_see_account_data(web, ann):
    web.announce(cve(1), minutes=1)
    web.sync("cve")
    ann.add("1.2.3", "acme:gate", platform="secret-platform")
    web.announce(cve(2), minutes=2)
    web.sync("cve")
    web.sync("kev")
    sent = "".join(f"{r.url} {r.headers} {r.content}" for r in web.calls)
    assert "1.2.3" not in sent and "secret-platform" not in sent and "gate" not in sent


def test_backfill_archive(tmp_path, ann):
    ann.prefer(generalMinCvss=0)
    inner = tmp_path / "cves.zip"
    with zipfile.ZipFile(inner, "w") as z:
        z.writestr("cves/2097/0xxx/CVE-2097-0001.json", json.dumps(cve(1)))
        z.writestr("cves/2097/0xxx/CVE-2097-0002.json", "{}")
        z.writestr("cves/delta.json", "{}")
    outer = tmp_path / "all.zip"
    with zipfile.ZipFile(outer, "w") as z:
        z.write(inner, "cves.zip")
    assert ingest.backfill(str(outer)) == {"new": 1, "invalid": 1}
    assert ingest.backfill(str(outer)) == {"same": 1, "invalid": 1}
    engine.process_changes()
    assert ann.alerts() == []


# Operations


def test_backup_restore_and_rollback(web, ann, tmp_path):
    web.announce(cve(1), minutes=1)
    web.sync("cve")
    ann.add("1.2.0", "acme:gate")
    ann.prefer(generalMinCvss=7)
    scored = {"metrics": [{"cvssV3_1": {"version": "3.1", "baseScore": 9.8}}]}
    web.announce(cve(2, **scored), minutes=2)
    web.sync("cve")
    alerts = ann.alerts()
    dump, copy = tmp_path / "dump", URL.replace("vm_test", "vm_restore_test")
    subprocess.run(["pg_dump", "-Fc", "-f", dump, URL], check=True)
    head = URL.rpartition("/")[0] + "/postgres"
    with psycopg.connect(head, autocommit=True) as conn:
        conn.execute("DROP DATABASE IF EXISTS vm_restore_test")
        conn.execute("CREATE DATABASE vm_restore_test")
    subprocess.run(["pg_restore", "--no-owner", "-d", copy, dump], check=True)
    db.close()
    config.override(make(database_url=copy))
    try:
        assert db.migrate() == []
        # Same session, same data. Repeating a sync after the restore creates nothing new.
        assert ann.alerts() == alerts
        web.sync("cve")
        web.sync("kev")
        assert ann.alerts() == alerts
        db.close()
        assert db.migrate(0) == [
            "down 7",
            "down 6",
            "down 5",
            "down 4",
            "down 3",
            "down 2",
            "down 1",
        ]
        assert db.migrate() == ["up 1", "up 2", "up 3", "up 4", "up 5", "up 6", "up 7"]
    finally:
        db.close()
        config.override(make())
        with psycopg.connect(head, autocommit=True) as conn:
            conn.execute("DROP DATABASE vm_restore_test WITH (FORCE)")


def test_cleanup_and_status(web, ann):
    forward(days=61)
    jobs.cleanup()
    with db.tx() as conn:
        assert conn.execute("SELECT count(*) n FROM sessions").fetchone()["n"] == 0
        assert conn.execute("SELECT count(*) n FROM users").fetchone()["n"] == 1
    assert jobs.status()["changesFailed"] == 0
