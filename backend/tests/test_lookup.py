from urllib.parse import quote

import pytest
from conftest import Client
from test_ingest import Web, cve

from vm import db
from vm.rules import assess, parse, upstream


def span(start, before=None, status="affected", kind="semver"):
    return {
        "version": start,
        "status": status,
        **({"lessThan": before, "versionType": kind} if before else {}),
    }


def scored(score):
    return [{"cvssV3_1": {"version": "3.1", "baseScore": score, "vectorString": "CVSS:3.1/AV:N"}}]


def about(vendor, product, *versions):
    return [{"vendor": vendor, "product": product, "versions": list(versions)}]


@pytest.fixture
def web():
    w = Web()
    nginx = ("F5", "NGINX Open Source")
    w.announce(
        cve(1, affected=about(*nginx, span("1.16.0", "1.18.10")), metrics=scored(7.5)),
        cve(2, affected=about(*nginx, span("1.0", "1.18.0")), metrics=scored(9.9)),
        cve(3, affected=about(*nginx, span("0", "1.30.0")), metrics=scored(9.8)),
        cve(4, affected=about(*nginx, span("main branch"))),
        cve(5, affected=about("F5 Networks", "nginx", span("1.0"))),
        cve(6, affected=about("F5", "NGINX Ingress Controller", span("1.0"))),
        cve(7, affected=about("Acme", "nginx", span("1.0"))),
        cve(8, affected=about("Microsoft", "ASP.NET Core 8.0", span("8.0", "8.0.9"))),
    )
    w.sync("cve")
    return w


def ids(page):
    return [i["cve"]["cveId"][-1] for i in page["items"]]


def find(client, cpe):
    found = client("GET", "public/products?cpe=" + quote(cpe))["items"]
    return [(p["vendorName"], p["name"]) for p in found]


def test_a_cpe_finds_the_product_under_its_names_in_the_records(web, guest):
    nginx = [("F5", "NGINX Open Source"), ("F5 Networks", "nginx")]
    assert find(guest, "cpe:2.3:a:f5:nginx") == nginx
    assert find(guest, "cpe:2.3:a:f5:nginx:1.18.0:*:*:*:*:*:*:*") == nginx
    assert find(guest, "cpe:2.3:a:microsoft:asp.net_core") == [("Microsoft", "ASP.NET Core 8.0")]
    assert find(guest, "cpe:2.3:a:other:nginx") == []
    for bad in ("nginx", "cpe:2.3:a:f5", "cpe:2.3:x:f5:nginx", "cpe:2.3:a:*:*", "cpe:2.3:a:%:%"):
        guest("GET", "public/products?cpe=" + quote(bad), expect=422)


def test_a_name_with_its_vendor_is_exact_too(web, guest):
    odd = about("Reseller", "F5 NGINX Open Source", span("1.0"))
    web.announce(cve(9, affected=odd), minutes=1)
    web.sync("cve")
    found = guest("GET", "public/products?q=" + quote("F5 NGINX Open Source"))["items"]
    # The entry with more records first, although the other one's whole name matches.
    assert [p["vendorName"] for p in found] == ["F5", "Reseller"]


def test_guests_get_what_affects_a_version_worst_first(web, guest):
    nginx = guest("GET", "public/products?q=nginx open")["items"][0]
    path = f"public/products/{nginx['id']}/vulnerabilities"
    page = guest("GET", path + "?version=1.18.0")
    assert ids(page) == ["3", "1", "4"]
    assert [i["impact"] for i in page["items"]] == ["affected", "affected", "possible"]
    assert (page["affected"], page["possible"], page["version"]) == (2, 1, "1.18.0")
    assert all(i["cve"]["matches"] == [] for i in page["items"])
    # Each page continues where the last one ended.
    seen, cursor = [], ""
    while cursor is not None:
        part = guest("GET", f"{path}?version=1.18.0&limit=1{cursor}")
        seen += ids(part)
        cursor = part["nextCursor"] and "&cursor=" + quote(part["nextCursor"])
    assert seen == ["3", "1", "4"]
    other = quote(guest("GET", path + "?version=1.18.0&limit=1")["nextCursor"])
    guest("GET", f"{path}?version=1.18.1&cursor={other}", expect=422)
    guest("GET", path + "?cursor=x", expect=422)
    # Between 1.18.0 and 1.18.10; compared as text it would come after.
    assert ids(guest("GET", path + "?version=1.18.9")) == ["3", "1", "4"]
    assert ids(guest("GET", path + "?version=1.18.10")) == ["3", "4"]
    # A package keeps the version of the project in front.
    packaged = guest("GET", path + "?version=" + quote("1.18.0-0ubuntu1.4") + "&distro=ubuntu")
    assert packaged["affected"] == 2
    # Without a version everything is listed, and nothing is called affected.
    for blank in ("", "?version=", "?version=unknown"):
        page = guest("GET", path + blank)
        assert (ids(page), page["affected"]) == (["2", "3", "1", "4"], 0)
    guest("GET", "public/products/none/vulnerabilities", expect=404)


def test_confirmed_exploitation_is_marked(web, guest):
    web.kev = ["CVE-2097-0001"]
    web.sync("kev")
    nginx = guest("GET", "public/products?q=nginx open")["items"][0]
    page = guest("GET", f"public/products/{nginx['id']}/vulnerabilities?version=1.18.0")
    assert [i["exploited"] for i in page["items"]] == [False, True, False]


def test_the_question_is_not_tied_to_an_account(web, ann):
    def rows():
        with db.tx() as conn:
            tables = [
                r["tablename"]
                for r in conn.execute(
                    "SELECT tablename FROM pg_tables WHERE schemaname = 'public'"
                ).fetchall()
            ]
            return {
                t: conn.execute(f'SELECT count(*) AS n FROM "{t}"').fetchone()["n"] for t in tables
            }

    nginx = ann("GET", "products?q=nginx open")["items"][0]
    before = rows()
    ann("GET", "public/products?cpe=cpe:2.3:a:f5:nginx")
    ann("GET", f"public/products/{nginx['id']}/vulnerabilities?version=1.18.0")
    after = rows()
    assert {t for t in after if after[t] != before[t]} <= {"rate_limits", "throttle"}
    # An expired session does not matter either, because nobody looks at it.
    ann.session["accessToken"] = "gone"
    ann("GET", "public/products?q=nginx")
    # The search for signed-in people knows the CPE too.
    Client()("GET", "products?cpe=cpe:2.3:a:f5:nginx", expect=401)


def test_repeated_questions_are_slowed_down(web, guest):
    for _ in range(120):
        assert guest.raw("GET", "public/products?q=nginx").status_code == 200
    guest("GET", "public/products?q=nginx", expect=429)


@pytest.mark.parametrize(
    ("older", "newer"),
    [
        ("9.6p1", "9.7"),
        ("9.6", "9.6p1"),
        ("9.9p1", "9.9p2"),
        ("1.18.0", "1.18.10"),
        ("1.1.1", "1.1.1a"),
        ("1.1.1k", "1.1.1w"),
        ("1.1.1w", "1.1.2"),
        ("1.0.2z", "1.0.2za"),
    ],
)
def test_order_of_versions(older, newer):
    assert parse(older) < parse(newer)


def test_portable_and_packaged_versions():
    def impact(version, *versions):
        row = {"source_id": "x", "platform": None, "default_status": None, "versions": versions}
        return assess(version, None, [row])[0]

    before = {"from": "8.5", "before": "9.7", "status": "affected", "type": "semver"}
    until = {"from": "0", "through": "9.6", "status": "affected", "type": "semver"}
    exact = {"from": "0", "before": "9.9p2", "status": "affected", "type": "custom"}
    assert impact("9.6p1", before) == "affected"
    assert impact("9.7p1", before) == "excluded"
    # 9.6 means 9.6p1 too, unless the record itself tells them apart.
    assert impact("9.6p1", until) == "affected"
    assert (impact("9.9p1", exact), impact("9.9p2", exact)) == ("affected", "excluded")
    assert upstream("1:9.6p1-3ubuntu13.5") == "9.6p1"
    assert upstream("10.6.12-MariaDB") == "10.6.12"
    assert upstream("5.5.5-10.6.12-MariaDB-0+deb11u1") == "10.6.12"
    assert upstream("1.18.0") == "1.18.0"
    assert upstream("2.0-rc1") == "2.0-rc1"
    assert parse("7x") is None
