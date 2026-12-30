"""Hourly data plane orchestration: fetch -> validate -> predict -> upsert -> record run.

The job is safe to re-run. Every warehouse write is an upsert on a natural primary key, and a
48-hour lookback heals isolated missed runs without duplicating history.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from vayu.cities import CITIES, SOUTH_ASIA_BBOX, City
from vayu.clients.firms import fetch_fires_area, fetch_public_fires_24h
from vayu.clients.open_meteo import (
    AIR_FIELD_MAP,
    WEATHER_FIELD_MAP,
    CityEnvironment,
    HourlyData,
    fetch_environment_for_cities,
)
from vayu.clients.openaq import StationReading, fetch_station_readings
from vayu.config import Settings
from vayu.db import SupabaseRepository, upsert_tables
from vayu.validate import Issue, clean_series, iso_z, parse_utc, utc_now_hour

log = logging.getLogger(__name__)

OBS_FIELDS = (
    "pm25",
    "pm10",
    "no2",
    "so2",
    "o3",
    "co",
    "temp",
    "humidity",
    "wind_speed",
    "wind_dir",
    "rain",
    "pressure",
    "co2_ppm",
    "ch4",
    "aod",
    "dust",
)
LOOKBACK_HOURS = 48

# Explicit conflict targets, matching supabase/migrations/0001_init.sql.
ON_CONFLICT = {
    "cities": "id",
    "stations": "id",
    "station_readings": "station_id,measured_at,parameter",
    "observations": "city_id,ts",
    "forecasts": "city_id,issued_at,target_ts",
    "fires": "acquired_at,lat,lon,satellite",
    "runs": "job,started_at",
}


@dataclass
class IngestSummary:
    started_at: str
    rows: dict[str, int] = field(default_factory=dict)
    issues: int = 0
    fires_seen: int = 0
    stations_seen: int = 0

    @property
    def rows_written(self) -> int:
        return sum(self.rows.values())


def _lookup(
    hourly: HourlyData, upstream_to_internal: dict[str, str]
) -> dict[datetime, dict[str, Any]]:
    times = [parse_utc(t) for t in hourly.times]
    out: dict[datetime, dict[str, Any]] = {}
    for index, ts in enumerate(times):
        row: dict[str, Any] = {}
        for upstream, internal in upstream_to_internal.items():
            values = hourly.columns.get(upstream)
            row[internal] = values[index] if values is not None and index < len(values) else None
        out[ts] = row
    return out


def assemble_window(
    env: CityEnvironment, start: datetime, end: datetime
) -> tuple[list[datetime], dict[str, list[float | None]], list[Issue]]:
    """Align weather + air columns onto an hourly UTC grid and validate each field.

    Missing timestamps stay ``None``: the warehouse records gaps honestly rather than
    interpolating them away.
    """
    if end < start:
        raise ValueError("end must be >= start")
    air = _lookup(env.air, AIR_FIELD_MAP)
    weather = _lookup(env.weather, WEATHER_FIELD_MAP)
    count = int((end - start).total_seconds() // 3600) + 1
    grid = [start + timedelta(hours=i) for i in range(count)]
    raw: dict[str, list[Any]] = {name: [] for name in OBS_FIELDS}
    for ts in grid:
        air_row = air.get(ts, {})
        weather_row = weather.get(ts, {})
        for name in OBS_FIELDS:
            raw[name].append(air_row.get(name, weather_row.get(name)))
    clean: dict[str, list[float | None]] = {}
    issues: list[Issue] = []
    for name in OBS_FIELDS:
        values, field_issues = clean_series(name, raw[name])
        clean[name] = values
        issues.extend(field_issues)
    return grid, clean, issues


def build_observation_rows(
    envs: dict[str, CityEnvironment],
    now: datetime,
    *,
    lookback_hours: int = LOOKBACK_HOURS,
) -> tuple[list[dict[str, Any]], list[Issue]]:
    start = now - timedelta(hours=lookback_hours)
    rows: list[dict[str, Any]] = []
    issues: list[Issue] = []
    for city_id, env in envs.items():
        grid, columns, city_issues = assemble_window(env, start, now)
        issues.extend(city_issues)
        for index, ts in enumerate(grid):
            values = {name: columns[name][index] for name in OBS_FIELDS}
            # Keep a row if at least one pollutant or weather field is present.
            if all(v is None for v in values.values()):
                continue
            rows.append({"city_id": city_id, "ts": iso_z(ts), **values})
    return rows, issues


def build_fire_rows(fires: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for fire in fires:
        lat, lon = float(fire["lat"]), float(fire["lon"])
        if not (SOUTH_ASIA_BBOX["south"] <= lat <= SOUTH_ASIA_BBOX["north"]):
            continue
        if not (SOUTH_ASIA_BBOX["west"] <= lon <= SOUTH_ASIA_BBOX["east"]):
            continue
        rows.append(
            {
                "acquired_at": fire["acquired_at"],
                "lat": round(lat, 4),
                "lon": round(lon, 4),
                "frp": float(fire.get("frp") or 0),
                "confidence": str(fire.get("confidence") or "nominal"),
                "satellite": str(fire.get("satellite") or "UNKNOWN"),
            }
        )
    return rows


def build_station_rows(
    readings: Iterable[StationReading],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    stations: dict[int, dict[str, Any]] = {}
    rows: list[dict[str, Any]] = []
    for reading in readings:
        stations[reading.station_id] = {
            "id": reading.station_id,
            "city_id": reading.city_id,
            "name": reading.station_name,
            "source": reading.source,
            "lat": round(reading.lat, 5),
            "lon": round(reading.lon, 5),
            "parameter": reading.parameter,
            "updated_at": reading.measured_at,
        }
        rows.append(
            {
                "station_id": reading.station_id,
                "city_id": reading.city_id,
                "measured_at": reading.measured_at,
                "parameter": reading.parameter,
                "value": reading.value,
                "unit": reading.unit,
            }
        )
    return list(stations.values()), rows


def _city_rows() -> list[dict[str, Any]]:
    return [
        {
            "id": c.id,
            "name": c.name,
            "state": c.state,
            "country": c.country,
            "region": c.region,
            "lat": c.lat,
            "lon": c.lon,
        }
        for c in CITIES
    ]


def _fetch_fires(settings: Settings, client: httpx.Client) -> list[dict[str, Any]]:
    if settings.firms_map_key:
        return fetch_fires_area(
            client, map_key=settings.firms_map_key, bbox=SOUTH_ASIA_BBOX, days=1
        )
    return fetch_public_fires_24h(client, bbox=SOUTH_ASIA_BBOX)


def _record_run(
    repo: SupabaseRepository | None,
    *,
    dry_run: bool,
    job: str,
    started_at: datetime,
    status: str,
    rows_written: int = 0,
    error: str | None = None,
) -> None:
    row = {
        "job": job,
        "started_at": iso_z(started_at),
        "finished_at": iso_z(datetime.now(timezone.utc)),
        "status": status,
        "rows_written": rows_written,
        "error": error[:2000] if error else None,
    }
    if dry_run or repo is None:
        log.info("run record (dry-run) %s", row)
        return
    repo.upsert("runs", [row], on_conflict=ON_CONFLICT["runs"])


def ingest_hourly(
    settings: Settings,
    *,
    now: datetime | None = None,
    repo: SupabaseRepository | None = None,
    envs: dict[str, CityEnvironment] | None = None,
    fires: list[dict[str, Any]] | None = None,
    stations: list[StationReading] | None = None,
    forecast_provider: Callable[..., list[dict[str, Any]]] | None = None,
    cities: Iterable[City] | None = None,
) -> IngestSummary:
    """Run one idempotent hourly ingest. Injectable inputs keep the orchestration testable."""
    now = utc_now_hour(now)
    started_at = datetime.now(timezone.utc)
    summary = IngestSummary(started_at=iso_z(started_at))
    job = "ingest-hourly"
    city_list = list(cities or CITIES)

    if repo is None and not settings.dry_run:
        url, key = settings.require_supabase()
        repo = SupabaseRepository(url, key)

    try:
        envs = envs or fetch_environment_for_cities(city_list)
        with httpx.Client(headers={"User-Agent": "vayu-command/0.1"}) as client:
            fire_payload = fires if fires is not None else _fetch_fires(settings, client)
        fire_rows = build_fire_rows(fire_payload)
        summary.fires_seen = len(fire_rows)

        station_readings: list[StationReading] = []
        if stations is not None:
            station_readings = list(stations)
        elif settings.openaq_api_key:
            station_readings = fetch_station_readings(city_list, api_key=settings.openaq_api_key)
        station_rows, reading_rows = build_station_rows(station_readings)
        summary.stations_seen = len(station_rows)

        observation_rows, issues = build_observation_rows(envs, now)
        summary.issues = len(issues)

        forecast_provider = forecast_provider or _default_forecast_provider
        forecast_rows = forecast_provider(
            envs=envs,
            observation_rows=observation_rows,
            now=now,
            model_dir=settings.model_dir,
        )

        tables: list[tuple[str, list[dict[str, Any]], str | None]] = [
            ("cities", _city_rows(), ON_CONFLICT["cities"]),
            ("stations", station_rows, ON_CONFLICT["stations"]),
            ("observations", observation_rows, ON_CONFLICT["observations"]),
        ]
        if reading_rows:
            tables.append(("station_readings", reading_rows, ON_CONFLICT["station_readings"]))
        tables.extend(
            [
                ("fires", fire_rows, ON_CONFLICT["fires"]),
                ("forecasts", forecast_rows, ON_CONFLICT["forecasts"]),
            ]
        )

        if settings.dry_run or repo is None:
            summary.rows = {name: len(rows) for name, rows, _ in tables}
        else:
            summary.rows = upsert_tables(repo, tables)

        _record_run(
            repo,
            dry_run=settings.dry_run or repo is None,
            job=job,
            started_at=started_at,
            status="success",
            rows_written=summary.rows_written,
        )
        return summary
    except Exception as exc:
        _record_run(
            repo,
            dry_run=settings.dry_run or repo is None,
            job=job,
            started_at=started_at,
            status="failed",
            error=str(exc),
        )
        raise


def _default_forecast_provider(
    *,
    envs: dict[str, CityEnvironment],
    observation_rows: list[dict[str, Any]],
    now: datetime,
    model_dir: Any,
) -> list[dict[str, Any]]:
    """Run the committed LightGBM models if present; skip cleanly if none are trained yet."""
    manifest = model_dir / "manifest.json"
    if not manifest.exists():
        log.warning("No model manifest at %s; skipping forecasts for this run", manifest)
        return []
    from vayu.predict import forecast_rows_from_environments

    return forecast_rows_from_environments(
        envs=envs, observation_rows=observation_rows, now=now, model_dir=model_dir
    )
