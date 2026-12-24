import json
from datetime import datetime

import pytest
from conftest import ROOT

from vm.ingest import slug
from vm.rules import assess, digest_at, fold, parse, prioritize, quiet_until

RANGE = {"from": "4.2.0", "before": "4.2.4", "status": "affected", "type": "semver"}


def rows(*versions, default=None, platform=None, source="cna:x"):
    return [
        {
            "source_id": source,
            "platform": platform,
            "default_status": default,
            "versions": list(versions),
        }
    ]


@pytest.mark.parametrize(
    "case", json.loads((ROOT / "contracts/rules.json").read_text()), ids=lambda c: json.dumps(c[0])
)
def test_contract_rules(case):
    given, impact, priority = case
    if given.get("followingOnly"):
        found = "none"
    else:
        found = assess(
            given["version"],
            "Linux",
            rows(RANGE, platform="Windows" if given.get("differentPlatform") else None),
            given.get("conflict", False),
        )[0]
    level = prioritize(
        found, given.get("score", 9.4), given.get("kev", False), given.get("internet")
    )
    assert (found, level) == (impact, priority)


def verdict(version, *args, platform=None, **kwargs):
    return assess(version, platform, rows(*args, **kwargs))[0]


@pytest.mark.parametrize(
    ("version", "expected"),
    [
        ("4.2.0", "affected"),
        ("4.2.10", "excluded"),
        ("4.2", "possible"),  # could be 4.2.1 or 4.2.9
        ("4.3", "excluded"),
        ("4", "possible"),
        ("4.2.3-rc1", "possible"),
        ("4.2.03", "possible"),
        ("v4.2.1", "affected"),
        ("10.0.0", "excluded"),
        ("", "possible"),
    ],
)
def test_range_boundaries(version, expected):
    assert verdict(version, RANGE) == expected


def test_other_version_shapes():
    through = {"from": "0", "through": "4.2", "status": "affected", "type": "custom"}
    assert [verdict(v, through) for v in ("4.2", "4.2.1", "4.3", "1.0")] == [
        "affected",
        "possible",
        "excluded",
        "affected",
    ]
    branch = {"from": "5.0", "through": "5.4.*", "status": "affected", "type": "semver"}
    assert [verdict(v, branch) for v in ("5.4.99", "5.5.0")] == ["affected", "excluded"]
    single = {"from": "1.2.3", "status": "affected", "type": ""}
    assert [verdict(v, single) for v in ("1.2.3", "1.2.4")] == ["affected", "possible"]
    assert verdict("1.2.4", single, default="unaffected") == "excluded"
    everything = {"from": "0", "before": "*", "status": "affected", "type": "custom"}
    assert verdict("99.1", everything) == "affected"
    rpm = {"from": "0", "before": "1.2.3-4.el9", "status": "affected", "type": "rpm"}
    assert verdict("1.2.3", rpm) == "possible"
    commit = {"from": "a1b2", "before": "c3d4", "status": "affected", "type": "git"}
    assert verdict("6.1.2", commit) == "possible"
    fixed = {"from": "6.1.5", "through": "6.1.*", "status": "unaffected", "type": "semver"}
    linux = [commit, fixed]
    assert [verdict(v, *linux, default="affected") for v in ("6.1.2", "6.1.7")] == [
        "affected",
        "excluded",
    ]
    changes = {
        "from": "2.0",
        "before": "3.0",
        "status": "affected",
        "type": "custom",
        "changes": [{"at": "2.3.1", "status": "unaffected"}, {"at": "2.4", "status": "affected"}],
    }
    assert [verdict(v, changes) for v in ("2.3.0", "2.3.5", "2.4.0", "2.3")] == [
        "affected",
        "excluded",
        "affected",
        "possible",
    ]


@pytest.mark.parametrize(
    ("text", "affected", "not_affected"),
    [
        (">= 1.0.3, < 3.5.0", ("1.0.3", "1.9.1", "3.4.9"), ("1.0.2", "3.5.0")),
        ("< 2.0", ("0.1", "1.9.9"), ("2.0", "2.1")),
        (">=1.2,<=1.4.1", ("1.2.0", "1.4.1"), ("1.1", "1.4.2")),
        (">= 3.0", ("3.0", "9.1"), ("2.9",)),
    ],
)
def test_ranges_written_as_text(text, affected, not_affected):
    entry = {"from": text, "status": "affected", "type": ""}
    assert {verdict(v, entry) for v in affected} == {"affected"}
    assert {verdict(v, entry) for v in not_affected} == {"excluded"}


def test_unclear_text_is_no_range():
    single = {"from": "= 1.2.3", "status": "affected", "type": ""}
    assert [verdict(v, single) for v in ("1.2.3", "1.2.4")] == ["affected", "possible"]
    for text in ("> 1.0", ">= 1.0 < 2.0", "= 1.0, < 2.0", "< 2.0-beta.1", "< 2.0, < 3.0", ",", ""):
        assert verdict("1.5", {"from": text, "status": "affected", "type": ""}) == "possible", text


def test_sources_and_platforms():
    both = rows(RANGE) + rows(RANGE | {"before": "4.2.1"}, source="adp:y")
    assert assess("4.2.0", None, both)[0] == "affected"
    assert assess("4.2.2", None, both)[:2] == ("possible", ["source"])
    windows = {"platform": "Windows 11"}
    assert assess("4.2.1", None, rows(RANGE, **windows))[:2] == ("possible", ["platform"])
    assert assess("4.2.1", "macOS 15", rows(RANGE, **windows))[0] == "excluded"
    assert assess("4.2.1", "Windows 10", rows(RANGE, **windows))[0] == "possible"
    assert assess("4.2.1", "windows 11", rows(RANGE, **windows))[0] == "affected"


def test_text_helpers():
    assert fold("İSTANBUL ışık Güvenlik") == "istanbul isik guvenlik"
    assert parse("1.2.3.4") == (1, 2, 3, 4)
    assert len({slug("C"), slug("C++"), slug("C#"), slug("中文"), slug("日本")}) == 5
    assert slug("Apache Log4j2") == slug("apache  log4j2") == "apache-log4j2"


def test_quiet_hours_cross_midnight():
    prefs = {"quiet_start": "22:00", "quiet_end": "07:00", "timezone": "Europe/Istanbul"}

    def at(text):
        return datetime.fromisoformat(text + "+00:00")

    assert quiet_until(at("2026-01-01T18:59"), prefs) is None
    assert quiet_until(at("2026-01-01T19:00"), prefs) == at("2026-01-02T04:00")
    assert quiet_until(at("2026-01-02T03:59"), prefs) == at("2026-01-02T04:00")
    assert quiet_until(at("2026-01-02T04:00"), prefs) is None
    assert quiet_until(at("2026-01-02T04:00"), prefs | {"quiet_end": None}) is None
    assert digest_at(at("2026-01-02T05:00"), prefs) == at("2026-01-02T06:00")
    assert digest_at(at("2026-01-02T06:00"), prefs) == at("2026-01-03T06:00")
    late = prefs | {"quiet_end": "10:30"}
    assert digest_at(at("2026-01-02T05:00"), late) == at("2026-01-02T07:30")
