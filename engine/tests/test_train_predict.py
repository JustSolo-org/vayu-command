from datetime import timedelta

import pytest
from conftest import NOW, make_env, make_synthetic_panel

from vayu.cities import CITIES
from vayu.features import HORIZONS, QUANTILES
from vayu.predict import forecast_rows_from_environments, load_model
from vayu.train import TrainConfig, train_all
from vayu.validate import iso_z


@pytest.fixture(scope="module")
def trained(tmp_path_factory: pytest.TempPathFactory):
    root = tmp_path_factory.mktemp("vayu_train")
    panel = make_synthetic_panel(CITIES[:4], days=96)
    config = TrainConfig(
        n_estimators=45,
        learning_rate=0.08,
        num_leaves=15,
        min_child_samples=25,
        early_stopping_rounds=15,
        valid_days=10,
        test_days=10,
    )
    manifest = train_all(panel, root / "models", version="test-v1", config=config)
    return root / "models", manifest


def test_manifest_and_model_files_are_complete(trained):
    model_dir, manifest = trained
    assert manifest["version"] == "test-v1"
    assert manifest["horizons"] == list(HORIZONS)
    assert manifest["quantiles"] == sorted(QUANTILES)
    assert set(manifest["files"]) == {"24", "48", "72"}
    for horizon in HORIZONS:
        assert set(manifest["files"][str(horizon)]) == {"0.1", "0.5", "0.9"}
        for filename in manifest["files"][str(horizon)].values():
            assert (model_dir / filename).exists()
        metrics = manifest["metrics"][str(horizon)]
        assert metrics["rows"]["valid"] > 0 and metrics["rows"]["test"] > 0
        assert metrics["crossing_rate"] == 0.0
        assert metrics["median"]["mae"] > 0
        assert metrics["baselines"]["persistence"]["n"] == metrics["median"]["n"]
        assert metrics["interval"]["empirical_coverage"] is not None
        assert "vs_persistence_mae_pct" in metrics
        assert len(metrics["by_city"]) == 4
    assert (model_dir / "manifest.json").exists()


def test_predictions_are_coherent_and_aligned(trained):
    model_dir, manifest = trained
    envs = {
        city.id: make_env(city, NOW, base_pm=80.0 + 20 * i, phase=float(i + 1))
        for i, city in enumerate(CITIES[:4])
    }
    rows = forecast_rows_from_environments(
        envs=envs, observation_rows=[], now=NOW, model_dir=model_dir
    )
    assert len(rows) == 4 * 3
    assert {row["target_ts"] for row in rows} == {iso_z(NOW + timedelta(hours=h)) for h in HORIZONS}
    for row in rows:
        assert row["issued_at"] == iso_z(NOW)
        assert row["model_version"] == "test-v1"
        assert 0.0 <= row["low"] <= row["pm25"] <= row["high"]
        assert row["pm25"] < 1000
    loaded = load_model(model_dir)
    assert loaded.version == "test-v1"
    assert sorted(loaded.boosters) == list(HORIZONS)
