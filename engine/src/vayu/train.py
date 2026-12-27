"""Quantile LightGBM training with rolling-origin-aware, time-ordered evaluation.

The tests are deliberately strict about time: train < validation < test, with baselines reported
on the same held-out rows so "beats persistence" is never claimed on a different slice.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd

from vayu.features import (
    FEATURE_COLUMNS,
    HORIZONS,
    QUANTILES,
    city_code_map,
    interval_coverage,
    make_supervised,
    pinball_loss,
    regression_metrics,
    time_split,
)


@dataclass(frozen=True)
class TrainConfig:
    horizons: tuple[int, ...] = HORIZONS
    quantiles: tuple[float, ...] = QUANTILES
    n_estimators: int = 500
    learning_rate: float = 0.04
    num_leaves: int = 31
    min_child_samples: int = 40
    early_stopping_rounds: int = 50
    valid_days: int = 14
    test_days: int = 14
    seed: int = 42
    n_jobs: int = -1


def _qtag(q: float) -> str:
    return f"{int(round(q * 100)):02d}"


def _make_regressor(config: TrainConfig, alpha: float) -> lgb.LGBMRegressor:
    return lgb.LGBMRegressor(
        objective="quantile",
        alpha=alpha,
        n_estimators=config.n_estimators,
        learning_rate=config.learning_rate,
        num_leaves=config.num_leaves,
        min_child_samples=config.min_child_samples,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.8,
        reg_lambda=1.0,
        random_state=config.seed,
        n_jobs=config.n_jobs,
        verbosity=-1,
    )


def _with_baselines(pred: dict[str, np.ndarray], test: pd.DataFrame) -> dict[str, np.ndarray]:
    baselines = dict(pred)
    if "pm25_lag_1" in test:
        baselines["persistence"] = test["pm25_lag_1"].to_numpy(dtype=float)
    if "pm25_lag_24" in test:
        baselines["same_hour_yesterday"] = test["pm25_lag_24"].to_numpy(dtype=float)
    return baselines


def train_horizon(
    df: pd.DataFrame,
    horizon: int,
    config: TrainConfig,
    model_dir: Path,
    version: str,
) -> tuple[dict[str, Any], dict[str, str]]:
    frame = make_supervised(df, horizon)
    if frame.empty:
        raise ValueError(
            f"No supervised rows for horizon {horizon}; check timestamps and data volume"
        )
    train, valid, test = time_split(frame, valid_days=config.valid_days, test_days=config.test_days)
    if train.empty or valid.empty or test.empty:
        raise ValueError(
            f"Time split empty for horizon {horizon}: "
            f"train={len(train)} valid={len(valid)} test={len(test)}"
        )

    features = list(FEATURE_COLUMNS)
    X_train, y_train = train[features], train["y"]
    X_valid, y_valid = valid[features], valid["y"]
    X_test, y_test = test[features], test["y"]

    model_files: dict[str, str] = {}
    test_preds: dict[str, np.ndarray] = {}
    for q in config.quantiles:
        regressor = _make_regressor(config, q)
        regressor.fit(
            X_train,
            y_train,
            eval_X=(X_valid,),
            eval_y=(y_valid,),
            eval_metric="l1",
            callbacks=[
                lgb.early_stopping(config.early_stopping_rounds, verbose=False),
                lgb.log_evaluation(0),
            ],
        )
        filename = f"pm25_h{horizon}_q{_qtag(q)}.txt"
        regressor.booster_.save_model(str(model_dir / filename))
        model_files[str(q)] = filename
        test_preds[str(q)] = regressor.predict(X_test)

    low = test_preds[str(min(config.quantiles))]
    high = test_preds[str(max(config.quantiles))]
    median_q = min(config.quantiles, key=lambda q: abs(q - 0.5))
    median = test_preds[str(median_q)]
    # Enforce coherent quantiles after quantile crossing.
    low_c, high_c = np.minimum(low, high), np.maximum(low, high)
    median_c = np.clip(median, low_c, high_c)

    metrics: dict[str, Any] = {
        "rows": {"train": int(len(train)), "valid": int(len(valid)), "test": int(len(test))},
        "median": regression_metrics(y_test, median_c),
        "raw_median": regression_metrics(y_test, median),
        "pinball": {str(q): pinball_loss(y_test, test_preds[str(q)], q) for q in config.quantiles},
        "interval": {
            "nominal_coverage": round(max(config.quantiles) - min(config.quantiles), 2),
            "empirical_coverage": interval_coverage(y_test, low_c, high_c),
            "mean_width": round(float(np.mean(high_c - low_c)), 2),
        },
        "baselines": {
            name: regression_metrics(y_test, values)
            for name, values in _with_baselines(test_preds, test).items()
            if name not in {str(q) for q in config.quantiles}
        },
        "crossing_rate": round(float(np.mean(low > high)), 4),
    }
    persistence_mae = metrics["baselines"].get("persistence", {}).get("mae")
    if persistence_mae and math.isfinite(persistence_mae):
        metrics["vs_persistence_mae_pct"] = round(
            (metrics["median"]["mae"] - persistence_mae) / persistence_mae * 100.0, 2
        )

    # Per-city MAE for the median model, for the report and error analysis.
    by_city: dict[str, dict[str, float]] = {}
    for city_id, idx in test.groupby("city_id").groups.items():
        city_true = y_test.loc[idx]
        city_pred = median_c[test.index.get_indexer(idx)]
        persist = test.loc[idx, "pm25_lag_1"].dropna()
        city_metrics = regression_metrics(city_true, city_pred)
        city_metrics["persistence_mae"] = regression_metrics(city_true.loc[persist.index], persist)[
            "mae"
        ]
        by_city[str(city_id)] = city_metrics
    metrics["by_city"] = by_city

    return metrics, model_files


def train_all(
    df: pd.DataFrame,
    model_dir: str | Path,
    *,
    version: str | None = None,
    config: TrainConfig | None = None,
) -> dict[str, Any]:
    """Train quantile models for every horizon and write a versioned manifest."""
    config = config or TrainConfig()
    model_dir = Path(model_dir)
    model_dir.mkdir(parents=True, exist_ok=True)
    version = version or datetime.now(timezone.utc).strftime("vayu-lgbm-%Y%m%d%H%M%S")

    # Persisted manifest keeps the training schema; quantiles are ordered low -> high.
    ordered_quantiles = tuple(sorted(config.quantiles))
    manifest: dict[str, Any] = {
        "version": version,
        "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "framework": "lightgbm",
        "objective": "quantile",
        "horizons": list(config.horizons),
        "quantiles": list(ordered_quantiles),
        "features": list(FEATURE_COLUMNS),
        "city_codes": city_code_map(df["city_id"].astype(str)),
        "files": {},
        "metrics": {},
    }
    for horizon in config.horizons:
        metrics, files = train_horizon(df, horizon, config, model_dir, version)
        manifest["files"][str(horizon)] = files
        manifest["metrics"][str(horizon)] = metrics
    (model_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest
