"""Open-Meteo weather and CAMS air-quality adapters (no API key; attribution required)."""

from __future__ import annotations

from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from typing import Any

import httpx

from vayu.cities import City
from vayu.clients.http import UpstreamError, request_with_retry

AIR_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
WEATHER_URL = "https://api.open-meteo.com/v1/forecast"

AIR_VARIABLES = (
    "pm2_5",
    "pm10",
    "nitrogen_dioxide",
    "sulphur_dioxide",
    "ozone",
    "carbon_monoxide",
    "carbon_dioxide",
    "methane",
    "aerosol_optical_depth",
    "dust",
)
WEATHER_VARIABLES = (
    "temperature_2m",
    "relative_humidity_2m",
    "wind_speed_10m",
    "wind_direction_10m",
    "precipitation",
    "surface_pressure",
)

# Field names used internally. Keeping this mapping explicit makes unit audits tractable.
AIR_FIELD_MAP = {
    "pm2_5": "pm25",
    "pm10": "pm10",
    "nitrogen_dioxide": "no2",
    "sulphur_dioxide": "so2",
    "ozone": "o3",
    "carbon_monoxide": "co",
    "carbon_dioxide": "co2_ppm",
    "methane": "ch4",
    "aerosol_optical_depth": "aod",
    "dust": "dust",
}
WEATHER_FIELD_MAP = {
    "temperature_2m": "temp",
    "relative_humidity_2m": "humidity",
    "wind_speed_10m": "wind_speed",
    "wind_direction_10m": "wind_dir",
    "precipitation": "rain",
    "surface_pressure": "pressure",
}


@dataclass(frozen=True)
class HourlyData:
    times: list[str]
    columns: dict[str, list[float | None]]
    units: dict[str, str]


@dataclass(frozen=True)
class CityEnvironment:
    city: City
    air: HourlyData
    weather: HourlyData


def _parse_hourly(payload: dict[str, Any], variables: Iterable[str]) -> HourlyData:
    hourly = payload.get("hourly")
    if not isinstance(hourly, dict) or "time" not in hourly:
        raise UpstreamError("Open-Meteo payload is missing hourly.time")
    times = list(hourly["time"])
    columns = {var: list(hourly.get(var) or [None] * len(times)) for var in variables}
    units = {var: str(payload.get("hourly_units", {}).get(var, "")) for var in variables}
    for var, values in columns.items():
        if len(values) != len(times):
            raise UpstreamError(f"Open-Meteo column {var} length mismatch")
    return HourlyData(times=times, columns=columns, units=units)


def fetch_air_quality(
    client: httpx.Client,
    city: City,
    *,
    past_days: int = 2,
    forecast_days: int = 4,
) -> HourlyData:
    response = request_with_retry(
        client,
        "GET",
        AIR_URL,
        params={
            "latitude": city.lat,
            "longitude": city.lon,
            "hourly": ",".join(AIR_VARIABLES),
            "past_days": past_days,
            "forecast_days": forecast_days,
            "timezone": "UTC",
        },
    )
    return _parse_hourly(response.json(), AIR_VARIABLES)


def fetch_air_quality_batch(
    client: httpx.Client,
    cities: list[City],
    *,
    past_days: int = 2,
    forecast_days: int = 4,
    chunk_size: int = 20,
) -> dict[str, HourlyData]:
    """Fetch air quality for several cities per request.

    Open-Meteo accepts comma-separated latitude/longitude lists and returns a JSON array in the
    same order. Requests are chunked so URLs stay short and a single failure does not discard the
    whole batch.
    """
    out: dict[str, HourlyData] = {}
    for start in range(0, len(cities), chunk_size):
        chunk = cities[start : start + chunk_size]
        response = request_with_retry(
            client,
            "GET",
            AIR_URL,
            params={
                "latitude": ",".join(f"{c.lat:.4f}" for c in chunk),
                "longitude": ",".join(f"{c.lon:.4f}" for c in chunk),
                "hourly": ",".join(AIR_VARIABLES),
                "past_days": past_days,
                "forecast_days": forecast_days,
                "timezone": "UTC",
            },
        )
        payload = response.json()
        items = payload if isinstance(payload, list) else [payload]
        if len(items) != len(chunk):
            raise UpstreamError(
                f"Open-Meteo batch returned {len(items)} locations for {len(chunk)} requested"
            )
        for city, item in zip(chunk, items, strict=True):
            if not isinstance(item, dict):
                raise UpstreamError(f"Open-Meteo batch item for {city.id} is not an object")
            out[city.id] = _parse_hourly(item, AIR_VARIABLES)
    return out


def fetch_weather(
    client: httpx.Client,
    city: City,
    *,
    past_days: int = 2,
    forecast_days: int = 4,
) -> HourlyData:
    response = request_with_retry(
        client,
        "GET",
        WEATHER_URL,
        params={
            "latitude": city.lat,
            "longitude": city.lon,
            "hourly": ",".join(WEATHER_VARIABLES),
            "past_days": past_days,
            "forecast_days": forecast_days,
            "timezone": "UTC",
            "wind_speed_unit": "ms",
        },
    )
    return _parse_hourly(response.json(), WEATHER_VARIABLES)


def fetch_environment_for_cities(
    cities: Iterable[City],
    *,
    past_days: int = 3,
    forecast_days: int = 4,
    max_workers: int = 4,
) -> dict[str, CityEnvironment]:
    """Fetch air + weather for every city.

    Air quality is batched (20 cities per request); weather uses four workers. That is about
    4 + 40 requests for the 96-city atlas, well under Open-Meteo's 600/min.
    ``past_days=3`` guarantees a full 72-hour history for rolling features at issue time, while
    ``forecast_days=4`` covers the +72h target hour regardless of the current UTC hour.
    """
    city_list = list(cities)
    results: dict[str, CityEnvironment] = {}
    errors: list[str] = []
    limits = httpx.Limits(max_connections=max_workers, max_keepalive_connections=max_workers)
    with httpx.Client(limits=limits, headers={"User-Agent": "vayu-command/0.1"}) as client:
        try:
            air_by_id = fetch_air_quality_batch(
                client, city_list, past_days=past_days, forecast_days=forecast_days
            )
        except Exception as exc:  # fall back to one city per request
            errors.append(f"air batch: {exc}")
            air_by_id = {}

        def _weather(city: City) -> HourlyData:
            return fetch_weather(client, city, past_days=past_days, forecast_days=forecast_days)

        if errors:
            errors.clear()

            def _one(city: City) -> CityEnvironment:
                air = fetch_air_quality(
                    client, city, past_days=past_days, forecast_days=forecast_days
                )
                weather = fetch_weather(
                    client, city, past_days=past_days, forecast_days=forecast_days
                )
                return CityEnvironment(city=city, air=air, weather=weather)

            with ThreadPoolExecutor(max_workers=max_workers) as pool:
                futures = {pool.submit(_one, city): city for city in city_list}
                for future in as_completed(futures):
                    city = futures[future]
                    try:
                        env = future.result()
                        results[city.id] = env
                    except Exception as exc:
                        errors.append(f"{city.id}: {exc}")
        else:
            with ThreadPoolExecutor(max_workers=max_workers) as pool:
                futures = {pool.submit(_weather, city): city for city in city_list}
                for future in as_completed(futures):
                    city = futures[future]
                    try:
                        weather = future.result()
                        results[city.id] = CityEnvironment(
                            city=city, air=air_by_id[city.id], weather=weather
                        )
                    except Exception as exc:
                        errors.append(f"{city.id}: {exc}")
    if errors:
        raise UpstreamError(
            f"{len(errors)} of {len(city_list)} cities failed: " + "; ".join(errors[:5])
        )
    return {city.id: results[city.id] for city in city_list}
