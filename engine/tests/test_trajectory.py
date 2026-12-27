from datetime import datetime, timezone

import pytest

from vayu.trajectory import (
    WindObservation,
    angular_difference,
    back_trajectory,
    bearing_deg,
    compass_16,
    haversine_km,
    idw_wind,
    summarise_trajectory,
    upwind_fires,
    wind_uv,
)

START = datetime(2026, 12, 27, 9, tzinfo=timezone.utc)


def test_wind_from_west_blows_east():
    u, v = wind_uv(10.0, 270.0)
    assert u == pytest.approx(10.0, abs=1e-9)
    assert v == pytest.approx(0.0, abs=1e-9)
    u, v = wind_uv(5.0, 0.0)  # from north -> blowing south
    assert u == pytest.approx(0.0, abs=1e-9)
    assert v == pytest.approx(-5.0, abs=1e-9)


def test_back_trajectory_with_westerlies_travels_west():
    def wind_at(_t, _lat, _lon):
        return wind_uv(8.0, 270.0)

    points = back_trajectory(28.6, 77.2, START, wind_at, hours=48, step_minutes=30, steering=0.6)
    assert len(points) == 97
    assert points[0].hours_ago == 0
    assert points[-1].hours_ago == 48
    # Air arriving in Delhi under westerlies came from the west.
    assert points[-1].lon < 77.2 - 5.0
    assert points[-1].lat == pytest.approx(28.6, abs=1e-6)
    summary = summarise_trajectory(points, 28.6, 77.2)
    assert 250.0 < summary.bearing_deg < 290.0
    assert summary.compass in {"W", "WSW", "WNW"}
    assert summary.distance_km > 500.0


def test_back_trajectory_handles_missing_wind_gracefully():
    points = back_trajectory(28.6, 77.2, START, lambda *_: None, hours=6)
    assert len(points) == 13
    assert all(p.lon == 77.2 for p in points)


def test_idw_blends_vectors_and_respects_radius():
    observations = [
        WindObservation(28.6, 77.2, 4.0, 270.0),
        WindObservation(19.0, 72.8, 2.0, 90.0),
    ]
    near = idw_wind(28.7, 77.2, observations, radius_km=200)
    assert near is not None
    u, v = near
    assert u > 2.0  # dominated by the nearby westerly
    assert idw_wind(0.0, 0.0, observations, radius_km=200) is None


def test_upwind_fires_selects_the_source_side_of_the_city():
    fires = [
        {"lat": 28.6, "lon": 76.0, "frp": 12.0},  # west: upwind under westerlies
        {"lat": 28.6, "lon": 78.5, "frp": 50.0},  # east: downwind
        {"lat": 29.8, "lon": 77.2, "frp": 30.0},  # north: crosswind
    ]
    hits = upwind_fires(28.6, 77.2, fires, wind_direction_deg=270.0, max_km=400, cone_deg=45)
    assert [f["lon"] for f in hits] == [76.0]


def test_geodesy_sanity():
    assert haversine_km(28.6139, 77.2090, 19.0760, 72.8777) == pytest.approx(1150, abs=40)
    assert bearing_deg(28.6, 77.2, 28.6, 76.0) == pytest.approx(270.0, abs=0.5)
    assert compass_16(0) == "N"
    assert compass_16(269) == "W"
    assert angular_difference(359, 1) == 2
