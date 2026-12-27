"""OpenAQ v3 adapter.

One nearest station with a PM2.5 sensor per city is enough for the hourly ground-truth panel.
OpenAQ limits callers to 60 requests/minute, so calls are sequential and modest (<= 2 per city).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from vayu.cities import City
from vayu.clients.http import UpstreamError, request_with_retry
from vayu.validate import iso_z, parse_utc

BASE_URL = "https://api.openaq.org/v3"
PM25_PARAMETER_ID = 2


@dataclass(frozen=True)
class StationReading:
    station_id: int
    station_name: str
    city_id: str
    lat: float
    lon: float
    parameter: str
    value: float
    unit: str
    measured_at: str
    source: str = "openaq"


def _headers(api_key: str) -> dict[str, str]:
    return {"X-API-Key": api_key, "Accept": "application/json"}


def find_nearest_pm25_location(
    client: httpx.Client,
    city: City,
    *,
    api_key: str,
    radius_m: int = 25_000,
) -> dict[str, Any] | None:
    response = request_with_retry(
        client,
        "GET",
        f"{BASE_URL}/locations",
        params={
            "coordinates": f"{city.lat},{city.lon}",
            "radius": radius_m,
            "limit": 10,
            "parameters_id": PM25_PARAMETER_ID,
            "sort_order": "asc",
        },
        headers=_headers(api_key),
    )
    results = response.json().get("results", [])
    if not results:
        return None

    # The API orders by distance for coordinate queries; make that guarantee local.
    def _has_pm25(location: dict[str, Any]) -> bool:
        return any(
            sensor.get("parameter", {}).get("name") == "pm25"
            for sensor in location.get("sensors", [])
        )

    candidates = [loc for loc in results if _has_pm25(loc)]
    if not candidates:
        return None
    candidates.sort(
        key=lambda loc: loc.get("distance") if loc.get("distance") is not None else 1e12
    )
    return candidates[0]


def fetch_latest_pm25(
    client: httpx.Client,
    city: City,
    *,
    api_key: str,
    max_age_hours: int = 6,
    now: datetime | None = None,
) -> StationReading | None:
    location = find_nearest_pm25_location(client, city, api_key=api_key)
    if not location:
        return None
    pm25_sensor_ids = {
        sensor["id"]
        for sensor in location.get("sensors", [])
        if sensor.get("parameter", {}).get("name") == "pm25"
    }
    if not pm25_sensor_ids:
        return None
    response = request_with_retry(
        client,
        "GET",
        f"{BASE_URL}/locations/{location['id']}/latest",
        headers=_headers(api_key),
    )
    now = now or datetime.now(timezone.utc)
    closest: tuple[datetime, dict[str, Any]] | None = None
    for item in response.json().get("results", []):
        if item.get("sensorsId") not in pm25_sensor_ids:
            continue
        try:
            measured = parse_utc(item["datetime"]["utc"])
            value = float(item["value"])
        except (KeyError, TypeError, ValueError):
            continue
        if measured < now - timedelta(hours=max_age_hours) or value < 0:
            continue
        if closest is None or measured > closest[0]:
            closest = (measured, {"value": value, **item})
    if closest is None:
        return None
    measured, payload = closest
    coords = location.get("coordinates") or {}
    return StationReading(
        station_id=int(location["id"]),
        station_name=str(location.get("name") or f"OpenAQ {location['id']}"),
        city_id=city.id,
        lat=float(coords.get("latitude", city.lat)),
        lon=float(coords.get("longitude", city.lon)),
        parameter="pm25",
        value=round(float(payload["value"]), 3),
        unit="µg/m³",
        measured_at=iso_z(measured),
    )


def fetch_station_readings(
    cities: list[City],
    *,
    api_key: str,
    max_age_hours: int = 6,
) -> list[StationReading]:
    readings: list[StationReading] = []
    with httpx.Client(headers={"User-Agent": "vayu-command/0.1"}) as client:
        for city in cities:
            try:
                reading = fetch_latest_pm25(
                    client, city, api_key=api_key, max_age_hours=max_age_hours
                )
            except UpstreamError:
                continue
            if reading is not None:
                readings.append(reading)
    return readings
