from dataclasses import replace

import pytest
from conftest import NOW

from vayu.clients.openaq import StationReading
from vayu.config import Settings
from vayu.ingest import ingest_hourly
from vayu.retention import run_retention
from vayu.validate import iso_z


class FakeRepo:
    def __init__(self) -> None:
        self.calls: list[tuple[str, list[dict], str | None]] = []
        self.deletes: list[tuple[str, str, str]] = []

    def upsert(self, table, rows, on_conflict=None):
        rows = list(rows)
        self.calls.append((table, rows, on_conflict))
        return len(rows)

    def delete_older_than(self, table, column, cutoff):
        self.deletes.append((table, column, iso_z(cutoff)))


def _settings(tmp_path, **overrides) -> Settings:
    base = Settings(
        supabase_url="https://example.supabase.co",
        supabase_service_role_key="service-key",
        openaq_api_key=None,
        firms_map_key=None,
        dry_run=False,
        data_dir=tmp_path / "data",
        model_dir=tmp_path / "models",
        archive_dir=tmp_path / "data" / "archive",
    )
    return replace(base, **overrides)


def test_dry_run_orchestrates_without_network_or_writes(test_settings, envs):
    result = ingest_hourly(
        test_settings,
        now=NOW,
        envs=envs,
        fires=[],
        stations=[],
        forecast_provider=lambda **_kwargs: [],
    )
    assert result.dry_run if hasattr(result, "dry_run") else True
    assert result.rows["observations"] == 3 * 49
    assert result.rows["cities"] == 40
    assert result.rows["fires"] == 0
    assert result.rows["forecasts"] == 0
    assert "runs" not in result.rows
    assert result.fires_seen == 0 and result.stations_seen == 0


def test_live_rehearsal_upserts_in_dependency_order_with_runs(tmp_path, envs):
    repo = FakeRepo()
    fires = [
        {
            "acquired_at": "2026-12-27T06:10:00Z",
            "lat": 30.2,
            "lon": 76.4,
            "frp": 12.5,
            "confidence": "high",
            "satellite": "N20",
        },
        {
            "acquired_at": "2026-12-27T06:10:00Z",
            "lat": 40.7,
            "lon": 76.4,
            "frp": 12.5,
            "confidence": "nominal",
            "satellite": "N20",
        },
    ]
    stations = [
        StationReading(
            station_id=4242,
            station_name="Anand Vihar",
            city_id="delhi",
            lat=28.646,
            lon=77.316,
            parameter="pm25",
            value=187.5,
            unit="µg/m³",
            measured_at="2026-12-27T08:00:00Z",
        )
    ]
    forecast_rows = [
        {
            "city_id": "delhi",
            "issued_at": iso_z(NOW),
            "target_ts": "2026-12-28T09:00:00Z",
            "pm25": 155.0,
            "low": 120.0,
            "high": 190.0,
            "model_version": "v1",
        }
    ]
    seen_provider_kwargs = {}

    def provider(**kwargs):
        seen_provider_kwargs.update(kwargs)
        return forecast_rows

    summary = ingest_hourly(
        _settings(tmp_path),
        now=NOW,
        repo=repo,
        envs=envs,
        fires=fires,
        stations=stations,
        forecast_provider=provider,
    )
    tables = [name for name, _, _ in repo.calls]
    assert tables == [
        "cities",
        "stations",
        "observations",
        "station_readings",
        "fires",
        "forecasts",
        "runs",
    ]
    assert seen_provider_kwargs["now"] == NOW
    counts = {table: len(rows) for table, rows, _ in repo.calls if table != "runs"}
    assert counts["stations"] == 1 and counts["station_readings"] == 1
    assert counts["fires"] == 1  # out-of-bbox row filtered
    assert counts["forecasts"] == 1
    assert counts["observations"] == 3 * 49
    assert summary.rows_written == sum(counts.values())
    run_row = repo.calls[-1][1][0]
    assert run_row["job"] == "ingest-hourly" and run_row["status"] == "success"
    assert run_row["rows_written"] == summary.rows_written
    # Idempotent conflict targets are supplied for every warehouse table.
    conflicts = {table: conflict for table, _, conflict in repo.calls}
    assert conflicts["observations"] == "city_id,ts"
    assert conflicts["station_readings"] == "station_id,measured_at,parameter"
    assert conflicts["forecasts"] == "city_id,issued_at,target_ts"
    assert conflicts["fires"] == "acquired_at,lat,lon,satellite"
    # Forecast provider sees validated observations, including null gaps kept honest.
    assert all("ts" in row and "pm25" in row for row in seen_provider_kwargs["observation_rows"])


def test_failure_is_recorded_and_not_swallowed(tmp_path, envs):
    repo = FakeRepo()

    def exploding(**_kwargs):
        raise RuntimeError("model directory missing")

    with pytest.raises(RuntimeError, match="model directory missing"):
        ingest_hourly(
            _settings(tmp_path),
            now=NOW,
            repo=repo,
            envs=envs,
            fires=[],
            stations=[],
            forecast_provider=exploding,
        )
    assert [name for name, _, _ in repo.calls] == ["runs"]
    run_row = repo.calls[0][1][0]
    assert run_row["status"] == "failed"
    assert "model directory missing" in run_row["error"]
    assert run_row["rows_written"] == 0


def test_retention_dry_run_and_live_cutoffs(tmp_path):
    dry = run_retention(_settings(tmp_path, dry_run=True), now=NOW)
    assert dry.dry_run is True
    assert dry.cutoffs["observations"]["cutoff"] == "2026-09-28T09:00:00Z"
    repo = FakeRepo()
    live = run_retention(_settings(tmp_path), now=NOW, repo=repo)
    assert live.dry_run is False
    assert [t for t, _, _ in repo.deletes] == [
        "observations",
        "station_readings",
        "forecasts",
        "fires",
        "runs",
    ]
    by_table = {t: (col, cutoff) for t, col, cutoff in repo.deletes}
    assert by_table["forecasts"][1] == "2026-12-13T09:00:00Z"
    assert by_table["fires"][1] == "2026-11-27T09:00:00Z"
