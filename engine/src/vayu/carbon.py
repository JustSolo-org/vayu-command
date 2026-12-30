"""Build the static national carbon file from Our World in Data (CC BY 4.0).

Two OWID sources are combined and kept distinct:
- the CO2 dataset (annual territorial CO2, fuel mix, totals per country);
- the ``ghg-emissions-by-sector`` grapher CSV (total greenhouse gases in CO2e by sector,
  published in tonnes, converted to Mt here).

They use different accounting scopes and sometimes different latest years, so the output
records a year per country and per block and never adds CO2-only and CO2e-only numbers.
"""

from __future__ import annotations

import json
import logging
import math
import re
from pathlib import Path
from typing import Any

import httpx
import pandas as pd

from vayu.validate import iso_z

log = logging.getLogger(__name__)

OWID_CO2_URL = "https://owid-public.owid.io/data/co2/owid-co2-data.csv"
GRAPHER_BASE = "https://ourworldindata.org/grapher"
SECTOR_SLUG = "ghg-emissions-by-sector"
SECTOR_URL = f"{GRAPHER_BASE}/{SECTOR_SLUG}.csv"
CO2_CACHE_NAME = "owid-co2-data.csv"
SECTOR_CACHE_NAME = f"{SECTOR_SLUG}.csv"

ISO3_RE = re.compile(r"^[A-Z]{3}$")

CO2_REQUIRED = (
    "iso_code",
    "country",
    "year",
    "population",
    "co2",
    "co2_per_capita",
    "share_global_co2",
    "cumulative_co2",
    "coal_co2",
    "oil_co2",
    "gas_co2",
    "cement_co2",
    "flaring_co2",
    "land_use_change_co2",
    "methane",
    "nitrous_oxide",
    "total_ghg",
)

FUEL_COLUMN_MAP = {
    "coal_co2": "coal",
    "oil_co2": "oil",
    "gas_co2": "gas",
    "cement_co2": "cement",
    "flaring_co2": "flaring",
    "land_use_change_co2": "landUseChange",
}

SECTOR_COLUMN_MAP = {
    "Electricity and heat": "electricityAndHeat",
    "Transport": "transport",
    "Industry": "industry",
    "Agriculture": "agriculture",
    "Buildings": "buildings",
    "Land-use change and forestry": "landUseChangeAndForestry",
    "Waste": "waste",
    "Fugitive emissions": "fugitive",
    "Manufacturing and construction": "manufacturingAndConstruction",
    "Aviation and shipping": "aviationAndShipping",
    "Other fuel combustion": "otherFuelCombustion",
}
SECTOR_REQUIRED = ("Entity", "Code", "Year", *SECTOR_COLUMN_MAP)

UNITS = {
    "co2": "Mt CO2/yr",
    "co2PerCapita": "t CO2/person/yr",
    "cumulativeCo2": "Mt CO2",
    "totalGhg": "Mt CO2e/yr",
    "methane": "Mt CO2e/yr",
    "nitrousOxide": "Mt CO2e/yr",
    "fuelMix": "Mt CO2/yr",
    "sectors": "Mt CO2e/yr",
}


def _number(value: Any, digits: int = 3) -> float | None:
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number) or pd.isna(value):
        return None
    return round(number, digits)


def _integer(value: Any) -> int | None:
    number = _number(value, 0)
    return int(number) if number is not None else None


def _require_columns(df: pd.DataFrame, required: tuple[str, ...], label: str) -> None:
    missing = [column for column in required if column not in df.columns]
    if missing:
        raise ValueError(f"{label} is missing required columns: {', '.join(missing)}")


def _empty_sectors() -> dict[str, float | None]:
    return {key: None for key in SECTOR_COLUMN_MAP.values()}


def build_carbon_from_frames(
    co2_df: pd.DataFrame,
    sector_df: pd.DataFrame,
    *,
    generated_at: str,
    retrieved_at: str | None = None,
) -> dict[str, Any]:
    """Assemble the carbon.json payload from already-loaded OWID tables."""
    _require_columns(co2_df, CO2_REQUIRED, "OWID CO2 dataset")
    _require_columns(sector_df, SECTOR_REQUIRED, "OWID sector dataset")

    years = pd.to_numeric(co2_df["year"], errors="coerce")
    co2 = co2_df.assign(year=years).dropna(subset=["year"])
    co2["year"] = co2["year"].astype(int)
    iso_codes = co2["iso_code"].astype(str).str.strip()
    countries_df = co2[iso_codes.str.match(ISO3_RE)].copy()

    sector = sector_df.assign(year=pd.to_numeric(sector_df["Year"], errors="coerce")).dropna(
        subset=["year"]
    )
    sector["year"] = sector["year"].astype(int)

    sector_by_iso: dict[str, pd.DataFrame] = {}
    for code, group in sector.groupby("Code"):
        code_str = str(code).strip()
        if ISO3_RE.match(code_str):
            sector_by_iso[code_str] = group

    sector_max_year = int(sector["year"].max()) if not sector.empty else None
    gas_years: list[int] = []
    country_payloads: list[dict[str, Any]] = []

    for iso, group in countries_df.groupby(countries_df["iso_code"].astype(str).str.strip()):
        with_co2 = group[group["co2"].notna()]
        if with_co2.empty:
            continue
        year = int(with_co2["year"].max())
        row = with_co2[with_co2["year"] == year].iloc[-1]

        gas_cols = ["total_ghg", "methane", "nitrous_oxide"]
        with_gas = group[group[gas_cols].notna().any(axis=1)]
        gas_row = None
        gas_year = None
        if not with_gas.empty:
            gas_year = int(with_gas["year"].max())
            gas_row = with_gas[with_gas["year"] == gas_year].iloc[-1]
            gas_years.append(gas_year)

        co2_by_year = {
            int(r["year"]): _number(r["co2"], 6) for _, r in with_co2[["year", "co2"]].iterrows()
        }
        co2_now = co2_by_year.get(year)
        co2_1990 = co2_by_year.get(1990)
        change_1990 = None
        if co2_now is not None and co2_1990 is not None and co2_1990 != 0:
            change_1990 = round((co2_now - co2_1990) / co2_1990 * 100.0, 2)

        fuel_mix = {key: _number(row.get(column), 3) for column, key in FUEL_COLUMN_MAP.items()}

        sectors = _empty_sectors()
        sector_year = None
        sector_group = sector_by_iso.get(iso)
        if sector_group is not None:
            has_any = sector_group[list(SECTOR_COLUMN_MAP)].notna().any(axis=1)
            if has_any.any():
                sector_year = int(sector_group.loc[has_any, "year"].max())
                sector_row = sector_group[(sector_group["year"] == sector_year) & has_any].iloc[-1]
                for column, key in SECTOR_COLUMN_MAP.items():
                    value = _number(sector_row.get(column), 9)
                    sectors[key] = round(value / 1e6, 3) if value is not None else None

        country_payloads.append(
            {
                "iso3": iso,
                "name": str(row.get("country") or iso),
                "year": year,
                "population": _integer(row.get("population")),
                "co2": _number(row.get("co2"), 3),
                "co2PerCapita": _number(row.get("co2_per_capita"), 3),
                "shareGlobalPct": _number(row.get("share_global_co2"), 3),
                "cumulativeCo2": _number(row.get("cumulative_co2"), 2),
                "co2ChangeSince1990Pct": change_1990,
                "gasYear": gas_year,
                "totalGhg": _number(gas_row.get("total_ghg"), 2) if gas_row is not None else None,
                "methane": _number(gas_row.get("methane"), 2) if gas_row is not None else None,
                "nitrousOxide": (
                    _number(gas_row.get("nitrous_oxide"), 2) if gas_row is not None else None
                ),
                "fuelMix": fuel_mix,
                "sectorYear": sector_year,
                "sectors": sectors,
            }
        )

    country_payloads.sort(key=lambda item: item["iso3"])

    # Global totals come from the World row of the CO2 dataset; sector totals sum the
    # country rows for the latest sector year (tonnes -> Mt).
    world_rows = co2[co2["country"].astype(str).str.strip().str.lower() == "world"]
    world_co2 = None
    world_year = None
    with_co2 = world_rows[world_rows["co2"].notna()]
    if not with_co2.empty:
        world_year = int(with_co2["year"].max())
        world_co2 = _number(with_co2[with_co2["year"] == world_year].iloc[-1].get("co2"), 3)

    sector_totals = _empty_sectors()
    if sector_max_year is not None:
        latest = sector[sector["year"] == sector_max_year]
        latest = latest[latest["Code"].astype(str).str.match(ISO3_RE)]
        if not latest.empty:
            for column, key in SECTOR_COLUMN_MAP.items():
                total = latest[column].sum(min_count=1)
                value = _number(total, 9)
                sector_totals[key] = round(value / 1e6, 3) if value is not None else None

    return {
        "schemaVersion": 1,
        "meta": {
            "dataset": "OWID CO2 dataset + grapher CSVs",
            "licence": "CC BY 4.0",
            "attribution": "Our World in Data — CO2 and Greenhouse Gas Emissions",
            "retrievedAt": retrieved_at or generated_at,
            "generatedAt": generated_at,
            "sectorYear": sector_max_year,
            "gasYear": max(gas_years) if gas_years else None,
            "units": UNITS,
            "sectorNote": (
                "Sector split is total greenhouse gases in CO2e, not CO2 only. "
                "Grapher values are converted from tonnes to Mt."
            ),
            "yearNote": "Each country carries its latest year with a non-null co2 value.",
        },
        "world": {
            "co2": world_co2,
            "year": world_year,
            "sectorYear": sector_max_year,
            "sectorTotals": sector_totals,
        },
        "countries": country_payloads,
    }


def _download(url: str, dest: Path, *, client: httpx.Client | None = None) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        return
    owned = client is None
    client = client or httpx.Client(
        timeout=180.0, follow_redirects=True, headers={"User-Agent": "vayu-command/0.1"}
    )
    try:
        response = client.get(url)
        response.raise_for_status()
        dest.write_bytes(response.content)
        log.info("Downloaded %s -> %s (%d bytes)", url, dest, len(response.content))
    finally:
        if owned:
            client.close()


def build_carbon(
    cache_dir: str | Path,
    *,
    now: Any = None,
    client: httpx.Client | None = None,
) -> dict[str, Any]:
    """Download cached OWID CSVs if absent and build the carbon payload."""
    cache = Path(cache_dir)
    co2_path = cache / CO2_CACHE_NAME
    sector_path = cache / SECTOR_CACHE_NAME
    _download(OWID_CO2_URL, co2_path, client=client)
    _download(SECTOR_URL, sector_path, client=client)

    co2_df = pd.read_csv(co2_path, low_memory=False)
    sector_df = pd.read_csv(sector_path)
    generated_at = (
        iso_z(now) if now is not None else iso_z(pd.Timestamp.now(tz="UTC").to_pydatetime())
    )
    newest = max(co2_path.stat().st_mtime, sector_path.stat().st_mtime)
    retrieved_at = iso_z(pd.Timestamp(int(newest), unit="s", tz="UTC").to_pydatetime())
    return build_carbon_from_frames(
        co2_df, sector_df, generated_at=generated_at, retrieved_at=retrieved_at
    )


def write_carbon(payload: dict[str, Any], out: str | Path) -> Path:
    path = Path(out)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    return path
