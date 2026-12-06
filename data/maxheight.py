"""Розбір значень OSM-тегу maxheight у метри.

Приклади значень у OSM: "3.5", "3,5", "3.5 m", "4 m", "12'6\"", "13 ft",
"default", "none", "below_default", "physical". Нерозпізнане -> None.
"""
import re

FT = 0.3048
INCH = 0.0254

_METRIC = re.compile(r"^\s*(\d+(?:[.,]\d+)?)\s*(m|м|meters?|metres?)?\s*$", re.I)
_FEET_INCH = re.compile(r"^\s*(\d+)\s*'\s*(?:(\d+(?:\.\d+)?)\s*\"?)?\s*$")
_FEET = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*(ft|feet)\s*$", re.I)


def parse_maxheight(raw):
    """Повертає висоту в метрах (float, 2 знаки) або None, якщо значення невідоме."""
    if raw is None:
        return None
    value = str(raw).strip()
    if not value:
        return None
    # декілька значень через ";" — беремо найменше, так безпечніше
    if ";" in value:
        parsed = [parse_maxheight(v) for v in value.split(";")]
        parsed = [p for p in parsed if p is not None]
        return min(parsed) if parsed else None

    m = _METRIC.match(value)
    if m:
        h = float(m.group(1).replace(",", "."))
    else:
        m = _FEET_INCH.match(value)
        if m:
            h = int(m.group(1)) * FT + float(m.group(2) or 0) * INCH
        else:
            m = _FEET.match(value)
            if not m:
                return None  # default, none, below_default тощо
            h = float(m.group(1)) * FT

    # відсікаємо явні помилки (сантиметри, опечатки)
    if h < 1.5 or h > 8:
        return None
    return round(h, 2)
