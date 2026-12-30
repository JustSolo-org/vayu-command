import pandas as pd
import pytest

from vayu.carbon import (
    CO2_REQUIRED,
    SECTOR_COLUMN_MAP,
    SECTOR_REQUIRED,
    build_carbon_from_frames,
)


def _sector_row(entity: str, code: str, year: int, **values: float) -> dict:
    row = {"Entity": entity, "Code": code, "Year": year}
    row.update({column: values.get(column) for column in SECTOR_COLUMN_MAP})
    return row


def _frames():
    co2_rows = [
        {
            "iso_code": "IND",
            "country": "India",
            "year": 1990,
            "population": 870_000_000.0,
            "co2": 1500.0,
        },
        {
            "iso_code": "IND",
            "country": "India",
            "year": 2024,
            "population": 1_450_000_000.0,
            "co2": 2900.0,
            "total_ghg": 4000.0,
            "methane": 800.0,
            "nitrous_oxide": 300.0,
        },
        {
            "iso_code": "IND",
            "country": "India",
            "year": 2025,
            "population": 1_460_000_000.0,
            "co2": 3000.0,
            "co2_per_capita": 2.055,
            "share_global_co2": 7.9,
            "cumulative_co2": 60000.0,
            "coal_co2": 2000.0,
            "oil_co2": 700.0,
            "gas_co2": 100.0,
            "cement_co2": 100.0,
            "flaring_co2": 0.0,
            "land_use_change_co2": 100.0,
        },
        {
            "iso_code": "USA",
            "country": "United States",
            "year": 1990,
            "population": 250_000_000.0,
            "co2": 5000.0,
        },
        {
            "iso_code": "USA",
            "country": "United States",
            "year": 2024,
            "population": 340_000_000.0,
            "co2": 4900.0,
            "total_ghg": 6000.0,
            "methane": 700.0,
            "nitrous_oxide": 400.0,
        },
        {
            "iso_code": "USA",
            "country": "United States",
            "year": 2025,
            "population": 341_000_000.0,
            "co2": 5000.0,
            "co2_per_capita": 14.66,
            "share_global_co2": 13.2,
            "cumulative_co2": 420000.0,
            "coal_co2": 800.0,
            "oil_co2": 2000.0,
            "gas_co2": 2000.0,
        },
        {
            "iso_code": "XYZ",
            "country": "No CO2 Land",
            "year": 2025,
            "population": 100.0,
        },
        {
            "iso_code": "",
            "country": "World",
            "year": 2025,
            "population": 8_000_000_000.0,
            "co2": 38000.0,
        },
    ]
    co2_df = pd.DataFrame(co2_rows)
    for column in CO2_REQUIRED:
        if column not in co2_df.columns:
            co2_df[column] = float("nan")

    sector_rows = [
        _sector_row(
            "India",
            "IND",
            2022,
            **{"Electricity and heat": 1_000_000_000.0, "Transport": 100_000_000.0},
        ),
        _sector_row(
            "India",
            "IND",
            2023,
            **{"Electricity and heat": 2_000_000_000.0, "Transport": 500_000_000.0},
        ),
        _sector_row(
            "United States",
            "USA",
            2023,
            **{
                "Electricity and heat": 2_500_000_000.0,
                "Transport": 1_000_000_000.0,
                "Industry": 500_000_000.0,
            },
        ),
        _sector_row(
            "World",
            "OWID_WRL",
            2023,
            **{"Electricity and heat": 99_000_000_000.0},
        ),
    ]
    sector_df = pd.DataFrame(sector_rows)
    for column in SECTOR_REQUIRED:
        if column not in sector_df.columns:
            sector_df[column] = float("nan")
    return co2_df, sector_df


def test_carbon_payload_matches_contract_and_keeps_scopes_distinct():
    co2_df, sector_df = _frames()
    payload = build_carbon_from_frames(
        co2_df,
        sector_df,
        generated_at="2026-12-30T12:00:00Z",
        retrieved_at="2026-12-30T11:00:00Z",
    )
    assert payload["schemaVersion"] == 1
    meta = payload["meta"]
    assert meta["licence"] == "CC BY 4.0"
    assert meta["sectorYear"] == 2023
    assert meta["gasYear"] == 2024
    assert "CO2e, not CO2" in meta["sectorNote"]

    countries = payload["countries"]
    assert [c["iso3"] for c in countries] == ["IND", "USA"]
    india = countries[0]
    assert india["name"] == "India"
    assert india["year"] == 2025
    assert india["population"] == 1_460_000_000
    assert india["co2"] == 3000.0
    assert india["co2PerCapita"] == 2.055
    assert india["shareGlobalPct"] == 7.9
    assert india["cumulativeCo2"] == 60000.0
    assert india["co2ChangeSince1990Pct"] == 100.0
    assert india["gasYear"] == 2024
    assert india["totalGhg"] == 4000.0
    assert india["methane"] == 800.0
    assert india["nitrousOxide"] == 300.0
    assert india["fuelMix"] == {
        "coal": 2000.0,
        "oil": 700.0,
        "gas": 100.0,
        "cement": 100.0,
        "flaring": 0.0,
        "landUseChange": 100.0,
    }
    assert india["sectorYear"] == 2023
    assert india["sectors"]["electricityAndHeat"] == 2000.0
    assert india["sectors"]["transport"] == 500.0
    assert india["sectors"]["industry"] is None

    usa = countries[1]
    assert usa["co2ChangeSince1990Pct"] == 0.0
    assert usa["sectorYear"] == 2023
    assert usa["sectorYear"] is not None
    assert usa["sectors"]["industry"] == 500.0

    world = payload["world"]
    assert world["co2"] == 38000.0 and world["year"] == 2025
    assert world["sectorYear"] == 2023
    # Country rows only: the OWID_WRL aggregate row must not be double counted.
    assert world["sectorTotals"]["electricityAndHeat"] == 4500.0
    assert world["sectorTotals"]["transport"] == 1500.0
    assert world["sectorTotals"]["industry"] == 500.0
    assert world["sectorTotals"]["waste"] is None


def test_carbon_missing_required_column_is_a_build_error():
    co2_df, sector_df = _frames()
    with pytest.raises(ValueError, match="total_ghg"):
        build_carbon_from_frames(co2_df.drop(columns=["total_ghg"]), sector_df, generated_at="x")
    with pytest.raises(ValueError, match="Electricity and heat"):
        build_carbon_from_frames(
            co2_df, sector_df.drop(columns=["Electricity and heat"]), generated_at="x"
        )
