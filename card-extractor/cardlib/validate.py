"""Step 6: self-check pass. Flags values that look like misreads so a human looks at them
instead of the row being exported silently as if it were correct."""
from __future__ import annotations

import re

# An extension is "<word> digits": ext 12, x45, loc. 330, local 200, to 12, #12, 分機5222 ...
_EXT = re.compile(
    r"(?i)(?:(?<![a-z])(?:ext|extn|extension|x|loc|local|to)[.:]?\s*|#\s*|分機|分机|內線|内线|轉|转)\s*\d+")
# Line tags that are printed next to a number: (DL), D.L., (TL), direct line ...
_LINE_TAG = re.compile(r"(?i)\(?(?<![a-z])(?:d\.?l\.?|t\.?l\.?|direct\s+line|trunk\s+line)(?![a-z])\)?")
_LETTER = re.compile(r"[^\W\d_]")          # any unicode letter
_NUMBER_FIELDS = (("mobile", "Mobile"), ("phone", "Phone"), ("fax", "Fax"))
# several numbers in one cell: "a | b", "a, b", "a; b", "a / b" (a slash with spaces; "xxx-0671/80" is one number)
_NUMBER_SPLIT = re.compile(r"\s*(?:\||;|,|\s/\s)\s*")


def _segments(value: str):
    return [s.strip() for s in value.split("|") if s.strip()]


def _number_segments(value: str):
    return [s.strip() for s in _NUMBER_SPLIT.split(value) if s.strip()]


def check_number(label: str, value: str) -> list[str]:
    issues = []
    for seg in _number_segments(value):
        core = _LINE_TAG.sub("", _EXT.sub("", seg))   # "ext. 123", "local 200", "(DL)" are legitimate letters
        if not any(ch.isdigit() for ch in core) and not _LETTER.search(core) and "?" not in core:
            continue                       # nothing but an extension / line tag left over after a split
        if _LETTER.search(core):
            issues.append(f"{label} contains letters: {seg!r}")
        if "?" in seg:
            issues.append(f"{label} has an unreadable character: {seg!r}")
        digits = sum(ch.isdigit() for ch in core)
        if digits < 5:
            issues.append(f"{label} has too few digits ({digits}): {seg!r}")
        elif digits > 17:
            issues.append(f"{label} has too many digits ({digits}): {seg!r}")
    return issues


def check_email(value: str) -> list[str]:
    issues = []
    for seg in _segments(value):
        if "@" not in seg:
            issues.append(f"Email has no '@': {seg!r}")
            continue
        local, _, domain = seg.rpartition("@")
        if " " in seg:
            issues.append(f"Email contains a space: {seg!r}")
        if seg.count("@") > 1:
            issues.append(f"Email has more than one '@': {seg!r}")
        if not local or "." not in domain or domain.startswith(".") or domain.endswith("."):
            issues.append(f"Email looks malformed: {seg!r}")
        if "?" in seg:
            issues.append(f"Email has an unreadable character: {seg!r}")
    return issues


def check_website(value: str) -> list[str]:
    issues = []
    for seg in _segments(value):
        if " " in seg or "." not in seg:
            issues.append(f"Website looks malformed: {seg!r}")
    return issues


def validate_row(row: dict) -> list[str]:
    """Return a list of human-readable problems for one extracted card (empty = looks fine)."""
    issues: list[str] = []
    issues += check_email(row.get("email", ""))
    for key, label in _NUMBER_FIELDS:
        issues += check_number(label, row.get(key, ""))
    issues += check_website(row.get("website", ""))

    contact_keys = ("name", "company", "email", "mobile", "phone", "fax", "website", "address", "title")
    if not any(row.get(k, "").strip() for k in contact_keys):
        if not row.get("qr", "").strip():
            issues.append("No text was extracted from this card; check the crop")
    elif not row.get("name", "").strip() and not row.get("company", "").strip():
        issues.append("Neither Name nor Company was extracted")
    return issues
