from datetime import datetime, timezone

from vayu.cities import SOUTH_ASIA_BBOX
from vayu.snapshot import aqi_band, forecast_band

BBOX = SOUTH_ASIA_BBOX

HEADER = (
    "latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,"
    "confidence,version,bright_ti5,frp,daynight\n"
)
SAMPLE = (
    HEADER
    + "30.1234,76.4567,331.2,0.4,0.4,2026-12-27,1015,N20,VIIRS,high,2.0NRT,295.1,24.6,D\n"
    + "30.1234,76.4567,331.2,0.4,0.4,2026-12-27,1015,N20,VIIRS,high,2.0NRT,295.1,24.6,D\n"
    + "30.5000,77.0000,320.0,0.4,0.4,2026-12-27,0900,N21,VIIRS,low,2.0NRT,290.0,3.0,D\n"
    + "40.0000,76.0000,320.0,0.4,0.4,2026-12-27,0900,N21,VIIRS,high,2.0NRT,290.0,3.0,D\n"
    + "20.0000,85.0000,310.0,0.4,0.4,2026-12-26,0530,SNPP,VIIRS,nominal,2.0NRT,289.0,8.4,N\n"
    + "21.0000,86.0000,310.0,0.4,0.4,2026-12-20,0530,SNPP,VIIRS,high,2.0NRT,289.0,8.4,N\n"
    + "not-a-lat,76.0,300,0.4,0.4,2026-12-27,0900,N20,VIIRS,high,2.0NRT,290,1.0,D\n"
)


def test_parse_firms_csv_filters_dedupes_and_parses_utc():
    from vayu.clients.firms import parse_firms_csv

    now = datetime(2026, 12, 27, 12, 0, tzinfo=timezone.utc)
    rows = parse_firms_csv(SAMPLE, bbox=BBOX, now=now, max_age_hours=36)
    assert len(rows) == 2
    first, second = rows
    assert first["acquired_at"] == "2026-12-26T05:30:00Z"
    assert first["satellite"] == "SNPP" and first["confidence"] == "nominal"
    assert first["lat"] == 20.0 and first["lon"] == 85.0 and first["frp"] == 8.4
    assert second["acquired_at"] == "2026-12-27T10:15:00Z"
    assert second["confidence"] == "high" and second["frp"] == 24.6
    # Low-confidence, out-of-bbox, stale and malformed rows never make it through.
    assert all(r["lat"] != 30.5 for r in rows)
    assert all(r["lat"] != 40.0 for r in rows)


def test_parse_firms_keeps_low_confidence_when_asked():
    from vayu.clients.firms import parse_firms_csv

    now = datetime(2026, 12, 27, 12, 0, tzinfo=timezone.utc)
    rows = parse_firms_csv(SAMPLE, bbox=BBOX, now=now, max_age_hours=36, drop_low_confidence=False)
    assert len(rows) == 3
    assert any(r["confidence"] == "low" for r in rows)


def test_empty_and_header_only_feeds_are_safe():
    from vayu.clients.firms import parse_firms_csv

    assert parse_firms_csv(HEADER, bbox=BBOX) == []
    assert parse_firms_csv("", bbox=BBOX) == []


def test_aqi_band_boundaries_match_cpcb_pm25_subindex():
    assert aqi_band(0)["id"] == "good"
    assert aqi_band(30)["id"] == "good"
    assert aqi_band(30.1)["id"] == "satisfactory"
    assert aqi_band(60)["id"] == "satisfactory"
    assert aqi_band(90)["id"] == "moderate"
    assert aqi_band(120)["id"] == "poor"
    assert aqi_band(250)["id"] == "very-poor"
    assert aqi_band(250.1)["id"] == "severe"
    assert aqi_band(None) is None


def test_forecast_band_widens_with_lead_and_stays_positive():
    low0, high0 = forecast_band(100.0, 0)
    low24, high24 = forecast_band(100.0, 24)
    low72, high72 = forecast_band(100.0, 72)
    assert 0 <= low0 < 100 < high0
    assert (high24 - low24) > (high0 - low0)
    assert (high72 - low72) > (high24 - low24)
    low_small, _ = forecast_band(1.0, 72)
    assert low_small == 0.0
    assert forecast_band(0.0, 48)[0] == 0.0
