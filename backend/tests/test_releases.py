import io
import json
import tarfile

import pytest
from test_ingest import Web, cve

from vm import db, releases


def archive(**files: str) -> bytes:
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as tar:
        for name, text in files.items():
            raw = text.encode()
            info = tarfile.TarInfo("main/" + name.replace("__", "/").replace("_", "."))
            info.size = len(raw)
            tar.addfile(info, io.BytesIO(raw))
    return out.getvalue()


def listed(*versions: str) -> str:
    return json.dumps({"versions": {v: {"name": v} for v in versions}})


def sheet(title: str, *cpes: str) -> str:
    return "\n".join(["---", f"title: {title}", "identifiers:", *(f"  - cpe: {c}" for c in cpes)])


PHP = ["8.9.0", "8.10.1", "8.10.0", "8.11.0rc1", "<script>"]


@pytest.fixture
def web(monkeypatch):
    monkeypatch.setattr(releases, "LEAST", 2)
    w = Web()
    w.announce()
    w.sync("cve")
    w.files[releases.RELEASES_URL] = archive(
        releases__php_json=listed(*PHP),
        releases__openssl_json=listed("1.1.1", "1.1.1w", "1.1.1a"),
        releases__empty_json=listed(),
        README_md="unrelated",
    )
    w.files[releases.NAMES_URL] = archive(
        products__php_md=sheet("PHP", "cpe:2.3:a:php:php", "cpe:/a:php:php"),
        products__openssl_md=sheet('"OpenSSL"', "cpe:/a:openssl:openssl"),
        products__empty_md=sheet("Empty", "cpe:/a:empty:empty"),
    )
    return w


def add(web, *products: tuple[str, str], versions=()) -> None:
    affected = [{"vendor": v, "product": p, "versions": list(versions)} for v, p in products]
    web.announce(cve(7, affected=affected), minutes=1)
    web.sync("cve")


def offered(client, vendor: str, product: str) -> dict:
    items = client("GET", f"products?q={vendor} {product}")["items"]
    found = next(i for i in items if (i["vendorName"], i["name"]) == (vendor, product))
    return client("GET", f"products/{found['id']}/versions")


def test_published_releases_come_first_and_newest_on_top(web, ann):
    add(web, ("PHP Group", "PHP"), ("Acme", "PHP"), ("OpenSSL", "OpenSSL"))
    assert web.sync("releases") == {"products": 2}
    assert offered(ann, "PHP Group", "PHP") == {
        "source": "releases",
        "versions": ["8.11.0rc1", "8.10.1", "8.10.0", "8.9.0"],
    }
    assert offered(ann, "OpenSSL", "OpenSSL")["versions"] == ["1.1.1w", "1.1.1a", "1.1.1"]
    # The same name from another vendor is another product.
    assert offered(ann, "Acme", "PHP") == {"source": "records", "versions": []}
    ann("GET", "products/none/versions", expect=404)


def test_other_products_get_the_versions_of_their_records(web, ann):
    add(
        web,
        ("Acme", "Gate"),
        versions=[
            {"version": "0", "lessThan": "2.10", "status": "affected", "versionType": "semver"},
            {"version": "v2.9", "lessThanOrEqual": "3.*", "status": "affected"},
            {"version": ">= 4.0, < 4.0.7", "status": "affected"},
            {"version": "5.0-5.4", "status": "affected"},
            {"version": "6.x", "status": "affected"},
            {"version": "all", "status": "affected"},
            {"version": "9080020260707110000.9", "status": "affected"},
            {"version": "1a2b3c4d5e", "status": "affected"},
            {"version": "9.9", "status": "affected", "versionType": "git"},
        ],
    )
    assert offered(ann, "Acme", "Gate") == {
        "source": "records",
        "versions": ["4.0.7", "4.0", "2.10", "2.9"],
    }


def test_download_happens_once_a_day_and_never_empties_the_list(web, ann, monkeypatch):
    add(web, ("PHP", "PHP"))
    web.sync("releases")
    calls = len(web.calls)
    assert web.sync("releases") == {}
    assert len(web.calls) == calls
    monkeypatch.setattr(releases, "EVERY", releases.timedelta(0))
    for bad in (b"no archive", archive(products__php_md=sheet("PHP"))):
        web.files[releases.NAMES_URL] = bad
        assert "error" in web.sync("releases")
    monkeypatch.setattr(releases, "SIZE", 10)
    assert "too large" in web.sync("releases")["error"]
    assert offered(ann, "PHP", "PHP")["source"] == "releases"
    # Only the two archives were asked for. The product is not part of any request.
    paths = {r.url.path for r in web.calls if r.url.host == "codeload.github.com"}
    assert len(paths) == 2
    with db.tx() as conn:
        assert conn.execute("SELECT count(*) n FROM releases").fetchone()["n"] == 2


@pytest.mark.parametrize(
    "vendor, product, expected",
    [
        ("Apache Software Foundation", "Apache HTTP Server", "apache-http-server"),
        ("apache", "http_server", "apache-http-server"),
        ("Linux", "Linux", "linux-kernel"),
        ("Red Hat", "Ansible", "ansible"),
        ("Debian", "Linux", None),
        ("Acme", "Ansible", None),
        ("HP", "PHP", None),
        ("", "", None),
    ],
)
def test_names_are_matched_with_their_vendor(vendor, product, expected):
    rows = [
        {"id": "ansible-core", "title": "Ansible-core", "names": [["redhat", "ansible"]]},
        {"id": "ansible", "title": "Ansible", "names": [["redhat", "ansible"]]},
        {
            "id": "apache-http-server",
            "title": "Apache HTTP Server",
            "names": [["apache", "httpserver"]],
        },
        {"id": "linux-kernel", "title": "Linux Kernel", "names": [["linux", "linuxkernel"]]},
        {"id": "php", "title": "PHP", "names": [["php", "php"]]},
    ]
    assert releases.match(vendor, product, rows) == expected
