from datetime import timedelta

from conftest import NOW, make_env

from vayu.cities import CITIES, WORLD_CITIES
from vayu.snapshot import GRID_HOURS, NOW_INDEX, SERIES_MAP, build_snapshot


def test_snapshot_payload_is_complete_and_offline_deterministic():
    chosen = list(CITIES[:3])
    carbon = {"world": {"year": 2025}, "meta": {"generatedAt": "2026-12-27T09:10:00Z"}}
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
        carbon=carbon,
    )
    meta = payload["meta"]
    assert payload["schemaVersion"] == 2
    assert meta["scope"] == "india+world"
    assert meta["carbon"] == {
        "year": 2025,
        "generatedAt": "2026-12-27T09:10:00Z",
        "source": "OWID",
        "licence": "CC BY 4.0",
    }
    assert meta["provenance"]["gasModelled"] and meta["provenance"]["carbon"]
    assert any("Our World in Data" in source["name"] for source in meta["sources"])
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
    assert delhi["country"] == "IN" and delhi["scope"] == "india"
    assert delhi["region"] is None
    for key in (*SERIES_MAP, "low", "high"):
        assert len(delhi["series"][key]) == 121, key
    for key in ("co2Ppm", "ch4", "aod", "dust"):
        assert key in SERIES_MAP
        assert all(value is not None for value in delhi["series"][key])
    assert 250 <= delhi["series"]["co2Ppm"][NOW_INDEX] <= 1500
    assert 500 <= delhi["series"]["ch4"][NOW_INDEX] <= 5000
    assert 0 <= delhi["series"]["aod"][NOW_INDEX] <= 10
    assert 0 <= delhi["series"]["dust"][NOW_INDEX] <= 10000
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


def test_national_summary_is_india_only_when_world_cities_present():
    india = list(CITIES[:2])
    world = [WORLD_CITIES[0], WORLD_CITIES[1]]
    chosen = india + world
    envs = {
        city.id: make_env(city, NOW, base_pm=90.0, phase=float(i % 3))
        for i, city in enumerate(chosen)
    }
    payload = build_snapshot(
        now=NOW,
        envs=envs,
        fires=[],
        wind_seeds=[[28.6, 77.2]],
        cities=chosen,
    )
    assert payload["national"]["citiesTotal"] == 2
    assert payload["national"]["citiesReporting"] == 2
    scopes = {c["id"]: c["scope"] for c in payload["cities"]}
    assert scopes[india[0].id] == "india" and scopes[world[0].id] == "world"
    world_city = payload["cities"][-1]
    assert world_city["country"] == world[-1].country and world_city["region"]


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
