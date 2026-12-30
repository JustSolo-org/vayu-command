"""Laptop-side historical backfill and training-panel construction.

The hourly job only keeps short windows in Supabase. Long history lives on the developer's
machine as Parquet (source of truth) + DuckDB (query engine). Backfill uses Open-Meteo's
historical weather and air-quality archives (CAMS reanalysis) for the same 40 cities.

Known limitation, stated explicitly in the architecture docs: historical forecast vintages are
not available on the free tier, so the target-time weather columns (``*_fcst``) are a *perfect
forecast proxy* taken from the archive at the valid time. The model still never sees future
PM2.5, but it sees better target-weather information than an operational forecaster would.
"""

from __future__ import annotations

import logging
import os
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import duckdb
import httpx
import pandas as pd

from vayu.cities import CITIES, City
from vayu.clients.http import request_with_retry
from vayu.clients.open_meteo import (
    AIR_FIELD_MAP,
    AIR_URL,
    AIR_VARIABLES,
)
from vayu.features import FORECAST_WEATHER
from vayu.validate import clean_series

log = logging.getLogger(__name__)

WEATHER_ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
ARCHIVE_FIELDS = (
    "pm25",
    "pm10",
    "no2",
    "so2",
    "o3",
    "co",
    "temp",
    "rh",
    "wind_speed",
    "wind_dir",
    "rain",
    "pressure",
)
AIR_FIELDS = ("pm25", "pm10", "no2", "so2", "o3", "co")
WEATHER_INTERNAL_MAP = {
    "temperature_2m": "temp",
    "relative_humidity_2m": "rh",
    "wind_speed_10m": "wind_speed",
    "wind_direction_10m": "wind_dir",
    "precipitation": "rain",
    "surface_pressure": "pressure",
}
WEATHER_ARCHIVE_VARIABLES = tuple(WEATHER_INTERNAL_MAP)  # same upstream names as forecast API


def chunk_date_ranges(start: date, end: date, *, chunk_days: int = 120) -> list[tuple[date, date]]:
    """Split [start, end] into inclusive request windows (Open-Meteo limits response duration)."""
    if end < start:
        raise ValueError("end must be on/after start")
    windows: list[tuple[date, date]] = []
    cursor = start
    while cursor <= end:
        chunk_end = min(end, cursor + timedelta(days=chunk_days - 1))
        windows.append((cursor, chunk_end))
        cursor = chunk_end + timedelta(days=1)
    return windows


def default_backfill_range(
    today: date | None = None, *, days: int = 365, lag_days: int = 5
) -> tuple[date, date]:
    """Archive endpoints lag real time; stop a few days short to avoid empty tails."""
    today = today or datetime.now(timezone.utc).date()
    end = today - timedelta(days=lag_days)
    start = end - timedelta(days=days - 1)
    return start, end


def _hourly_frame(
    payload: dict[str, Any], upstream_map: dict[str, str], fields: Iterable[str]
) -> pd.DataFrame:
    hourly = payload.get("hourly")
    if not isinstance(hourly, dict) or "time" not in hourly:
        raise ValueError("Archive payload missing hourly.time")
    times = pd.to_datetime(hourly["time"], utc=True)
    data: dict[str, Any] = {"ts": times}
    for upstream, internal in upstream_map.items():
        if internal not in fields:
            continue
        raw = hourly.get(upstream)
        if raw is None:
            raw = [None] * len(times)
        # The archive uses "rh" for the model panel; validation registers it as "humidity".
        validate_as = "humidity" if internal == "rh" else internal
        cleaned, _issues = clean_series(validate_as, list(raw))
        data[internal] = cleaned
    return pd.DataFrame(data)


def fetch_archive_air(
    client: httpx.Client, city: City, start: date, end: date, *, chunk_days: int = 120
) -> pd.DataFrame:
    frames: list[pd.DataFrame] = []
    for chunk_start, chunk_end in chunk_date_ranges(start, end, chunk_days=chunk_days):
        response = request_with_retry(
            client,
            "GET",
            AIR_URL,
            params={
                "latitude": city.lat,
                "longitude": city.lon,
                "start_date": chunk_start.isoformat(),
                "end_date": chunk_end.isoformat(),
                "hourly": ",".join(AIR_VARIABLES),
                "timezone": "UTC",
            },
        )
        frames.append(_hourly_frame(response.json(), AIR_FIELD_MAP, AIR_FIELDS))
    return pd.concat(frames, ignore_index=True).drop_duplicates("ts", keep="last")


def fetch_archive_weather(
    client: httpx.Client, city: City, start: date, end: date, *, chunk_days: int = 120
) -> pd.DataFrame:
    frames: list[pd.DataFrame] = []
    for chunk_start, chunk_end in chunk_date_ranges(start, end, chunk_days=chunk_days):
        response = request_with_retry(
            client,
            "GET",
            WEATHER_ARCHIVE_URL,
            params={
                "latitude": city.lat,
                "longitude": city.lon,
                "start_date": chunk_start.isoformat(),
                "end_date": chunk_end.isoformat(),
                "hourly": ",".join(WEATHER_ARCHIVE_VARIABLES),
                "timezone": "UTC",
                "wind_speed_unit": "ms",
            },
        )
        frames.append(_hourly_frame(response.json(), WEATHER_INTERNAL_MAP, ARCHIVE_FIELDS))
    return pd.concat(frames, ignore_index=True).drop_duplicates("ts", keep="last")


def fetch_archive_city(
    client: httpx.Client, city: City, start: date, end: date, *, chunk_days: int = 120
) -> pd.DataFrame:
    weather = fetch_archive_weather(client, city, start, end, chunk_days=chunk_days)
    air = fetch_archive_air(client, city, start, end, chunk_days=chunk_days)
    merged = weather.merge(air, on="ts", how="outer", suffixes=("", "_air"))
    # Outer merge can duplicate a column name only if both sources carry it; they do not.
    merged["city_id"] = city.id
    ordered = ["city_id", "ts", *ARCHIVE_FIELDS]
    for column in ordered:
        if column not in merged.columns:
            merged[column] = None
    merged = merged[ordered].sort_values("ts").reset_index(drop=True)
    return merged


@dataclass(frozen=True)
class BackfillSummary:
    cities: int
    skipped: int
    failed: int
    rows: int
    start: str
    end: str


def archive_file(archive_dir: Path, city_id: str) -> Path:
    return archive_dir / f"city_{city_id}.parquet"


def backfill_archive(
    *,
    archive_dir: str | Path,
    start: date | None = None,
    end: date | None = None,
    cities: Iterable[City] | None = None,
    max_workers: int = 4,
    force: bool = False,
) -> BackfillSummary:
    """Download per-city Parquet shards. Existing shards are skipped unless ``force``."""
    archive_dir = Path(archive_dir)
    archive_dir.mkdir(parents=True, exist_ok=True)
    if start is None or end is None:
        default_start, default_end = default_backfill_range()
        start = start or default_start
        end = end or default_end
    city_list = list(cities or CITIES)
    todo = [c for c in city_list if force or not archive_file(archive_dir, c.id).exists()]
    failures: list[str] = []

    def _one(city: City) -> tuple[str, int]:
        with httpx.Client(timeout=90.0, headers={"User-Agent": "vayu-command/0.1"}) as client:
            frame = fetch_archive_city(client, city, start, end)
        target = archive_file(archive_dir, city.id)
        tmp = target.with_suffix(".parquet.tmp")
        frame.to_parquet(tmp, index=False)
        os.replace(tmp, target)
        return city.id, len(frame)

    rows = 0
    if todo:
        with ThreadPoolExecutor(max_workers=max_workers) as pool:
            futures = {pool.submit(_one, city): city for city in todo}
            for future in as_completed(futures):
                city = futures[future]
                try:
                    city_id, count = future.result()
                    rows += count
                    log.info("Archived %s: %d hourly rows", city_id, count)
                except Exception as exc:  # keep the rest of the batch usable
                    failures.append(f"{city.id}: {exc}")
                    log.warning("Backfill failed for %s: %s", city.id, exc)
    else:
        # Even when no downloads are needed, report existing row counts for the period.
        for city in city_list:
            path = archive_file(archive_dir, city.id)
            if path.exists():
                rows += len(pd.read_parquet(path, columns=["ts"]))
    if failures:
        log.warning("%d city backfills failed: %s", len(failures), "; ".join(failures))
    return BackfillSummary(
        cities=len(city_list),
        skipped=len(city_list) - len(todo),
        failed=len(failures),
        rows=rows,
        start=start.isoformat(),
        end=end.isoformat(),
    )


def build_training_panel(
    archive_dir: str | Path,
    *,
    panel_path: str | Path | None = None,
    duckdb_path: str | Path | None = None,
) -> int:
    """Combine archive shards into the training panel with forecast-weather proxy columns.

    Returns the number of rows written. Parquet stays the source of truth; DuckDB gets views
    over it so the model notebook can explore with SQL without another copy.
    """
    archive_dir = Path(archive_dir)
    panel_path = Path(panel_path) if panel_path else archive_dir / "training_panel.parquet"
    duckdb_path = Path(duckdb_path) if duckdb_path else archive_dir / "vayu_archive.duckdb"
    files = sorted(archive_dir.glob("city_*.parquet"))
    if not files:
        raise FileNotFoundError(
            f"No city_*.parquet shards in {archive_dir}; run `vayu backfill` first"
        )
    frames: list[pd.DataFrame] = []
    for path in files:
        frame = pd.read_parquet(path)
        frame["ts"] = pd.to_datetime(frame["ts"], utc=True)
        # Perfect-forecast proxy: weather observed/reanalysed at the valid time stands in for
        # the forecast that would have been available at issue time. Documented limitation.
        for column in FORECAST_WEATHER:
            frame[f"{column}_fcst"] = frame[column]
        frames.append(frame)
    panel = (
        pd.concat(frames, ignore_index=True)
        .sort_values(["ts", "city_id"])
        .drop_duplicates(["city_id", "ts"], keep="last")
        .reset_index(drop=True)
    )
    panel_path.parent.mkdir(parents=True, exist_ok=True)
    panel.to_parquet(panel_path, index=False)

    con = duckdb.connect(str(duckdb_path))
    try:
        con.execute(
            f"CREATE OR REPLACE VIEW archive_observations AS "
            f"SELECT * FROM read_parquet('{(archive_dir / 'city_*.parquet').as_posix()}')"
        )
        con.execute(
            f"CREATE OR REPLACE VIEW training_panel AS "
            f"SELECT * FROM read_parquet('{panel_path.as_posix()}')"
        )
    finally:
        con.close()
    return len(panel)
