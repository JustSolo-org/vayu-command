"""NASA FIRMS VIIRS fire-detection adapter.

Two access paths share one parser:
- production: area API with ``FIRMS_MAP_KEY`` for the last N days;
- demo: the public 24-hour South Asia CSV feeds, which need no key.

Both return UTC timestamps. Coordinates are rounded to 4 decimals (~11 m) for the primary key.
"""

from __future__ import annotations

import csv
import io
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from vayu.clients.http import UpstreamError, request_with_retry
from vayu.validate import iso_z, normalise_confidence

PUBLIC_FEEDS = {
    "N20": "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_South_Asia_24h.csv",
    "N21": "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_South_Asia_24h.csv",
    "SNPP": "https://firms.modaps.eosdis.nasa.gov/data/active_fire/suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_South_Asia_24h.csv",
}
AREA_API = "https://firms.modaps.eosdis.nasa.gov/api/area/csv"

GLOBAL_BBOX = {"west": -180.0, "south": -90.0, "east": 180.0, "north": 90.0}
# SUOMI's global 24h CSV is header-only, so only NOAA-20 and NOAA-21 are requested.
GLOBAL_FEEDS = {
    "N20": "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv",
    "N21": "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_24h.csv",
}


def parse_firms_csv(
    text: str,
    *,
    bbox: dict[str, float],
    now: datetime | None = None,
    max_age_hours: int | None = 48,
    drop_low_confidence: bool = True,
) -> list[dict[str, Any]]:
    """Parse FIRMS CSV text into canonical fire rows. Robust to empty header-only feeds."""
    now = now or datetime.now(timezone.utc)
    reader = csv.DictReader(io.StringIO(text))
    fires: list[dict[str, Any]] = []
    seen: set[tuple[str, float, float, str]] = set()
    for row in reader:
        try:
            lat = round(float(row["latitude"]), 4)
            lon = round(float(row["longitude"]), 4)
            frp = float(row.get("frp") or 0)
        except (KeyError, TypeError, ValueError):
            continue
        if not (bbox["south"] <= lat <= bbox["north"] and bbox["west"] <= lon <= bbox["east"]):
            continue
        confidence = normalise_confidence(row.get("confidence"))
        if drop_low_confidence and confidence == "low":
            continue
        date = str(row.get("acq_date") or "").strip()
        time_raw = str(row.get("acq_time") or "0000").strip().zfill(4)
        if not date or len(time_raw) < 4:
            continue
        try:
            acquired = datetime.strptime(date + time_raw[:4], "%Y-%m-%d%H%M").replace(
                tzinfo=timezone.utc
            )
        except ValueError:
            continue
        if max_age_hours is not None and acquired < now - timedelta(hours=max_age_hours):
            continue
        satellite = str(row.get("satellite") or "UNKNOWN").strip()
        acquired_iso = iso_z(acquired)
        key = (acquired_iso, lat, lon, satellite)
        if key in seen:
            continue
        seen.add(key)
        fires.append(
            {
                "acquired_at": acquired_iso,
                "lat": lat,
                "lon": lon,
                "frp": round(max(frp, 0.0), 2),
                "confidence": confidence,
                "satellite": satellite,
            }
        )
    fires.sort(key=lambda item: item["acquired_at"])
    return fires


def fetch_public_fires_24h(
    client: httpx.Client,
    *,
    bbox: dict[str, float],
    feeds: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    """Fetch public header-only feeds without failing the run if one feed is empty."""
    feeds = feeds or PUBLIC_FEEDS
    now = datetime.now(timezone.utc)
    combined: list[dict[str, Any]] = []
    failures: list[str] = []
    for name, url in feeds.items():
        try:
            response = request_with_retry(client, "GET", url, attempts=3)
            combined.extend(parse_firms_csv(response.text, bbox=bbox, now=now))
        except UpstreamError as exc:
            failures.append(f"{name}: {exc}")
    if failures and not combined:
        raise UpstreamError("All public FIRMS feeds failed: " + "; ".join(failures))
    return _dedupe(combined)


def fetch_fires_area(
    client: httpx.Client,
    *,
    map_key: str,
    bbox: dict[str, float],
    days: int = 1,
    source: str = "VIIRS_SNPP_NRT",
) -> list[dict[str, Any]]:
    """Production FIRMS area query. ``days`` is limited by the upstream plan (1-5 here)."""
    area = f"{bbox['west']},{bbox['south']},{bbox['east']},{bbox['north']}"
    url = f"{AREA_API}/{map_key}/{source}/{area}/{max(1, min(days, 5))}"
    response = request_with_retry(client, "GET", url, attempts=4)
    if "Invalid MAP_KEY" in response.text[:200]:
        raise UpstreamError("FIRMS rejected the MAP_KEY", status=401, body=response.text[:200])
    return parse_firms_csv(
        response.text, bbox=bbox, now=datetime.now(timezone.utc), max_age_hours=None
    )


def downsample_fires(
    rows: Iterable[dict[str, Any]],
    *,
    cell_deg: float = 0.5,
    max_rows: int = 12000,
) -> list[dict[str, Any]]:
    """Keep one detection per grid cell (the strongest by FRP), capped at ``max_rows``.

    This is a display-friendly reduction for the world snapshot; the warehouse still stores
    every detection the ingest path sees. The result is deterministic and sorted by time.
    """
    best_per_cell: dict[tuple[int, int], dict[str, Any]] = {}
    for row in rows:
        key = (int(row["lat"] // cell_deg), int(row["lon"] // cell_deg))
        rank = (float(row.get("frp") or 0.0), str(row["acquired_at"]))
        current = best_per_cell.get(key)
        if current is None:
            best_per_cell[key] = row
            continue
        current_rank = (float(current.get("frp") or 0.0), str(current["acquired_at"]))
        if rank > current_rank:
            best_per_cell[key] = row
    kept = sorted(
        best_per_cell.values(),
        key=lambda item: (float(item.get("frp") or 0.0), item["acquired_at"]),
        reverse=True,
    )[:max_rows]
    kept.sort(key=lambda item: item["acquired_at"])
    return kept


def _dedupe(rows: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[tuple[str, float, float, str]] = set()
    out: list[dict[str, Any]] = []
    for row in rows:
        key = (row["acquired_at"], row["lat"], row["lon"], row["satellite"])
        if key in seen:
            continue
        seen.add(key)
        out.append(row)
    out.sort(key=lambda item: item["acquired_at"])
    return out
