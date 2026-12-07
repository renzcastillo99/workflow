"""Deterministic clean-up of what the model returned. It only re-files or re-joins text that is already
there: nothing is invented, corrected or dropped (values keep their exact characters)."""
from __future__ import annotations

import re

from .validate import _EXT

_WRAP = re.compile(r"[ \t]*[\r\n]+[ \t]*")
_ADDRESS_LABEL = re.compile(r"(?i)^\s*(?:address|addr|add)\s*[:.]\s*")
_ONE_LINE = ("name", "title", "company")                       # a wrapped line is not a new value
_LISTS = ("email", "website", "mobile", "phone", "fax")        # a new line is another value
SEP = " | "


def _segments(value: str) -> list[str]:
    return [s.strip() for s in value.split("|") if s.strip()]


def looks_mobile(number: str) -> bool:
    """Philippine (+63 9xx / 09xx) and Taiwanese (+886 9xx / 09xx) mobile numbers. Landlines never start
    this way (Metro Manila is 02, Taipei 02), so a number like this is a mobile wherever it was printed."""
    d = re.sub(r"\D", "", _EXT.sub("", number))
    if d.startswith("630"):                                    # "+63 (0)917 ..." keeps the trunk zero
        d = "63" + d[3:]
    return ((d.startswith("639") and len(d) == 12) or (d.startswith("8869") and len(d) == 12)
            or (d.startswith("09") and len(d) in (10, 11)))


def tidy_fields(fields: dict) -> dict:
    f = dict(fields)
    for key in _ONE_LINE:
        f[key] = _WRAP.sub(" ", f.get(key, "")).strip()
    for key in _LISTS:
        f[key] = _WRAP.sub(SEP, f.get(key, "")).strip()

    lines = [ln.strip() for ln in re.split(r"[\r\n]+", f.get("address", "")) if ln.strip()]
    if lines:
        lines[0] = _ADDRESS_LABEL.sub("", lines[0]).strip()
    f["address"] = "\n".join(ln for ln in lines if ln)

    phones = _segments(f["phone"])
    moved = [p for p in phones if looks_mobile(p)]
    if moved:
        mobiles = _segments(f["mobile"])
        mobiles += [p for p in moved if p not in mobiles]
        f["mobile"] = SEP.join(mobiles)
        f["phone"] = SEP.join(p for p in phones if p not in moved)
    return f
