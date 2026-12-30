"""Build the public demo snapshot shipped with the static web app.

The snapshot is *real data* fetched at build time (Open-Meteo CAMS/weather + NASA FIRMS public
feeds) wrapped with explicit provenance. It is deliberately not a mock, and it deliberately does
not pretend that CAMS forecast values are outputs of the VAYU LightGBM model: the demo band is
an illustrative uncertainty envelope until hourly inference is running against Supabase.
"""

from __future__ import annotations

import json
import logging
import math
import random
import statistics
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
from shapely.geometry import Point, shape
from shapely.ops import unary_union
from shapely.prepared import prep

from vayu.carbon import OWID_CO2_URL
from vayu.cities import ALL_CITIES, CITIES, City
from vayu.clients.firms import (
    GLOBAL_BBOX,
    GLOBAL_FEEDS,
    downsample_fires,
    fetch_public_fires_24h,
)
from vayu.clients.open_meteo import CityEnvironment, fetch_environment_for_cities
from vayu.config import Settings
from vayu.ingest import assemble_window
from vayu.validate import iso_z, utc_now_hour

log = logging.getLogger(__name__)

PAST_HOURS = 48
FUTURE_HOURS = 72
NOW_INDEX = PAST_HOURS
GRID_HOURS = PAST_HOURS + FUTURE_HOURS + 1  # 121
DEMEET_INDIA_URL = (
    "https://raw.githubusercontent.com/datameet/maps/master/Country/india-soi.geojson"
)

AQI_BANDS: list[dict[str, Any]] = [
    {"id": "good", "label": "Good", "max": 30, "color": "#2F7D5B", "note": "0–30 µg/m³"},
    {"id": "satisfactory", "label": "Satisfactory", "max": 60, "color": "#8FA33A", "note": "31–60"},
    {"id": "moderate", "label": "Moderate", "max": 90, "color": "#D9A21B", "note": "61–90"},
    {"id": "poor", "label": "Poor", "max": 120, "color": "#E8742A", "note": "91–120"},
    {"id": "very-poor", "label": "Very poor", "max": 250, "color": "#C63D3D", "note": "121–250"},
    {"id": "severe", "label": "Severe", "max": None, "color": "#7B1E3A", "note": ">250"},
]

UNITS = {
    "pm25": "µg/m³",
    "pm10": "µg/m³",
    "no2": "µg/m³",
    "so2": "µg/m³",
    "o3": "µg/m³",
    "co": "µg/m³",
    "temp": "°C",
    "humidity": "%",
    "windSpeed": "m/s",
    "windDir": "° from N",
    "rain": "mm",
    "co2Ppm": "ppm",
    "ch4": "µg/m³",
    "aod": "unitless",
    "dust": "µg/m³",
}

SERIES_MAP = {
    "pm25": "pm25",
    "pm10": "pm10",
    "no2": "no2",
    "so2": "so2",
    "o3": "o3",
    "co": "co",
    "co2Ppm": "co2_ppm",
    "ch4": "ch4",
    "aod": "aod",
    "dust": "dust",
    "temp": "temp",
    "humidity": "humidity",
    "windSpeed": "wind_speed",
    "windDir": "wind_dir",
    "rain": "rain",
}


def aqi_band(pm25: float | None) -> dict[str, Any] | None:
    if pm25 is None:
        return None
    for band in AQI_BANDS:
        if band["max"] is None or pm25 <= band["max"]:
            return band
    return AQI_BANDS[-1]


def forecast_band(pm25: float, lead_hours: int) -> tuple[float, float]:
    """Illustrative uncertainty envelope around the CAMS forecast, widening with lead time.

    half-width = pm * (0.08 + 0.0035 * lead) + 4 + 0.12 * lead  (µg/m³)
    At 24h this is roughly ±20% + 7 µg/m³, at 72h roughly ±33% + 13 µg/m³.
    """
    lead = max(0, lead_hours)
    pm = max(0.0, float(pm25))
    half = pm * (0.08 + 0.0035 * lead) + 4.0 + 0.12 * lead
    return round(max(0.0, pm - half), 1), round(pm + half, 1)


def _round(value: float | None, digits: int = 1) -> float | None:
    if value is None or not math.isfinite(value):
        return None
    return round(float(value), digits)


def _series(values: Iterable[float | None], digits: int = 1) -> list[float | None]:
    return [_round(v, digits) for v in values]


def load_india_geometry(cache_dir: Path, *, timeout: float = 60.0) -> Any:
    """Load (and cache) the Survey-of-India aligned DataMeet boundary for seed sampling."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    path = cache_dir / "india-soi.geojson"
    if not path.exists():
        with httpx.Client(timeout=timeout, headers={"User-Agent": "vayu-command/0.1"}) as client:
            response = client.get(DEMEET_INDIA_URL)
            response.raise_for_status()
            path.write_text(response.text, encoding="utf-8")
    payload = json.loads(path.read_text(encoding="utf-8"))
    features = payload.get("features", [])
    geoms = [shape(feature["geometry"]) for feature in features if feature.get("geometry")]
    if not geoms:
        raise ValueError("India boundary file has no geometries")
    return prep(unary_union(geoms).simplify(0.02))


def sample_wind_seeds(
    prepared_geom: Any, *, count: int = 72, seed: int = 20261227
) -> list[list[float]]:
    """Deterministic wind-streamline seed points spread across Indian territory."""
    rng = random.Random(seed)
    seeds: list[tuple[float, float]] = []
    # Regular lattice over the country's bounding box, filtered to land.
    for row in range(9):
        lat = 8.0 + row * (35.0 - 8.0) / 8.0 + (rng.random() - 0.5) * 0.5
        for col in range(10):
            lon = 69.0 + col * (96.5 - 69.0) / 9.0 + (rng.random() - 0.5) * 0.5
            if prepared_geom.contains(Point(lon, lat)):
                seeds.append((lon, lat))
    # City-adjacent seeds make streamlines legible around the columns people look at.
    for city in CITIES:
        lon = city.lon + (rng.random() - 0.5) * 0.7
        lat = city.lat + (rng.random() - 0.5) * 0.7
        if prepared_geom.contains(Point(lon, lat)):
            # Keep seeds a little apart from each other and from exact city centres.
            if all((lon - s_lon) ** 2 + (lat - s_lat) ** 2 > 0.18 for s_lon, s_lat in seeds):
                seeds.append((lon, lat))
    while len(seeds) < count:
        lon = rng.uniform(68.2, 97.2)
        lat = rng.uniform(6.8, 36.8)
        if prepared_geom.contains(Point(lon, lat)):
            seeds.append((lon, lat))
    # Clean duplicates (rare after spacing), sample if too many, then stable order.
    unique: list[tuple[float, float]] = []
    seen: set[tuple[float, float]] = set()
    for lon, lat in seeds:
        key = (round(lon, 3), round(lat, 3))
        if key in seen:
            continue
        seen.add(key)
        unique.append(key)
    rng.shuffle(unique)
    chosen = unique[:count]
    return [[round(lat, 3), round(lon, 3)] for lon, lat in chosen]


def _build_city(env: CityEnvironment, now: datetime, hours: list[datetime]) -> dict[str, Any]:
    start, end = hours[0], hours[-1]
    grid, columns, issues = assemble_window(env, start, end)
    if len(grid) != len(hours) or grid[0] != start:
        raise ValueError(f"Unexpected hourly grid for {env.city.id}")
    series: dict[str, list[float | None]] = {}
    for key, source in SERIES_MAP.items():
        digits = 2 if key in {"rain", "co", "aod"} else 1
        series[key] = _series(columns[source], digits)

    pm25 = series["pm25"]
    low: list[float | None] = [None] * len(hours)
    high: list[float | None] = [None] * len(hours)
    for idx in range(NOW_INDEX, len(hours)):
        value = pm25[idx]
        if value is None:
            continue
        low[idx], high[idx] = forecast_band(value, idx - NOW_INDEX)
    series["low"] = low
    series["high"] = high

    city = env.city
    return {
        "id": city.id,
        "name": city.name,
        "state": city.state,
        "country": city.country,
        "region": city.region,
        "scope": city.scope,
        "lat": city.lat,
        "lon": city.lon,
        "series": series,
        "validationIssues": len(issues),
    }


def _national_summary(city_payloads: list[dict[str, Any]], hours: list[datetime]) -> dict[str, Any]:
    median_series: list[float | None] = []
    for idx in range(len(hours)):
        values = [
            c["series"]["pm25"][idx] for c in city_payloads if c["series"]["pm25"][idx] is not None
        ]
        median_series.append(round(statistics.median(values), 1) if values else None)
    now_values = [
        (c["id"], c["series"]["pm25"][NOW_INDEX])
        for c in city_payloads
        if c["series"]["pm25"][NOW_INDEX] is not None
    ]
    band_counts = {band["id"]: 0 for band in AQI_BANDS}
    for _, value in now_values:
        band = aqi_band(value)
        if band:
            band_counts[band["id"]] += 1
    worst = max(now_values, key=lambda pair: pair[1]) if now_values else (None, None)
    clean_now = [value for _, value in now_values]
    return {
        "citiesReporting": len(now_values),
        "citiesTotal": len(city_payloads),
        "medianPm25": round(statistics.median(clean_now), 1) if clean_now else None,
        "meanPm25": round(statistics.fmean(clean_now), 1) if clean_now else None,
        "maxPm25": _round(worst[1], 1),
        "worstCityId": worst[0],
        "bandCounts": band_counts,
        "medianSeries": median_series,
    }


def build_snapshot(
    *,
    now: datetime | None = None,
    envs: dict[str, CityEnvironment] | None = None,
    fires: list[dict[str, Any]] | None = None,
    wind_seeds: list[list[float]] | None = None,
    cache_dir: Path | None = None,
    cities: Iterable[City] | None = None,
    firms_public: bool = True,
    carbon: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Assemble the demo payload. Injectable inputs make the pure transforms testable offline."""
    now = utc_now_hour(now)
    city_list = list(cities or ALL_CITIES)
    hours = [now + timedelta(hours=offset) for offset in range(-PAST_HOURS, FUTURE_HOURS + 1)]
    envs = envs or fetch_environment_for_cities(city_list, past_days=3, forecast_days=4)
    missing = [city.id for city in city_list if city.id not in envs]
    if missing:
        raise ValueError(f"Missing environments for cities: {missing}")

    if fires is None:
        with httpx.Client(headers={"User-Agent": "vayu-command/0.1"}) as client:
            raw_fires = fetch_public_fires_24h(client, bbox=GLOBAL_BBOX, feeds=GLOBAL_FEEDS)
        raw_fires = downsample_fires(raw_fires)
        fires = [
            {
                "lat": f["lat"],
                "lon": f["lon"],
                "frp": f["frp"],
                "confidence": f["confidence"],
                "satellite": f["satellite"],
                "acquiredAt": f["acquired_at"],
            }
            for f in raw_fires
            if f.get("confidence") != "low"
        ]
    fires.sort(key=lambda f: f["acquiredAt"])

    if wind_seeds is None:
        cache = cache_dir or (Settings.from_env().data_dir / "cache")
        try:
            geom = load_india_geometry(cache)
            wind_seeds = sample_wind_seeds(geom)
        except Exception as exc:  # pragma: no cover - network fallback
            log.warning("Falling back to city-centred wind seeds: %s", exc)
            wind_seeds = [[c.lat, c.lon] for c in city_list]

    city_payloads = [_build_city(envs[city.id], now, hours) for city in city_list]
    india_payloads = [c for c in city_payloads if c["scope"] == "india"]
    national = _national_summary(india_payloads, hours)
    generated_at = iso_z(datetime.now(timezone.utc))

    return {
        "schemaVersion": 2,
        "meta": {
            "product": "VAYU — India air & fire atlas",
            "mode": "demo-snapshot",
            "dataSource": "demo",
            "scope": "india+world",
            "carbon": {
                "year": carbon["world"]["year"] if carbon else None,
                "generatedAt": carbon["meta"]["generatedAt"] if carbon else None,
                "source": "OWID",
                "licence": "CC BY 4.0",
            },
            "generatedAt": generated_at,
            "now": iso_z(now),
            "nowIndex": NOW_INDEX,
            "hours": [iso_z(hour) for hour in hours],
            "hourCount": len(hours),
            "pastHours": PAST_HOURS,
            "futureHours": FUTURE_HOURS,
            "timezone": "Asia/Kolkata",
            "units": UNITS,
            "aqiBands": AQI_BANDS,
            "aqiNote": (
                "CPCB-aligned 24-hour PM2.5 sub-index bands "
                "(simplified; not the full multi-pollutant NAQI)."
            ),
            "provenance": {
                "label": "Demo snapshot · live public feeds",
                "isDemo": True,
                "hasModelForecasts": False,
                "airQuality": (
                    "Open-Meteo Air Quality API (CAMS European/global ensemble, modelled "
                    "surface fields)."
                ),
                "weather": "Open-Meteo Forecast API (modelled weather; wind speed in m/s).",
                "gasModelled": (
                    "CO₂, CH₄, AOD and dust are modelled CAMS fields from Open-Meteo. AOD is "
                    "column optical depth, not a surface concentration; world cities are context "
                    "only and never enter the India national figures."
                ),
                "carbon": (
                    "National CO₂, fuel mix and sector greenhouse-gas totals are annual OWID "
                    "figures (CC BY 4.0), not city emissions and not a live feed."
                ),
                "fires": (
                    "NASA FIRMS public VIIRS 24h Global CSV feeds (NOAA-20, NOAA-21); "
                    "low-confidence detections removed and one strongest detection kept per "
                    "0.5° cell for display."
                ),
                "forecastBand": (
                    "Illustrative envelope around the CAMS forecast, not the VAYU LightGBM "
                    "output. In production the band comes from trained q10/q50/q90 models."
                ),
                "boundaries": (
                    "India boundary: DataMeet india-soi (Survey of India aligned, CC-BY-SA 4.0 "
                    "/ ODbL). Neighbours: Natural Earth 1:110m (public domain)."
                ),
            },
            "sources": [
                {
                    "name": "Open-Meteo Air Quality API",
                    "url": "https://open-meteo.com/en/docs/air-quality-api",
                    "attribution": "Air quality data by Open-Meteo.com (CAMS), CC BY 4.0",
                    "retrievedAt": generated_at,
                },
                {
                    "name": "Open-Meteo Weather API",
                    "url": "https://open-meteo.com/en/docs",
                    "attribution": "Weather data by Open-Meteo.com, CC BY 4.0",
                    "retrievedAt": generated_at,
                },
                {
                    "name": "NASA FIRMS VIIRS",
                    "url": "https://firms.modaps.eosdis.nasa.gov/",
                    "attribution": "NASA FIRMS / LANCE / EOSDIS; VIIRS 375 m active fire product",
                    "retrievedAt": generated_at,
                },
                {
                    "name": "DataMeet Maps",
                    "url": "https://github.com/datameet/maps",
                    "attribution": "Survey of India aligned boundary, CC-BY-SA 4.0 / ODbL",
                    "retrievedAt": generated_at,
                },
                {
                    "name": "Our World in Data — CO2 and Greenhouse Gas Emissions",
                    "url": OWID_CO2_URL,
                    "attribution": "Our World in Data (CO2 dataset and grapher CSVs), CC BY 4.0",
                    "retrievedAt": generated_at,
                },
            ],
            "limitations": [
                (
                    "Air quality and weather are modelled grid fields, not regulatory ground "
                    "monitors. They can differ sharply from CPCB station readings, especially "
                    "at street scale."
                ),
                (
                    "The demo forecast band is illustrative (half-width = PM2.5 × "
                    "(0.08 + 0.0035 × lead hours) + 4 + 0.12 × lead hours). It is not a "
                    "calibrated quantile forecast until VAYU-LightGBM is trained and serving."
                ),
                (
                    "FIRMS VIIRS detects thermal anomalies (375 m pixels); it misses small "
                    "fires, sees some industrial flare and crop burning, and passes overhead "
                    "only a few times a day."
                ),
                (
                    "Back-trajectories are simplified kinematic paths computed from coarsely "
                    "interpolated 10 m winds. They are a screening hint for upwind sources, "
                    "never evidence of blame."
                ),
                (
                    "The India boundary follows the Survey of India aligned DataMeet layer. "
                    "Neighbouring country outlines and world countries from Natural Earth are "
                    "simplified context only."
                ),
                (
                    "World cities (scope=world) are context points; national medians, bands and "
                    "assistant answers cover the 40 Indian cities only."
                ),
            ],
        },
        "windSeeds": wind_seeds,
        "national": national,
        "cities": city_payloads,
        "fires": fires,
    }


def write_snapshot(payload: dict[str, Any], out: str | Path) -> Path:
    path = Path(out)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    return path
