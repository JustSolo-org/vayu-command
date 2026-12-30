from vayu.clients.firms import GLOBAL_BBOX, GLOBAL_FEEDS, downsample_fires


def _fire(lat: float, lon: float, frp: float, acquired_at: str) -> dict:
    return {
        "lat": lat,
        "lon": lon,
        "frp": frp,
        "confidence": "nominal",
        "satellite": "N20",
        "acquired_at": acquired_at,
    }


def test_global_feeds_cover_both_viirs_satellites_and_world_bbox():
    assert set(GLOBAL_FEEDS) == {"N20", "N21"}
    assert all("Global_24h" in url for url in GLOBAL_FEEDS.values())
    assert GLOBAL_BBOX == {"west": -180.0, "south": -90.0, "east": 180.0, "north": 90.0}


def test_downsample_keeps_strongest_fire_per_cell_and_caps_rows():
    rows = [
        _fire(10.1, 20.2, 5.0, "2026-12-30T01:00:00Z"),
        _fire(10.4, 20.4, 40.0, "2026-12-30T02:00:00Z"),  # same cell as above
        _fire(10.6, 20.9, 12.0, "2026-12-30T03:00:00Z"),  # different cell
        _fire(-33.9, 151.2, 30.0, "2026-12-30T00:00:00Z"),
        _fire(-33.7, 151.4, 60.0, "2026-12-30T04:00:00Z"),  # same cell, strongest overall
    ]
    reduced = downsample_fires(rows, cell_deg=0.5)
    assert len(reduced) == 3
    assert all(not (r["lat"] == 10.1 and r["lon"] == 20.2) for r in reduced)
    assert any(r["frp"] == 40.0 for r in reduced)
    assert any(r["frp"] == 12.0 for r in reduced)
    assert any(r["frp"] == 60.0 for r in reduced)
    assert all(r["frp"] != 30.0 for r in reduced)
    # Sorted by time ascending.
    assert [r["acquired_at"] for r in reduced] == sorted(r["acquired_at"] for r in reduced)

    capped = downsample_fires(rows, cell_deg=0.5, max_rows=1)
    assert len(capped) == 1 and capped[0]["frp"] == 60.0
    # Deterministic on repeat calls.
    assert downsample_fires(rows, cell_deg=0.5) == reduced
