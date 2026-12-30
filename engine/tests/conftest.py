from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd
import pytest

from vayu.cities import CITIES, City
from vayu.clients.open_meteo import CityEnvironment, HourlyData
from vayu.config import Settings
from vayu.features import FORECAST_WEATHER

NOW = datetime(2026, 12, 27, 9, 0, tzinfo=timezone.utc)


def make_env(
    city: City, now: datetime = NOW, *, base_pm: float = 100.0, phase: float = 0.0
) -> CityEnvironment:
    """Synthetic but physically plausible Open-Meteo-shaped environment (-72h..+72h)."""
    start = now - timedelta(hours=72)
    times = [start + timedelta(hours=i) for i in range(145)]
    iso = [t.strftime("%Y-%m-%dT%H:%M") for t in times]
    pm = []
    temp = []
    rh = []
    wind_speed = []
    wind_dir = []
    rain = []
    for i, t in enumerate(times):
        hour = t.hour
        lead = i - 72
        diurnal = 18.0 * math.sin(2 * math.pi * (hour - 7) / 24.0)
        trend = 0.35 * lead
        pm.append(round(max(5.0, base_pm + phase + diurnal + trend), 2))
        temp.append(round(22.0 + phase * 0.04 + 7.0 * math.sin(2 * math.pi * (hour - 8) / 24.0), 2))
        rh.append(
            round(
                min(
                    98.0, max(12.0, 58.0 - phase * 0.1 + 12.0 * math.cos(2 * math.pi * hour / 24.0))
                ),
                2,
            )
        )
        wind_speed.append(
            round(2.6 + 1.4 * math.sin(2 * math.pi * (hour + 3) / 24.0) + 0.2 * math.sin(phase), 2)
        )
        wind_dir.append(
            round((245.0 + 25.0 * math.sin(2 * math.pi * hour / 24.0) + phase) % 360.0, 1)
        )
        rain.append(round(0.6 if hour in (16, 17) and phase % 2 else 0.0, 2))
    air = HourlyData(
        times=iso,
        columns={
            "pm2_5": pm,
            "pm10": [round(v * 1.55 + 8.0, 2) for v in pm],
            "nitrogen_dioxide": [round(24.0 + 0.25 * v, 2) for v in pm],
            "sulphur_dioxide": [round(9.0 + 0.05 * v, 2) for v in pm],
            "ozone": [
                round(55.0 + 18.0 * math.sin(2 * math.pi * (times[i].hour - 9) / 24.0), 2)
                for i in range(len(times))
            ],
            "carbon_monoxide": [round(700.0 + 3.0 * v, 1) for v in pm],
            "carbon_dioxide": [
                round(420.0 + 4.0 * math.sin(2 * math.pi * t.hour / 24.0) + phase, 1) for t in times
            ],
            "methane": [round(1880.0 + 20.0 * math.sin(phase), 1) for _ in times],
            "aerosol_optical_depth": [round(max(0.05, 0.25 + 0.002 * v), 2) for v in pm],
            "dust": [round(18.0 + 0.1 * v, 1) for v in pm],
        },
        units={},
    )
    weather = HourlyData(
        times=iso,
        columns={
            "temperature_2m": temp,
            "relative_humidity_2m": rh,
            "wind_speed_10m": wind_speed,
            "wind_direction_10m": wind_dir,
            "precipitation": rain,
            "surface_pressure": [round(1008.0 + 3.0 * math.sin(phase), 2) for _ in times],
        },
        units={},
    )
    return CityEnvironment(city=city, air=air, weather=weather)


@pytest.fixture
def envs() -> dict[str, CityEnvironment]:
    return {
        CITIES[0].id: make_env(CITIES[0], base_pm=150.0, phase=1.0),
        CITIES[1].id: make_env(CITIES[1], base_pm=95.0, phase=2.0),
        CITIES[2].id: make_env(CITIES[2], base_pm=60.0, phase=3.0),
    }


def make_synthetic_panel(cities: list[City], days: int = 96) -> pd.DataFrame:
    """A learnable hourly panel with weather, PM2.5 and forecast-weather proxy columns."""
    rng = np.random.default_rng(7)
    start = pd.Timestamp("2026-09-01T00:00:00Z")
    stamps = pd.date_range(start, periods=days * 24, freq="h")
    frames = []
    for idx, city in enumerate(cities):
        base = 55.0 + 28.0 * idx
        t = np.arange(len(stamps))
        hour = stamps.hour.to_numpy()
        day = stamps.dayofyear.to_numpy()
        temp = (
            21.0
            + 3.0 * idx
            + 8.0 * np.sin(2 * np.pi * (hour - 8) / 24.0)
            + 4.0 * np.sin(2 * np.pi * day / 365.0)
        )
        rh = np.clip(62.0 - 0.8 * (temp - 21.0) + rng.normal(0, 4, len(t)), 15, 98)
        wind_speed = np.clip(
            3.0 + 1.6 * np.sin(2 * np.pi * (hour + 2) / 24.0) + rng.normal(0, 0.5, len(t)), 0.2, 12
        )
        wind_dir = (
            240.0 + 50.0 * np.sin(2 * np.pi * t / (24 * 5)) + rng.normal(0, 12, len(t))
        ) % 360.0
        rain = np.where(rng.random(len(t)) < 0.05, rng.uniform(0.2, 6.0, len(t)), 0.0)
        # Strongly autocorrelated signal plus diurnal cycle and weak weather effect.
        ar = np.zeros(len(t))
        for i in range(1, len(t)):
            ar[i] = 0.94 * ar[i - 1] + rng.normal(0, 3.0)
        stagnant = np.clip(4.5 - wind_speed, 0, None) * 3.0
        pm = np.clip(
            base
            + 20.0 * np.sin(2 * np.pi * (hour - 7) / 24.0)
            + ar
            + stagnant
            - 0.5 * rain
            + 0.6 * (temp - 21.0),
            4,
            600,
        )
        frame = pd.DataFrame(
            {
                "city_id": city.id,
                "ts": stamps,
                "pm25": pm.round(2),
                "pm10": (pm * 1.5 + 6.0 + rng.normal(0, 2, len(t))).round(2),
                "temp": temp.round(2),
                "rh": rh.round(2),
                "wind_speed": wind_speed.round(2),
                "wind_dir": wind_dir.round(1),
                "rain": rain.round(2),
            }
        )
        # Reanalysis weather at the valid time stands in for forecast weather in the backfill.
        for column in FORECAST_WEATHER:
            frame[f"{column}_fcst"] = frame[column]
        frames.append(frame)
    return pd.concat(frames, ignore_index=True)


@pytest.fixture(scope="session")
def test_settings(tmp_path_factory: pytest.TempPathFactory) -> Settings:
    root = tmp_path_factory.mktemp("vayu_settings")
    return Settings(
        supabase_url=None,
        supabase_service_role_key=None,
        openaq_api_key=None,
        firms_map_key=None,
        dry_run=True,
        data_dir=root / "data",
        model_dir=root / "models",
        archive_dir=root / "data" / "archive",
    )
