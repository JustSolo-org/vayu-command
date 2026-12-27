"""Inference: turn fresh Open-Meteo environments into 24/48/72-hour quantile forecasts.

The feature builder is the *same* code used for training (``add_issue_features``), so there is
no separate "online feature pipeline" that can silently drift from offline training.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd

from vayu.clients.open_meteo import CityEnvironment
from vayu.features import FEATURE_COLUMNS, FORECAST_WEATHER, HORIZONS, add_issue_features
from vayu.ingest import assemble_window
from vayu.validate import iso_z, utc_now_hour

log = logging.getLogger(__name__)

TARGET_FEATURE_COLUMNS = (
    "temp_target",
    "rh_target",
    "wind_speed_target",
    "wind_sin_target",
    "wind_cos_target",
    "rain_target",
)


@dataclass(frozen=True)
class LoadedModel:
    """A trained model bundle loaded from ``manifest.json`` plus LightGBM text boosters."""

    manifest: dict[str, Any]
    version: str
    features: list[str]
    horizons: list[int]
    quantiles: list[float]
    boosters: dict[int, dict[float, lgb.Booster]]
    city_codes: dict[str, int]


def load_model(model_dir: str | Path) -> LoadedModel:
    model_dir = Path(model_dir)
    manifest_path = model_dir / "manifest.json"
    if not manifest_path.exists():
        raise FileNotFoundError(f"No model manifest at {manifest_path}. Run `vayu train` first.")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    features = list(manifest.get("features") or FEATURE_COLUMNS)
    if features != list(FEATURE_COLUMNS):
        raise ValueError("Manifest feature list does not match this engine's FEATURE_COLUMNS")
    boosters: dict[int, dict[float, lgb.Booster]] = {}
    for horizon_key, files in manifest.get("files", {}).items():
        horizon = int(horizon_key)
        boosters[horizon] = {}
        for quantile_key, filename in files.items():
            boosters[horizon][float(quantile_key)] = lgb.Booster(
                model_file=str(model_dir / filename)
            )
    if not boosters:
        raise ValueError("Model manifest has no boosters")
    return LoadedModel(
        manifest=manifest,
        version=str(manifest["version"]),
        features=features,
        horizons=sorted(boosters),
        quantiles=sorted(float(q) for q in manifest.get("quantiles", [])),
        boosters=boosters,
        city_codes={str(k): int(v) for k, v in manifest.get("city_codes", {}).items()},
    )


def _environment_history(env: CityEnvironment, now: datetime, max_horizon: int) -> pd.DataFrame:
    """Assemble a per-city hourly frame from 72h before issue to the furthest target hour."""
    start = now - timedelta(hours=72)
    end = now + timedelta(hours=max_horizon)
    grid, columns, _issues = assemble_window(env, start, end)
    frame = pd.DataFrame(
        {
            "ts": grid,
            "city_id": env.city.id,
            "pm25": columns["pm25"],
            "temp": columns["temp"],
            "rh": columns["humidity"],
            "wind_speed": columns["wind_speed"],
            "wind_dir": columns["wind_dir"],
            "rain": columns["rain"],
        }
    )
    # Weather forecast valid at each timestamp. Training uses the same column names; at inference
    # the target-row values are pulled from this forecast array, never from future PM2.5.
    for name in FORECAST_WEATHER:
        frame[f"{name}_fcst"] = frame[name]
    return frame


def build_inference_frame(
    envs: dict[str, CityEnvironment],
    now: datetime,
    *,
    horizons: list[int] | tuple[int, ...] = HORIZONS,
    city_codes: dict[str, int] | None = None,
) -> pd.DataFrame:
    """One feature row per city x horizon, all anchored at ``now``."""
    now = utc_now_hour(now)
    rows: list[dict[str, Any]] = []
    target_columns = list(TARGET_FEATURE_COLUMNS)
    for city_id, env in envs.items():
        frame = _environment_history(env, now, max(horizons))
        features = add_issue_features(frame)
        issue = features.loc[features["ts"] == now]
        if issue.empty:
            raise ValueError(f"No issue-hour row for {city_id} at {iso_z(now)}")
        issue_row = issue.iloc[0]
        for horizon in horizons:
            target = features.loc[features["ts"] == now + timedelta(hours=horizon)]
            if target.empty:
                raise ValueError(f"No forecast-weather row for {city_id} at +{horizon}h")
            row = issue_row.to_dict()
            target_row = target.iloc[0]
            for column in target_columns:
                row[column] = target_row[column]
            row["horizon"] = int(horizon)
            row["issue_ts"] = now
            row["target_ts"] = now + timedelta(hours=horizon)
            rows.append(row)
    result = pd.DataFrame(rows)
    if city_codes is not None:
        result["city_code"] = (
            result["city_id"].astype(str).map(city_codes).fillna(-1).astype("int32")
        )
    return result


def predict_frame(frame: pd.DataFrame, model: LoadedModel) -> list[dict[str, Any]]:
    """Predict quantile bands for each row's ``horizon`` and return API-ready records."""
    records: list[dict[str, Any]] = []
    low_q, high_q = min(model.quantiles), max(model.quantiles)
    median_q = min(model.quantiles, key=lambda q: abs(q - 0.5))
    for horizon, group in frame.groupby("horizon", sort=True):
        horizon_int = int(horizon)
        if horizon_int not in model.boosters:
            raise ValueError(f"No trained boosters for horizon {horizon_int}")
        X = group[model.features]
        preds = {q: model.boosters[horizon_int][q].predict(X) for q in model.quantiles}
        low = preds[low_q]
        high = preds[high_q]
        median = preds[median_q]
        low, high = np.maximum(0.0, np.minimum(low, high)), np.maximum(0.0, np.maximum(low, high))
        median = np.clip(median, low, high)
        for idx, (_, row) in enumerate(group.iterrows()):
            records.append(
                {
                    "city_id": str(row["city_id"]),
                    "issued_at": iso_z(utc_now_hour(row["issue_ts"])),
                    "target_ts": iso_z(pd.Timestamp(row["target_ts"]).to_pydatetime()),
                    "pm25": round(float(median[idx]), 2),
                    "low": round(float(low[idx]), 2),
                    "high": round(float(high[idx]), 2),
                    "model_version": model.version,
                }
            )
    records.sort(key=lambda r: (r["city_id"], r["target_ts"]))
    return records


def forecast_rows_from_environments(
    *,
    envs: dict[str, CityEnvironment],
    now: datetime,
    model_dir: str | Path,
    observation_rows: list[dict[str, Any]] | None = None,
    horizons: list[int] | tuple[int, ...] | None = None,
) -> list[dict[str, Any]]:
    """Build DB-ready forecast rows. ``observation_rows`` is accepted for interface symmetry."""
    del observation_rows  # features are rebuilt from the authoritative raw environments
    model = load_model(model_dir)
    frame = build_inference_frame(
        envs,
        now,
        horizons=list(horizons or model.horizons),
        city_codes=model.city_codes,
    )
    return predict_frame(frame, model)
