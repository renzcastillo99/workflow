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


_COMPANY_END = re.compile(r"(?i)(?:\b(?:corp|corporation|inc|incorporated|ltd|limited|co|company|holdings|gmbh|pte|"
                          r"sdn|bhd|llc|plc|ag|bv|kk)\.?|\bs\.a\.)$")


def _move_company_out_of_address(f: dict) -> None:
    """A legal entity name that the model put at the start of the address ("San Miguel Holdings Corp., 20/F ...")
    belongs to Company. Only the FIRST line or the first comma-separated part, only when it holds no digit
    (a street or building has one) and ends like a company name. The text is moved, never dropped."""
    lines = [ln for ln in f["address"].split("\n") if ln.strip()]
    if not lines:
        return
    first = lines[0]
    head, sep, rest = first.partition(", ")
    for candidate, remainder in ((first, None), (head, rest if sep else None)):
        name = candidate.strip().rstrip(",").strip()
        if (name and len(name) <= 60 and not re.search(r"\d", name) and _COMPANY_END.search(name)
                and (remainder is not None or candidate is first)):
            if candidate is first:
                new_lines = lines[1:]
            else:
                new_lines = [remainder.strip()] + lines[1:]
            if not any(new_lines):
                return                                      # nothing else would be left of the address
            f["address"] = "\n".join(ln for ln in new_lines if ln)
            if name.lower() not in f["company"].lower():
                f["company"] = f["company"] + (" | " if f["company"] else "") + name
            return


def _split_emails(value: str) -> str:
    """"a@x.com/b@y.com" (printed with a slash, comma or space) is two addresses: use the " | " separator
    the rest of the app understands. Only when EVERY piece contains an "@", so a broken address such as
    "name@site.com ph" is left exactly as printed (and flagged)."""
    out = []
    for seg in _segments(value):
        parts = [p for p in re.split(r"\s*[/,;]\s*|\s+", seg) if p]
        out.extend(parts if len(parts) > 1 and all("@" in p for p in parts) else [seg])
    return SEP.join(out)


def tidy_fields(fields: dict) -> dict:
    f = dict(fields)
    for key in _ONE_LINE:
        f[key] = _WRAP.sub(" ", f.get(key, "")).strip()
    for key in _LISTS:
        f[key] = _WRAP.sub(SEP, f.get(key, "")).strip()
    f["email"] = _split_emails(f["email"])

    lines = [ln.strip() for ln in re.split(r"[\r\n]+", f.get("address", "")) if ln.strip()]
    if lines:
        lines[0] = _ADDRESS_LABEL.sub("", lines[0]).strip()
    f["address"] = "\n".join(ln for ln in lines if ln)
    _move_company_out_of_address(f)

    phones = _segments(f["phone"])
    moved = [p for p in phones if looks_mobile(p)]
    if moved:
        mobiles = _segments(f["mobile"])
        mobiles += [p for p in moved if p not in mobiles]
        f["mobile"] = SEP.join(mobiles)
        f["phone"] = SEP.join(p for p in phones if p not in moved)
    return f
