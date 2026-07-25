# -*- coding: utf-8 -*-
"""Phone-number normalization helpers."""

import re


_CHINA_MOBILE_RE = re.compile(r"^1[3-9]\d{9}$")


def normalize_phone_number(value: object) -> str:
    """Normalize a SIM-reported Chinese mobile number without altering other numbers.

    Some China Telecom SIMs expose an extra trailing BCD/status digit through
    ``mobile.number()``.  For an international-format Chinese mobile number,
    keep the first valid 11-digit mobile number and discard that suffix.
    """
    raw = str(value or "").strip()
    if not raw:
        return ""

    compact = re.sub(r"[\s()\-]", "", raw)
    local = ""
    has_china_prefix = False

    if compact.startswith("+86"):
        local = compact[3:]
        has_china_prefix = True
    elif compact.startswith("0086"):
        local = compact[4:]
        has_china_prefix = True
    elif compact.startswith("86") and len(compact) >= 13:
        local = compact[2:]
        has_china_prefix = True
    elif _CHINA_MOBILE_RE.fullmatch(compact):
        return compact

    if has_china_prefix and len(local) >= 11:
        candidate = local[:11]
        if _CHINA_MOBILE_RE.fullmatch(candidate):
            return f"+86{candidate}"

    return raw
