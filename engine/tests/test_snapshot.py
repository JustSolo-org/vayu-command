from datetime import timedelta

from conftest import NOW, make_env

from vayu.cities import CITIES
from vayu.snapshot import GRID_HOURS, NOW_INDEX, SERIES_MAP, build_snapshot


def test_snapshot_payload_is_complete_and_offline_deterministic():
    chosen = list(CITIES[:3])
    envs = {
        city.id: make_env(city, NOW, base_pm=100.0 - 30 * i, phase=float(i))
        for i, city in enumerate(chosen)
    }
    payload = build_snapshot(
        now=NOW,
        envs=envs,
        fires=[
            {
                "lat": 30.1,
                "lon": 76.2,
                "frp": 14.0,
                "confidence": "high",
                "satellite": "N20",
                "acquiredAt": "2026-12-27T06:00:00Z",
            }
        ],
        wind_seeds=[[28.6, 77.2], [19.0, 72.8]],
        cities=chosen,
    )
    meta = payload["meta"]
    assert meta["now"] == "2026-12-27T09:00:00Z"
    assert meta["nowIndex"] == NOW_INDEX == 48
    assert len(meta["hours"]) == GRID_HOURS == 121
    assert meta["hours"][0] == "2026-12-25T09:00:00Z"
    assert meta["hours"][-1] == "2026-12-30T09:00:00Z"
    assert meta["provenance"]["isDemo"] is True
    assert meta["provenance"]["hasModelForecasts"] is False
    assert len(meta["limitations"]) >= 4
    assert len(meta["aqiBands"]) == 6
    assert payload["windSeeds"] == [[28.6, 77.2], [19.0, 72.8]]
    assert len(payload["fires"]) == 1 and payload["fires"][0]["acquiredAt"]

    assert [c["id"] for c in payload["cities"]] == ["delhi", "mumbai", "kolkata"]
    delhi = payload["cities"][0]
    for key in (*SERIES_MAP, "low", "high"):
        assert len(delhi["series"][key]) == 121, key
    low, high, pm = delhi["series"]["low"], delhi["series"]["high"], delhi["series"]["pm25"]
    assert low[:NOW_INDEX] == [None] * NOW_INDEX
    assert high[:NOW_INDEX] == [None] * NOW_INDEX
    assert all(value is not None for value in pm[NOW_INDEX : NOW_INDEX + 10])
    for idx in range(NOW_INDEX, 121):
        if pm[idx] is None:
            continue
        assert 0 <= low[idx] <= pm[idx] <= high[idx]
    # Band widens materially by +72h.
    width_now = high[NOW_INDEX] - low[NOW_INDEX]
    width_end = high[-1] - low[-1]
    assert width_end > width_now * 2

    national = payload["national"]
    assert national["citiesTotal"] == 3 and national["citiesReporting"] == 3
    assert len(national["medianSeries"]) == 121
    assert sum(national["bandCounts"].values()) == 3
    assert national["worstCityId"] == "delhi"
    assert national["maxPm25"] >= national["medianPm25"] >= 0


def test_snapshot_marks_missing_pollutant_honestly():
    chosen = list(CITIES[:1])
    env = make_env(chosen[0], NOW, base_pm=80.0)
    # Drop a future air-quality hour entirely: pm25 becomes None, band must follow.
    original_times = list(env.air.times)
    target_time = (NOW + timedelta(hours=30)).strftime("%Y-%m-%dT%H:%M")
    drop_idx = original_times.index(target_time)
    columns = {
        k: [v for j, v in enumerate(values) if j != drop_idx]
        for k, values in env.air.columns.items()
    }
    times = [t for j, t in enumerate(original_times) if j != drop_idx]
    from vayu.clients.open_meteo import CityEnvironment, HourlyData

    modified = CityEnvironment(
        chosen[0], HourlyData(times=times, columns=columns, units={}), env.weather
    )
    payload = build_snapshot(
        now=NOW, envs={"delhi": modified}, fires=[], wind_seeds=[[28.6, 77.2]], cities=chosen
    )
    series = payload["cities"][0]["series"]
    idx = NOW_INDEX + 30
    assert series["pm25"][idx] is None
    assert series["low"][idx] is None and series["high"][idx] is None
