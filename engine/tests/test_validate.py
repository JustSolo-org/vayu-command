from datetime import datetime, timezone

from vayu.validate import (
    clean_series,
    iso_z,
    normalise_confidence,
    parse_utc,
    unit_ppm_to_ugm3,
    utc_now_hour,
)


def test_clean_series_drops_out_of_range_and_flags_without_clamping():
    cleaned, issues = clean_series("pm25", [12.5, -1, 2500, None, "bad", 42.12345])
    assert cleaned == [12.5, None, None, None, None, 42.123]
    assert len(issues) == 3
    assert {i.message for i in issues} == {"outside [0.0, 2000.0]", "not numeric"}


def test_wind_direction_wraps_instead_of_dropping():
    cleaned, issues = clean_series("wind_dir", [-10, 360, 370, 720])
    assert cleaned == [350.0, 0.0, 10.0, 0.0]
    assert issues == []


def test_non_finite_values_are_dropped():
    cleaned, issues = clean_series("temp", [float("nan"), float("inf"), 25.0])
    assert cleaned == [None, None, 25.0]
    assert [i.message for i in issues] == ["not finite", "not finite"]


def test_utc_helpers_are_strict_and_floor_to_hour():
    now = utc_now_hour(datetime(2026, 12, 27, 9, 43, 12, tzinfo=timezone.utc))
    assert iso_z(now) == "2026-12-27T09:00:00Z"
    naive = parse_utc("2026-12-27T09:00")
    assert naive.tzinfo == timezone.utc
    with_offset = parse_utc("2026-12-27T14:30:00+05:30")
    assert iso_z(with_offset) == "2026-12-27T09:00:00Z"


def test_confidence_normalisation():
    assert normalise_confidence("low") == "low"
    assert normalise_confidence("H") == "high"
    assert normalise_confidence("n") == "nominal"
    assert normalise_confidence("85") == "high"
    assert normalise_confidence(None) == "nominal"


def test_ppm_to_microgram_conversion_at_reference():
    # 24.45 L/mol at 25 C, 1 atm: 1 ppm NO2 (46.0055 g/mol) ~ 1881.5 ug/m3.
    value = unit_ppm_to_ugm3("no2", 1.0, molar_mass=46.0055, temp_c=25.0)
    assert abs(value - 1881.6) < 1.0
