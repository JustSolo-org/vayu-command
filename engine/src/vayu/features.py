"""Leakage-safe feature engineering for 24/48/72-hour PM2.5 forecasts.

Every predictor at issue time ``t`` is derived from data at or before ``t``; target-time weather
comes from explicit forecast columns (``*_fcst``). The supervised join is performed by
``make_supervised`` rather than by ad-hoc shifting inside model code, which keeps the time
boundary auditable and testable.
"""

from __future__ import annotations

import math
from collections.abc import Iterable

import numpy as np
import pandas as pd

LAGS = (1, 3, 6, 12, 24, 48)
ROLL_WINDOWS = (6, 24, 72)
HORIZONS = (24, 48, 72)
QUANTILES = (0.1, 0.5, 0.9)

BASE_COLUMNS = ("ts", "city_id", "pm25", "pm10", "temp", "rh", "wind_speed", "wind_dir", "rain")
FORECAST_WEATHER = ("temp", "rh", "wind_speed", "wind_dir", "rain")

FEATURE_COLUMNS: tuple[str, ...] = (
    *(f"pm25_lag_{lag}" for lag in LAGS),
    *(f"pm25_roll_mean_{window}" for window in ROLL_WINDOWS),
    "pm25_roll_std_24",
    "pm25_roll_max_24",
    "hour_sin",
    "hour_cos",
    "doy_sin",
    "doy_cos",
    "temp_issue",
    "rh_issue",
    "wind_speed_issue",
    "wind_sin_issue",
    "wind_cos_issue",
    "rain_issue",
    "temp_target",
    "rh_target",
    "wind_speed_target",
    "wind_sin_target",
    "wind_cos_target",
    "rain_target",
    "city_code",
)


def city_code_map(city_ids: Iterable[str]) -> dict[str, int]:
    """Stable integer codes. Sorted so re-training on the same panel gives the same encoding."""
    return {city_id: idx for idx, city_id in enumerate(sorted(set(city_ids)))}


def add_issue_features(df: pd.DataFrame) -> pd.DataFrame:
    """Add features that are observable at each row's own timestamp.

    Expects columns ``ts, city_id, pm25, temp, rh, wind_speed, wind_dir, rain``. Rows are sorted
    by city and timestamp; lags/rolling stats never cross city boundaries and never see the
    current row's PM2.5.
    """
    missing = {"ts", "city_id", "pm25"} - set(df.columns)
    if missing:
        raise ValueError(f"add_issue_features missing columns: {sorted(missing)}")
    frame = df.copy()
    frame["ts"] = pd.to_datetime(frame["ts"], utc=True)
    frame = frame.sort_values(["city_id", "ts"]).reset_index(drop=True)
    codes = city_code_map(frame["city_id"].astype(str))
    frame["city_code"] = frame["city_id"].astype(str).map(codes).astype("int32")

    grouped = frame.groupby("city_id", sort=False, group_keys=False)
    for lag in LAGS:
        frame[f"pm25_lag_{lag}"] = grouped["pm25"].shift(lag)
    prior = grouped["pm25"].shift(1)
    prior_group = prior.groupby(frame["city_id"])
    for window in ROLL_WINDOWS:
        min_periods = max(2, window // 3)
        frame[f"pm25_roll_mean_{window}"] = prior_group.transform(
            lambda s, w=window, m=min_periods: s.rolling(w, min_periods=m).mean()
        )
    frame["pm25_roll_std_24"] = prior_group.transform(lambda s: s.rolling(24, min_periods=8).std())
    frame["pm25_roll_max_24"] = prior_group.transform(lambda s: s.rolling(24, min_periods=8).max())

    # Calendar features describe the issue moment; target-side calendar is captured by lead time.
    hours = frame["ts"].dt.hour + frame["ts"].dt.minute / 60.0
    doy = frame["ts"].dt.dayofyear
    frame["hour_sin"] = np.sin(2 * math.pi * hours / 24.0)
    frame["hour_cos"] = np.cos(2 * math.pi * hours / 24.0)
    frame["doy_sin"] = np.sin(2 * math.pi * doy / 365.25)
    frame["doy_cos"] = np.cos(2 * math.pi * doy / 365.25)

    # Weather at issue time.
    frame["temp_issue"] = frame.get("temp")
    frame["rh_issue"] = frame.get("rh")
    frame["wind_speed_issue"] = frame.get("wind_speed")
    rad = np.radians(frame.get("wind_dir", pd.Series(np.nan, index=frame.index)))
    frame["wind_sin_issue"] = np.sin(rad)
    frame["wind_cos_issue"] = np.cos(rad)
    frame["rain_issue"] = frame.get("rain")

    # Forecast weather for the target valid time. In training these come from the archived
    # forecast-vintage / reanalysis panel; at inference they come from the Open-Meteo forecast.
    frame["temp_target"] = frame.get("temp_fcst")
    frame["rh_target"] = frame.get("rh_fcst")
    frame["wind_speed_target"] = frame.get("wind_speed_fcst")
    rad_t = np.radians(frame.get("wind_dir_fcst", pd.Series(np.nan, index=frame.index)))
    frame["wind_sin_target"] = np.sin(rad_t)
    frame["wind_cos_target"] = np.cos(rad_t)
    frame["rain_target"] = frame.get("rain_fcst")
    return frame


def make_supervised(df: pd.DataFrame, horizon: int) -> pd.DataFrame:
    """Build one training frame: features at ``issue_ts`` -> PM2.5 at ``issue_ts + horizon``.

    Rows are matched by ``(city_id, target_ts - horizon)``. A row only exists when the target
    observation exists. No PM2.5 value after the issue timestamp can enter the feature vector.
    """
    if horizon <= 0:
        raise ValueError("horizon must be positive hours")
    base = add_issue_features(df)
    base["issue_ts"] = base["ts"]
    # Target-side row: observed PM2.5 at the valid time, plus the weather forecast that would
    # have been available for that valid time. Renaming to ``target_*_fcst`` before the merge
    # avoids colliding with the issue-time ``*_fcst`` columns, which are not used as features.
    future_cols = ["city_id", "ts", "pm25", *(f"{c}_fcst" for c in FORECAST_WEATHER)]
    future = base[[c for c in future_cols if c in base.columns]].copy()
    future["issue_ts"] = future["ts"] - pd.Timedelta(hours=horizon)
    future = future.rename(
        columns={
            "ts": "target_ts",
            "pm25": "y",
            **{f"{col}_fcst": f"target_{col}_fcst" for col in FORECAST_WEATHER},
        }
    )
    merged = base.merge(future, on=["city_id", "issue_ts"], how="inner", validate="one_to_one")

    # Target weather features come strictly from the target row's forecast columns.
    def target_forecast(name: str) -> pd.Series:
        column = f"target_{name}_fcst"
        if column not in merged.columns:
            return pd.Series(np.nan, index=merged.index)
        return merged[column]

    merged["temp_target"] = target_forecast("temp")
    merged["rh_target"] = target_forecast("rh")
    merged["wind_speed_target"] = target_forecast("wind_speed")
    rad = np.radians(target_forecast("wind_dir"))
    merged["wind_sin_target"] = np.sin(rad)
    merged["wind_cos_target"] = np.cos(rad)
    merged["rain_target"] = target_forecast("rain")
    merged = (
        merged.dropna(subset=["y"]).sort_values(["target_ts", "city_id"]).reset_index(drop=True)
    )
    return merged


def time_split(
    frame: pd.DataFrame, *, valid_days: int = 14, test_days: int = 14
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Chronological train/valid/test split on target_ts. Never shuffles across time."""
    ts = pd.to_datetime(frame["target_ts"], utc=True)
    end = ts.max()
    test_start = end - pd.Timedelta(days=test_days)
    valid_start = test_start - pd.Timedelta(days=valid_days)
    train = frame[ts < valid_start].reset_index(drop=True)
    valid = frame[(ts >= valid_start) & (ts < test_start)].reset_index(drop=True)
    test = frame[ts >= test_start].reset_index(drop=True)
    return train, valid, test


def regression_metrics(y_true: pd.Series | np.ndarray, y_pred: np.ndarray) -> dict[str, float]:
    y = np.asarray(y_true, dtype=float)
    p = np.asarray(y_pred, dtype=float)
    mask = np.isfinite(y) & np.isfinite(p)
    y, p = y[mask], p[mask]
    if len(y) == 0:
        return {"mae": float("nan"), "rmse": float("nan"), "bias": float("nan"), "n": 0.0}
    err = p - y
    return {
        "mae": round(float(np.mean(np.abs(err))), 3),
        "rmse": round(float(np.sqrt(np.mean(err**2))), 3),
        "bias": round(float(np.mean(err)), 3),
        "n": float(len(y)),
    }


def pinball_loss(y_true: pd.Series | np.ndarray, y_pred: np.ndarray, alpha: float) -> float:
    y = np.asarray(y_true, dtype=float)
    p = np.asarray(y_pred, dtype=float)
    diff = y - p
    return round(float(np.mean(np.maximum(alpha * diff, (alpha - 1) * diff))), 3)


def interval_coverage(y_true: pd.Series | np.ndarray, low: np.ndarray, high: np.ndarray) -> float:
    y = np.asarray(y_true, dtype=float)
    return round(float(np.mean((y >= low) & (y <= high))), 3)
