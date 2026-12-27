"""Kinematic 2-D back-trajectories and upwind fire attribution.

This is deliberately a *screening* tool, not a regulatory dispersion model. It answers "which
direction did the near-surface air arrive from?" using a wind-weighted blend of the city wind
observations, then checks that corridor for satellite fire detections. The output is always
labelled as an estimate in both the API and the interface.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta

EARTH_RADIUS_KM = 6371.0088
KM_PER_DEG_LAT = 111.32


@dataclass(frozen=True, slots=True)
class WindObservation:
    lat: float
    lon: float
    speed_ms: float
    direction_deg: float  # meteorological: direction the wind comes FROM

    def uv(self) -> tuple[float, float]:
        return wind_uv(self.speed_ms, self.direction_deg)


@dataclass(frozen=True, slots=True)
class TrajectoryPoint:
    lat: float
    lon: float
    hours_ago: float
    ts: str


@dataclass(frozen=True, slots=True)
class TrajectorySummary:
    origin_lat: float
    origin_lon: float
    distance_km: float
    bearing_deg: float
    compass: str


def wind_uv(speed_ms: float, direction_deg: float) -> tuple[float, float]:
    """Meteorological wind -> eastward (u), northward (v) components in m/s."""
    rad = math.radians(direction_deg % 360.0)
    return -speed_ms * math.sin(rad), -speed_ms * math.cos(rad)


def _unit_vector(lat: float, lon: float) -> tuple[float, float, float]:
    lat_r, lon_r = math.radians(lat), math.radians(lon)
    return (
        math.cos(lat_r) * math.cos(lon_r),
        math.cos(lat_r) * math.sin(lon_r),
        math.sin(lat_r),
    )


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = phi2 - phi1
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(a)))


def bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Initial great-circle bearing from point 1 to point 2, degrees clockwise from north."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dlambda = math.radians(lon2 - lon1)
    y = math.sin(dlambda) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlambda)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def compass_16(deg: float) -> str:
    names = (
        "N",
        "NNE",
        "NE",
        "ENE",
        "E",
        "ESE",
        "SE",
        "SSE",
        "S",
        "SSW",
        "SW",
        "WSW",
        "W",
        "WNW",
        "NW",
        "NNW",
    )
    return names[int(((deg % 360.0) + 11.25) // 22.5) % 16]


def angular_difference(a: float, b: float) -> float:
    return abs((a - b + 180.0) % 360.0 - 180.0)


def idw_wind(
    lat: float,
    lon: float,
    observations: Iterable[WindObservation],
    *,
    power: float = 2.0,
    radius_km: float = 1400.0,
) -> tuple[float, float] | None:
    """Inverse-distance-weighted wind vector at a point. Returns None if no station is close."""
    weights: list[tuple[float, float, float]] = []
    for obs in observations:
        dist = haversine_km(lat, lon, obs.lat, obs.lon)
        if dist > radius_km:
            continue
        if dist < 1.0:
            return obs.uv()
        weights.append((1.0 / dist**power, *obs.uv()))
    if not weights:
        return None
    total_w = sum(w for w, _, _ in weights)
    u = sum(w * u for w, u, _ in weights) / total_w
    v = sum(w * v for w, _, v in weights) / total_w
    return u, v


def back_trajectory(
    lat: float,
    lon: float,
    start: datetime,
    wind_at: Callable[[datetime, float, float], tuple[float, float] | None],
    *,
    hours: int = 48,
    step_minutes: int = 30,
    steering: float = 0.6,
) -> list[TrajectoryPoint]:
    """Integrate a surface parcel backwards in time.

    Steps are sub-hourly; wind is sampled at the midpoint. ``steering`` accounts for the fact
    that near-surface transport is slower than the 10 m wind. Results are ordered from the
    arrival point backwards (hours_ago = 0 first).
    """
    steps = int(hours * 60 / step_minutes)
    dt_s = step_minutes * 60.0
    cur_lat, cur_lon = lat, lon
    points = [TrajectoryPoint(cur_lat, cur_lon, 0.0, start.isoformat())]
    for step in range(1, steps + 1):
        hours_ago = step * step_minutes / 60.0
        mid_time = start - timedelta(hours=hours_ago) + timedelta(minutes=step_minutes / 2.0)
        wind = wind_at(mid_time, cur_lat, cur_lon)
        if wind is not None:
            u, v = wind
            cur_lat = max(
                -85.0, min(85.0, cur_lat - (v * steering * dt_s) / (KM_PER_DEG_LAT * 1000.0))
            )
            cos_lat = max(0.15, math.cos(math.radians(cur_lat)))
            cur_lon = cur_lon - (u * steering * dt_s) / (KM_PER_DEG_LAT * 1000.0 * cos_lat)
            cur_lon = ((cur_lon + 180.0) % 360.0) - 180.0
        points.append(
            TrajectoryPoint(
                cur_lat, cur_lon, hours_ago, (start - timedelta(hours=hours_ago)).isoformat()
            )
        )
    return points


def summarise_trajectory(
    points: list[TrajectoryPoint], city_lat: float, city_lon: float
) -> TrajectorySummary:
    origin = points[-1]
    return TrajectorySummary(
        origin_lat=round(origin.lat, 4),
        origin_lon=round(origin.lon, 4),
        distance_km=round(haversine_km(city_lat, city_lon, origin.lat, origin.lon), 1),
        bearing_deg=round(bearing_deg(city_lat, city_lon, origin.lat, origin.lon), 1),
        compass=compass_16(bearing_deg(city_lat, city_lon, origin.lat, origin.lon)),
    )


def upwind_fires(
    city_lat: float,
    city_lon: float,
    fires: Iterable[dict],
    *,
    wind_direction_deg: float,
    max_km: float = 600.0,
    cone_deg: float = 45.0,
) -> list[dict]:
    """Fires inside the upwind corridor defined by the arriving wind direction.

    Upwind means bearing from the city to the fire is close to the direction the wind comes from.
    """
    hit: list[dict] = []
    for fire in fires:
        f_lat, f_lon = float(fire["lat"]), float(fire["lon"])
        dist = haversine_km(city_lat, city_lon, f_lat, f_lon)
        if dist > max_km:
            continue
        bearing = bearing_deg(city_lat, city_lon, f_lat, f_lon)
        if angular_difference(bearing, wind_direction_deg) <= cone_deg:
            hit.append(fire)
    return sorted(hit, key=lambda f: -float(f.get("frp") or 0))
