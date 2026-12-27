import numpy as np
import pandas as pd
import pytest
from conftest import make_synthetic_panel

from vayu.cities import CITIES
from vayu.features import (
    FEATURE_COLUMNS,
    add_issue_features,
    city_code_map,
    interval_coverage,
    make_supervised,
    pinball_loss,
    regression_metrics,
    time_split,
)


def test_lags_and_rolls_never_use_current_or_future_pm25():
    panel = make_synthetic_panel(CITIES[:2], days=8)
    features = add_issue_features(panel)
    delhi = features[features["city_id"] == "delhi"].reset_index(drop=True)
    # Lag 1 is the previous hour, not the current one.
    assert delhi.loc[10, "pm25_lag_1"] == pytest.approx(delhi.loc[9, "pm25"])
    # Rolling mean 24 uses only values before the current row (10 available here, min_periods=8).
    assert delhi.loc[10, "pm25_roll_mean_24"] == pytest.approx(delhi.loc[0:9, "pm25"].mean())
    assert delhi.loc[40, "pm25_roll_mean_24"] == pytest.approx(delhi.loc[16:39, "pm25"].mean())
    # Perturbing current PM2.5 must not move any roll statistic at the same timestamp.
    tampered = panel.copy()
    mask = (tampered["city_id"] == "delhi") & (tampered["ts"] == delhi.loc[10, "ts"])
    tampered.loc[mask, "pm25"] = 1900.0
    after = add_issue_features(tampered)
    row = after[(after["city_id"] == "delhi") & (after["ts"] == delhi.loc[10, "ts"])].iloc[0]
    roll_cols = [c for c in FEATURE_COLUMNS if c.startswith("pm25_roll")]
    np.testing.assert_allclose(
        row[roll_cols].astype(float), delhi.loc[10, roll_cols].astype(float), equal_nan=True
    )
    assert row["pm25_lag_1"] == delhi.loc[10, "pm25_lag_1"]


def test_future_pm25_mutation_does_not_change_issue_row_features():
    panel = make_synthetic_panel(CITIES[:2], days=6)
    base = make_supervised(panel, 24)
    issue_ts = base["issue_ts"].iloc[len(base) // 2]
    city_id = base.loc[len(base) // 2, "city_id"]
    original = base[(base["issue_ts"] == issue_ts) & (base["city_id"] == city_id)].iloc[0]

    tampered_panel = panel.copy()
    future = (tampered_panel["city_id"] == city_id) & (tampered_panel["ts"] > issue_ts)
    tampered_panel.loc[future, "pm25"] = 800.0
    tampered = make_supervised(tampered_panel, 24)
    row = tampered[(tampered["issue_ts"] == issue_ts) & (tampered["city_id"] == city_id)].iloc[0]
    for column in FEATURE_COLUMNS:
        assert row[column] == pytest.approx(original[column], nan_ok=True), column
    # The target itself does change, confirming the mutation hit real rows.
    assert row["y"] != original["y"]


def test_make_supervised_uses_target_time_forecast_weather_not_issue_weather():
    panel = make_synthetic_panel(CITIES[:1], days=6)
    panel.loc[:, "temp_fcst"] = np.arange(len(panel), dtype=float)  # unique marker per timestamp
    frame = make_supervised(panel, 24)
    row = frame.iloc[100]
    target_marker = panel.loc[panel["ts"] == row["target_ts"], "temp_fcst"].iloc[0]
    assert row["temp_target"] == pytest.approx(target_marker)
    assert row["temp_issue"] == pytest.approx(
        panel.loc[panel["ts"] == row["issue_ts"], "temp"].iloc[0]
    )
    # target_ts == issue_ts + horizon
    assert ((frame["target_ts"] - frame["issue_ts"]) == pd.Timedelta(hours=24)).all()


def test_no_rows_without_target_observation():
    panel = make_synthetic_panel(CITIES[:1], days=4)
    panel.loc[panel["ts"] >= panel["ts"].max() - pd.Timedelta(hours=23), "pm25"] = np.nan
    frame = make_supervised(panel, 24)
    assert frame["target_ts"].max() <= panel["ts"].max() - pd.Timedelta(hours=24)


def test_time_split_is_chronological_and_disjoint():
    frame = make_supervised(make_synthetic_panel(CITIES[:2], days=50), 24)
    train, valid, test = time_split(frame, valid_days=14, test_days=14)
    assert len(train) and len(valid) and len(test)
    assert train["target_ts"].max() < valid["target_ts"].min()
    assert valid["target_ts"].max() < test["target_ts"].min()
    assert len(train) + len(valid) + len(test) == len(frame)


def test_metrics_helpers():
    metrics = regression_metrics([10, 20, 30], [12, 18, 33])
    assert metrics == {"mae": 2.333, "rmse": 2.38, "bias": 1.0, "n": 3.0}
    assert pinball_loss([10, 20], [10, 20], 0.5) >= 0
    assert interval_coverage([5, 10, 15], [0, 9, 16], [10, 11, 20]) == round(2 / 3, 3)
    assert city_code_map(["b", "a", "b"]) == {"a": 0, "b": 1}
