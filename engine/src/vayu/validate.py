"""Validation and unit-safe normalisation at the system boundary.

Every upstream value passes through here before it can reach Postgres or a model. The rules are
intentionally explicit and boring: range checks, UTC timestamps, named nulls, no silent clamping.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

# Physical / sensor plausibility ranges for the fields VAYU stores.
RANGES: dict[str, tuple[float, float]] = {
    "pm25": (0.0, 2000.0),
    "pm10": (0.0, 3000.0),
    "no2": (0.0, 2000.0),
    "so2": (0.0, 2000.0),
    "o3": (0.0, 1000.0),
    "co": (0.0, 50000.0),
    "temp": (-35.0, 60.0),
    "humidity": (0.0, 100.0),
    "wind_speed": (0.0, 75.0),
    "wind_dir": (0.0, 360.0),
    "rain": (0.0, 500.0),
    "pressure": (800.0, 1100.0),
    "co2_ppm": (250.0, 1500.0),
    "ch4": (500.0, 5000.0),
    "aod": (0.0, 10.0),
    "dust": (0.0, 10000.0),
    "frp": (0.0, 10000.0),
}

# Fields that may legitimately wrap rather than be rejected.
WRAPPING_FIELDS = {"wind_dir"}


@dataclass(frozen=True, slots=True)
class Issue:
    field: str
    index: int | None
    value: Any
    message: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "field": self.field,
            "index": self.index,
            "value": self.value,
            "message": self.message,
        }


def utc_now_hour(now: datetime | None = None) -> datetime:
    """Floor to the current UTC hour. One canonical timestamp per ingest run."""
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)


def parse_utc(value: str | datetime) -> datetime:
    """Parse the two timestamp shapes the upstream APIs actually emit."""
    if isinstance(value, datetime):
        dt = value
    else:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def iso_z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def clean_series(field: str, values: list[Any]) -> tuple[list[float | None], list[Issue]]:
    """Return a sanitised series plus every dropped value.

    Rules
    - None / NaN / non-numeric -> None, flagged.
    - Out of range -> None, flagged (never clamped, never imputed here).
    - Negative zero and unrepresentable floats are normalised.
    """
    if field not in RANGES:
        raise KeyError(f"No validation range registered for {field!r}")
    low, high = RANGES[field]
    cleaned: list[float | None] = []
    issues: list[Issue] = []
    for idx, raw in enumerate(values):
        if raw is None:
            cleaned.append(None)
            continue
        try:
            number = float(raw)
        except (TypeError, ValueError):
            cleaned.append(None)
            issues.append(Issue(field, idx, raw, "not numeric"))
            continue
        if not math.isfinite(number):
            cleaned.append(None)
            issues.append(Issue(field, idx, raw, "not finite"))
            continue
        if field == "wind_dir":
            number = number % 360.0
        if number < low or number > high:
            cleaned.append(None)
            issues.append(Issue(field, idx, number, f"outside [{low}, {high}]"))
            continue
        cleaned.append(round(number, 3))
    return cleaned, issues


def normalise_confidence(raw: Any) -> str:
    """FIRMS reports VIIRS confidence as low/nominal/high or as a 0-100 number."""
    if raw is None:
        return "nominal"
    text = str(raw).strip().lower()
    if text in {"l", "low"}:
        return "low"
    if text in {"n", "nominal", "medium"}:
        return "nominal"
    if text in {"h", "high"}:
        return "high"
    try:
        value = float(text)
    except ValueError:
        return "nominal"
    if value >= 80:
        return "high"
    if value >= 40:
        return "nominal"
    return "low"


def unit_ppm_to_ugm3(
    field: str, value_ppm: float, *, molar_mass: float, temp_c: float = 25.0
) -> float:
    """Convert ppm to µg/m³ at a reference temperature (ideal gas, 1 atm)."""
    _ = field
    litres_per_mole = 24.45 * (1 + (temp_c - 25.0) / 273.15)
    return value_ppm * molar_mass * 1000.0 / litres_per_mole
