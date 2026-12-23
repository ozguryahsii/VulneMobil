"""Fills the local trial server for the App Store screenshots: real CVE records, one made-up
inventory on test account A, one plan. Usage: store-seed.py ORIGIN CODE. Needs PYTHONPATH as
vm.local has it. Never point it at a real server: it deletes records."""

import glob
import json
import sys
import urllib.request
import uuid

import psycopg

from vm import config, db, ingest, jobs

ORIGIN, CODE = sys.argv[1:]
RECORDS = """CVE-2025-14847 CVE-2025-49844 CVE-2025-53770 CVE-2025-29927 CVE-2025-24813
CVE-2025-1094 CVE-2025-23419 CVE-2024-4577 CVE-2024-38475 CVE-2021-41773""".split()
KEV = "https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json"


def get(url):
    with urllib.request.urlopen(url, timeout=60) as r:
        return r.read()


def call(method, path, body=None, token=None):
    request = urllib.request.Request(
        ORIGIN + path,
        json.dumps(body).encode() if body is not None else None,
        {
            "Content-Type": "application/json",
            "Idempotency-Key": str(uuid.uuid4()),
            **({"Authorization": "Bearer " + token} if token else {}),
        },
        method=method,
    )
    with urllib.request.urlopen(request, timeout=30) as r:
        return json.loads(r.read() or "null")


(socket,) = glob.glob("/tmp/vm-*/.s.PGSQL.5432")
url = f"host={socket.rsplit('/', 1)[0]} user=vm dbname=vm"
config.override(config.Settings(env="test", database_url=url, origin=ORIGIN).check())
raw = [
    get(
        "https://raw.githubusercontent.com/CVEProject/cvelistV5/main/cves/"
        f"{c.split('-')[1]}/{c.split('-')[2][:-3]}xxx/{c}.json"
    )
    for c in RECORDS
]
exploited = {v["cveID"]: v["dateAdded"] for v in json.loads(get(KEV))["vulnerabilities"]}
with psycopg.connect(url) as conn:
    conn.execute("DELETE FROM cves WHERE cve_id LIKE 'CVE-2099-%'")
with db.tx() as conn:
    ingest.seed_sources(conn)
    for item in ingest.parse(raw):
        ingest.store(conn, item, False)
        if item["cve_id"] in exploited:
            at = ingest.when(exploited[item["cve_id"]])
            ingest.mark_exploited(conn, item["cve_id"], "kev", at, at, announce=False)
nonce = call("POST", "/v1/auth/challenge")["nonce"]
proof = call("POST", "/trial/identity", {"account": "a", "code": CODE, "nonce": nonce})
token = call("POST", "/v1/auth/apple", proof | {"nonce": nonce})["accessToken"]
units = {}
for name, version, count, internet in (
    ("PHP", "8.2.12", 8, True),
    ("NGINX Open Source", "1.26.2", 3, True),
    ("MongoDB Server", "8.0.4", 2, False),
    ("Apache Tomcat", "10.1.30", 4, True),
):
    found = call("GET", "/v1/products?q=" + name.replace(" ", "%20"), token=token)["items"]
    product = next((p for p in found if p["name"] == name), None)
    if not product:
        sys.exit(f"{name} not in {[p['name'] for p in found]}")
    units[name] = product["id"], call(
        "POST",
        "/v1/inventory",
        {
            "productId": product["id"],
            "version": version,
            "platform": None,
            "internet": internet,
            "critical": False,
            "muted": False,
            "environments": count,
        },
        token,
    )
jobs.process()
for name, cve, version, count, fixed in (
    ("PHP", "CVE-2024-4577", "8.2.12", 8, 5),
    ("Apache Tomcat", "CVE-2025-24813", "10.1.30", 4, 1),
):
    product, unit = units[name]
    plan = call(
        "POST",
        "/v1/plans",
        {
            "cveId": cve,
            "productId": product,
            "inventoryId": unit["id"],
            "version": version,
            "environments": count,
        },
        token,
    )
    change = {"environments": count, "fixed": fixed, "revision": plan["revision"]}
    call("PATCH", "/v1/plans/" + plan["id"], change, token)
db.close()
feed = call("GET", "/v1/cves?scope=personal", token=token)["items"]
print([(c["cveId"], c["cvss"][:1]) for c in feed])
