"""Pure decisions. contracts/rules.json is the acceptance table for this module."""

import re
import unicodedata
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

RULE_VERSION = "2"
LEVELS = {"info": 0, "review": 1, "check": 2, "high": 3, "urgent": 4}
NAMES = {v: k for k, v in LEVELS.items()}
# Only these CVE versionType values are compared as dotted numbers.
COMPARABLE = {"", "semver", "custom", "python", "maven", "npm", "nuget", "generic", "n/a"}
OPAQUE = {"git", "original_commit_for_fix"}
UNKNOWN_VERSIONS = {"", "unknown", "bilinmiyor", "bilinmeyen", "?", "-"}
FAMILIES = {
    "windows": r"\b(windows|win32|win64)\b",
    "macos": r"\b(macos|mac os|os x|osx)\b",
    "ios": r"\b(ios|ipados|iphone)\b",
    "android": r"\bandroid\b",
    "linux": r"\b(linux|ubuntu|debian|rhel|centos|fedora|suse)\b",
}


def fold(text: str) -> str:
    """Case, accent and Turkish dotless i insensitive form used by search."""
    text = unicodedata.normalize("NFKD", text.replace("ı", "i").replace("İ", "i"))
    return " ".join("".join(c for c in text if not unicodedata.combining(c)).casefold().split())


_NUMBER = r"(?:0|[1-9]\d{0,17})"
_VERSION = re.compile(rf"v?({_NUMBER}(?:\.{_NUMBER}){{0,5}})(p[1-9]\d?|z?[a-z])?")
_PORTABLE = re.compile(r"\dp\d")
# 1:9.6p1-3ubuntu13 and 10.6.12-MariaDB: the part before the packager's own.
_PACKAGED = re.compile(
    r"(?:\d+:)?(v?\d+(?:\.\d+)*(?:p\d+|[a-z])?)[-+~].*(?:ubuntu|debian|deb\d|el\d|fc\d|mariadb).*",
    re.I,
)


def parse(version: str | None) -> tuple[float, ...] | None:
    """Comparable parts. The letter of 1.1.1k and the p1 of 9.6p1 add a part between 0 and 1,
    which is above the plain version and below the next number."""
    found = _VERSION.fullmatch(version.strip()) if version else None
    if not found:
        return None
    parts, suffix = tuple(int(x) for x in found[1].split(".")), found[2]
    if not suffix:
        return parts
    if len(suffix) > 1 and suffix[0] == "p":
        return (*parts, int(suffix[1:]) / 100) if len(parts) > 1 else None
    if len(parts) < 3:
        return None  # 7x is a wildcard, not a release
    return (*parts, sum((ord(c) - 96) / 100 ** (i + 1) for i, c in enumerate(suffix)))


def upstream(version: str) -> str:
    """The version of the original project inside the version of a Linux package."""
    version = version.strip()
    if "mariadb" in version.lower():
        version = version.removeprefix("5.5.5-")  # MariaDB greets old MySQL clients with it
    found = _PACKAGED.fullmatch(version)
    return found[1] if found else version


def unknown(version: str | None) -> bool:
    return version is None or version.strip().casefold() in UNKNOWN_VERSIONS


def _key(parts: tuple[float, ...]) -> tuple[float, ...]:
    """4.2 and 4.2.0 are the same point."""
    end = len(parts)
    while end and parts[end - 1] == 0:
        end -= 1
    return parts[:end]


def _bound(text: str) -> tuple[float, ...] | None | str:
    """A parsed bound, "*" for no upper limit, or None when it cannot be compared."""
    text = text.strip()
    if text in ("*", "unspecified"):
        return "*"
    return parse(text)


# GitHub's advisories put a whole range into the version field: ">= 1.0.3, < 3.5.0".
_WRITTEN = re.compile(r"\s*(?:(>=|=)\s*([^\s,<>=]+))?\s*(,)?\s*(?:(<=?)\s*([^\s,<>=]+))?\s*")


def _written(raw: dict) -> dict:
    """An entry with its written range as limits, or the entry itself when it has none."""
    if "before" in raw or "through" in raw:
        return raw
    found = _WRITTEN.fullmatch(raw["from"])
    if not found:
        return raw
    low, start, comma, high, end = found.groups()
    # Exactly one of the two sides, or both around a comma.
    if bool(comma) != bool(low and high) or not (low or high) or (low == "=" and high):
        return raw
    if low == "=":
        return raw | {"from": start}
    limit = {"through" if high == "<=" else "before": end or "*"}
    return raw | {"from": start or "0"} | limit


class _Entry:
    """One CVE JSON version entry, or None fields when it cannot be evaluated."""

    def __init__(self, raw: dict):
        raw = _written(raw)
        self.affected = raw["status"] == "affected"
        self.unknown = raw["status"] == "unknown"
        self.ok = raw.get("type", "").casefold() in COMPARABLE
        self.changes: list[tuple[tuple[float, ...], str]] = []
        self.inclusive = "through" in raw
        end = raw.get("before", raw.get("through"))
        self.single = end is None
        start = raw["from"].strip()
        if not self.single and (branch := re.fullmatch(r"(.+)\.[*xX]", start)):
            start = branch[1]  # From 8.1.* means from the first 8.1 release.
        self.start = (
            ()
            if start in ("", "0", "*", "unspecified", "n/a") and not self.single
            else parse(start)
        )
        self.end: tuple[float, ...] | None | str = None
        if self.single and start == "*":
            self.single, self.start, self.end = False, (), "*"
        elif not self.single:
            wildcard = re.fullmatch(r"(.+)\.\*", end.strip())
            if wildcard and self.inclusive and (base := parse(wildcard[1])):
                # Through 5.4.* means every 5.4 release.
                self.end, self.inclusive = (*base[:-1], base[-1] + 1), False
            else:
                self.end = _bound(end)
        if self.start is None or (not self.single and self.end is None):
            self.ok = False
        for change in raw.get("changes", []):
            at = parse(change["at"])
            if at is None:
                self.ok = False
            else:
                self.changes.append((_key(at), change["status"]))
        self.changes.sort()

    def points(self, precision: int) -> list[tuple[float, ...]]:
        """Versions where the status can change, for a user version of the given length."""
        out = [self.start or ()]
        if isinstance(self.end, tuple):
            out.append(self.end)
            if self.inclusive and len(self.end) > precision:
                out.append((*self.end, 1))
        return out + [at for at, _ in self.changes]

    def at(self, point: tuple[float, ...]) -> str | None:
        """Status at a version, or None when the entry does not cover it."""
        key = _key(point)
        if self.single:
            if key != _key(self.start):
                return None
        else:
            if key < _key(self.start):
                return None
            if self.end != "*":
                end = _key(self.end)
                if self.inclusive:
                    if key > end:
                        # "Through 4.2" leaves 4.2.1 open to interpretation.
                        return (
                            "unknown"
                            if len(point) > len(self.end) and point[: len(self.end)] == self.end
                            else None
                        )
                elif key >= end:
                    return None
        status = "unknown" if self.unknown else "affected" if self.affected else "unaffected"
        for at, changed in self.changes:
            if key >= at:
                status = changed
        return status

    def fix(self, key: tuple[float, ...]) -> bool:
        """Whether the source states a fix for this range that the later version `key` has."""
        reached = [status for at, status in self.changes if at <= key]
        return reached[-1] == "unaffected" if reached else not (self.single or self.inclusive)


def _entries(row: dict) -> list[dict]:
    return [e for e in row["versions"] if e.get("type", "").casefold() not in OPAQUE]


def _contradicts(row: dict) -> bool:
    """Affected by default and nothing but affected ranges that end somewhere.

    Such ranges say nothing if every other version is affected as well, so the default is
    not taken at its word. An "unaffected" entry or a list of single versions is no such case.
    """
    entries = _entries(row)
    return (
        row.get("default_status") == "affected"
        and all(e["status"] == "affected" for e in entries)
        and any("before" in e or "through" in e for e in map(_written, entries))
    )


def _outside(point: tuple[float, ...], ranges: list[_Entry]) -> str:
    """Status of a version that no range of a contradicting record covers.

    Only a stated fix clears it: one in its own branch, or one below it with no later range.
    """
    key = _key(point)
    if any(e.at(point) for e in ranges):
        return "unaffected"  # The row with that range decides.
    below = [
        e
        for e in ranges
        if isinstance(end := e.start if e.single else e.end, tuple) and _key(end) <= key
    ]
    if not below:
        return "unlisted"
    last = max(below, key=lambda e: _key(e.start if e.single else e.end))
    end = last.start if last.single else last.end
    branch = len(end) > 1 and point[: len(end) - 1] == end[:-1]
    newest = not any(_key(e.start) > key for e in ranges)
    return "unaffected" if last.fix(key) and (branch or newest) else "unlisted"


def _row_status(version: str, row: dict, ranges: list[_Entry]) -> tuple[str, str]:
    """(affected | unaffected | unknown, reason code) for one coverage row.

    ranges holds what the same source lists for the product in contradicting rows.
    """
    entries = _entries(row)
    default = row.get("default_status")
    if row["versions"] and not entries:
        return "unknown", "format"
    user = parse(version)
    if user is None:
        return "unknown", "format"
    if _PORTABLE.search(version) and not _PORTABLE.search(
        " ".join(str(x) for e in entries for x in (e["from"], e.get("before"), e.get("through")))
    ):
        # Most sources write OpenSSH 9.6 and mean 9.6p1, its release for other systems.
        user = user[:-1]
    parsed = [_Entry(e) for e in entries]
    if not parsed:
        return (default or "unknown"), "in_range" if default == "affected" else "unlisted"
    if not all(e.ok for e in parsed):
        return "unknown", "format"
    points = [user]
    # "4.2" may be any 4.2.x, so every boundary inside it has to agree.
    points += [
        p
        for e in parsed
        for p in e.points(len(user))
        if len(p) > len(user) and p[: len(user)] == user
    ]
    contradicts = _contradicts(row)
    seen = set()
    for point in points:
        found = [s for e in parsed if (s := e.at(point))]
        if found:
            # A narrower entry overrides, so mixed answers are not a certain verdict.
            seen.add(found[0] if len(set(found)) == 1 else "unknown")
        elif contradicts:
            seen.add(_outside(point, ranges))
        elif default:
            seen.add(default)
        elif any(e.single and e.affected for e in parsed):
            seen.add("unlisted")
        else:
            seen.add("unaffected")
    if seen == {"affected"}:
        return "affected", "in_range"
    if seen == {"unaffected"}:
        return "unaffected", "out_of_range"
    if seen == {"unlisted"}:
        return "unknown", "unlisted"
    return "unknown", "ambiguous"


def _platform(installed: str | None, target: str | None) -> str:
    """same, different or unknown."""
    if not target:
        return "same"
    if not installed or not installed.strip():
        return "unknown"
    a, b = fold(installed), fold(target)
    if a == b:
        return "same"

    def family(text: str) -> str | None:
        hits = [name for name, pattern in FAMILIES.items() if re.search(pattern, text)]
        return hits[0] if len(hits) == 1 else None

    fa, fb = family(a), family(b)
    if fa and fb and fa != fb:
        return "different"
    return "same" if fa and b == fa else "unknown"


def assess(version: str | None, platform: str | None, rows: list[dict], conflict: bool = False):
    """Returns (impact, missing codes, reason codes) for one installation and one CVE."""
    if not rows:
        return "none", [], []
    if conflict:
        return "possible", ["source"], ["conflict"]
    sources: dict[str, set[str]] = {}
    # CISA writes one row per branch, so a fix has to be looked up across the rows of a source.
    ranges: dict[tuple, list[_Entry]] = {}
    for row in rows:
        if _contradicts(row):
            parsed = [_Entry(e) for e in _entries(row)]
            if all(e.ok for e in parsed):
                ranges.setdefault((row["source_id"], row.get("platform")), []).extend(parsed)
    missing: set[str] = set()
    reasons: set[str] = set()
    for row in rows:
        verdicts = sources.setdefault(row["source_id"], set())
        fit = _platform(platform, row.get("platform"))
        if fit == "different":
            verdicts.add("excluded")
            reasons.add("platform")
            continue
        if unknown(version):
            verdicts.add("possible")
            missing.add("version")
            continue
        status, reason = _row_status(
            version, row, ranges.get((row["source_id"], row.get("platform")), [])
        )
        if status == "unaffected":
            verdicts.add("excluded")
            reasons.add(reason)
        elif status == "affected" and fit == "same":
            verdicts.add("affected")
            reasons.add(reason)
        else:
            verdicts.add("possible")
            if status == "affected":
                missing.add("platform")
            else:
                missing.add("version" if reason == "ambiguous" else "source")
                reasons.add(reason)
    merged = {
        "affected" if "affected" in v else "possible" if "possible" in v else "excluded"
        for v in sources.values()
    }
    if {"affected", "excluded"} <= merged:
        return "possible", ["source"], ["conflict"]
    if "affected" in merged:
        return "affected", [], ["in_range"]
    if "possible" in merged:
        return "possible", sorted(missing), sorted(reasons - {"out_of_range", "platform"})
    return "excluded", [], sorted(reasons)


def prioritize(
    impact: str,
    score: float | None,
    exploited: bool,
    internet: bool | None = False,
    critical: bool | None = False,
) -> str:
    points = -1 if score is None else float(score)
    if impact == "affected":
        if exploited or (points >= 9 and (internet or critical)):
            return "urgent"
        return "high" if points >= 7 or critical else "review"
    if impact == "possible":
        return "check" if exploited or points >= 9 else "review"
    return "info"


def qualifies(score, threshold) -> bool:
    return score is not None and threshold is not None and float(score) >= float(threshold)


def _minutes(clock: str) -> int:
    return int(clock[:2]) * 60 + int(clock[3:])


def quiet_until(at: datetime, prefs: dict) -> datetime | None:
    """End of the quiet period containing `at`, or None outside quiet hours."""
    if not prefs["quiet_start"] or not prefs["quiet_end"]:
        return None
    start, end = _minutes(prefs["quiet_start"]), _minutes(prefs["quiet_end"])
    if start == end:
        return None
    zone = ZoneInfo(prefs["timezone"])
    local = at.astimezone(zone)
    minute = local.hour * 60 + local.minute
    inside = minute >= start or minute < end if start > end else start <= minute < end
    if not inside:
        return None
    day = local.date() + timedelta(days=1 if minute >= end else 0)
    until = datetime(day.year, day.month, day.day, end // 60, end % 60, tzinfo=zone)
    return max(until.astimezone(at.tzinfo), at + timedelta(seconds=1))


DIGEST_HOUR = 9


def digest_at(at: datetime, prefs: dict) -> datetime:
    """Next daily summary, moved out of quiet hours when they overlap."""
    zone = ZoneInfo(prefs["timezone"])
    local = at.astimezone(zone)
    day = local.date() + timedelta(days=1 if local.hour >= DIGEST_HOUR else 0)
    due = datetime(day.year, day.month, day.day, DIGEST_HOUR, tzinfo=zone).astimezone(at.tzinfo)
    return quiet_until(due, prefs) or due


def delivery(prefs: dict, alert: dict, cve: dict, context: dict, at: datetime):
    """Returns ("off" | "now" | "digest", due time). Mirrors delivery() in apps/mobile/demo.ts.

    context has `watched` (solution is tracked) and `unverified` (an active installation
    with an unknown version still needs checking).
    """
    if prefs["mode"] == "off" or cve["status"] == "withdrawn":
        return "off", None
    event = alert["event"]
    exploitation = prefs["exploitation"] and alert["exploited"] and cve["exploited"]
    general = (
        event != "patch" and alert["general"] and qualifies(cve["max_score"], prefs["general_min"])
    )
    verify = (
        event == "check"
        and alert["verify"]
        and prefs["verify_critical"]
        and context["unverified"]
        and qualifies(cve["max_score"], 9)
    )
    if (
        event == "exploited"
        and not exploitation
        or event == "general"
        and not (general or exploitation)
    ):
        return "off", None
    if not (exploitation or general or verify):
        if event == "patch":
            allowed = context["watched"] and prefs["solutions"]
        else:
            allowed = {
                "urgent": event == "urgent",
                "important": event in ("urgent", "high"),
            }.get(prefs["mode"], True)
        if not allowed:
            return "off", None
    if prefs["mode"] == "digest":
        return "digest", digest_at(at, prefs)
    if prefs["bypass"] and event == "urgent":
        return "now", at
    return "now", quiet_until(at, prefs) or at
