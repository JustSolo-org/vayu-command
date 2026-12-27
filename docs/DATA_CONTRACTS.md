# VAYU — Data contracts

This file is the single reference for every data shape that crosses a boundary: public feeds, the
Postgres tables, the demo snapshot, the model manifest, the assistant RPCs and the QA debug global.
If code and this document disagree, the code is wrong until proven otherwise. Types are TypeScript
or Postgres unless noted; times are ISO-8601 UTC (`Z`) everywhere and rendered IST in the UI.

---

## 1. Upstream feeds

### 1.1 Open-Meteo Air Quality + Forecast (no key)

- One batched call per city per endpoint per run (hourly job) — never per visitor.
- Fields stored (see `clients/open_meteo.py`): `pm25`, `pm10`, `no2`, `so2`, `o3`, `co` (µg/m³),
  `temp` (°C), `humidity` (%), `wind_speed` (m/s), `wind_dir` (degrees from north), `rain` (mm),
  `pressure` (hPa).
- Hourly grid is UTC; multi-day responses cover past 3 days and 4 forecast days for the hourly job.
- **Modelled** fields (CAMS ensemble / weather model), not regulatory measurements.
- **Planned (Day 3, not in the client yet):** add `carbon_dioxide` (ppm), `methane` (µg/m³),
  `aerosol_optical_depth` (unitless) and `dust` (µg/m³) to the hourly call. Batched multi-location
  requests (several lat/lon pairs in one call) return an array and are used for world cities.
  `ammonia` is **not** requested: CAMS global returns null outside Europe (probed 27 Dec 2026).
- Failure: timeout 30 s, retry budget with exponential backoff + jitter, `Retry-After` honoured.

### 1.2 NASA FIRMS VIIRS (optional `FIRMS_MAP_KEY`)

- Area API when keyed, public 24h South Asia CSV otherwise.
- Fields: `lat`, `lon`, `frp` (MW), `confidence` (`low | nominal | high`, normalised from `l/n/h`
  or numeric scores), `satellite`, `acquired_at` (UTC).
- **Filtering:** low-confidence detections dropped (`snapshot.py`, `ingest.py`), rows outside
  `SOUTH_ASIA_BBOX` dropped, duplicates collapsed on `(acquired_at, lat, lon, satellite)`.
- Detections are thermal anomalies: they include crop-residue burning, forest fires and some
  industrial flares; VIIRS passes only a few times per day and misses small fires.

### 1.3 OpenAQ v3 (optional `OPENAQ_API_KEY`)

- Nearest PM2.5-capable station per city, latest PM2.5 reading.
- Stored in `stations` and `station_readings` only. Never merged into `observations` or into any
  numeric column the map reads as a city value.

### 1.4 OWID CO₂ dataset + grapher CSVs (planned — carbon lens, no key)

- Source: `https://owid-public.owid.io/data/co2/owid-co2-data.csv` (≈ 34 MB, 79 columns, CC BY 4.0,
  Our World in Data). Country × year grain.
- Columns used (to be validated in code on Day 3; a moved column is a build error, not a silent
  null): `iso_code, country, year, population, co2, co2_per_capita, share_global_co2,
  cumulative_co2, coal_co2, oil_co2, gas_co2, cement_co2, flaring_co2, land_use_change_co2, methane,
  nitrous_oxide, total_ghg`.
- Grapher CSVs, pinned slugs, validated at build time:
  - `ghg-emissions-by-sector` — `electricity_and_heat, transport, industry, agriculture, buildings,
    land_use_change_and_forestry, waste, fugitive, manufacturing_and_construction,
    aviation_and_shipping, other_fuel_combustion` — **total greenhouse gases in CO₂e, not CO₂**.
  - `methane-emissions-by-sector` — CH₄ by sector (CO₂e); `annual-co2-emissions-per-country`,
    `methane-emissions`, `co-emissions-per-capita` — cross-checks and totals only.
- Several guessed slugs returned 404 during the probe; slugs live in one config list and a 404 fails
  the build instead of silently dropping a sector.
- Downloaded at build / snapshot time only, cached in `data/cache/carbon/`, emitted as static
  `carbon.json` (§9.3). The browser never calls OWID.

---

## 2. Postgres tables (`supabase/migrations/0001_init.sql`)

All tables: RLS enabled, `SELECT` granted to `anon, authenticated`, writes only via the service role
(bypasses RLS). Primary keys are the upsert conflict targets in `engine/src/vayu/ingest.py`.

| Table | Grain / PK | Columns | Written by | Retention |
| --- | --- | --- | --- | --- |
| `cities` | one row per city · `id` | `id`, `name`, `state`, `lat`, `lon`, `created_at` | every ingest | permanent |
| `stations` | one row per monitor · `id` | `id`, `city_id`, `name`, `source`, `lat`, `lon`, `parameter`, `updated_at` | ingest when OpenAQ key present | permanent |
| `station_readings` | one row per station × time × parameter · `(station_id, measured_at, parameter)` | `station_id`, `city_id`, `measured_at`, `parameter`, `value`, `unit`, `ingested_at` | ingest | 90 days |
| `observations` | one row per city × hour · `(city_id, ts)` | `city_id`, `ts`, 12 numeric fields listed in §1.1, `ingested_at` | every ingest (48 h lookback) | 90 days |
| `forecasts` | one row per city × issuance × target hour · `(city_id, issued_at, target_ts)` | `city_id`, `issued_at`, `target_ts`, `pm25` (q50), `low` (q10), `high` (q90), `model_version`, `created_at` | hourly job when `models/manifest.json` exists | 14 days |
| `fires` | one row per detection · `(acquired_at, lat, lon, satellite)` | `acquired_at`, `lat`, `lon`, `frp`, `confidence`, `satellite`, `ingested_at` | every ingest | 30 days |
| `runs` | one row per job attempt · `(job, started_at)` | `job`, `started_at`, `finished_at`, `status` (`success｜failed｜running`), `rows_written`, `error` | every job | 30 days |

**Nullability rule.** Any numeric measurement column is nullable. A `NULL` means "not reported or
failed validation"; it never means zero. Constraints only reject impossible values (negatives,
humidity outside 0–100, wind direction outside 0–360, `low ≤ pm25 ≤ high`, bad coordinates).

**View `atlas_freshness`** (security invoker): `latest_observation_at`, `latest_forecast_at`,
`latest_fire_at`, `latest_station_reading_at`, `cities`, `successful_ingest_runs`. Used by the hourly
freshness assertion and the runbook.

**Read pattern of the browser** (`loadData.ts`):

| Table | Filter | Order |
| --- | --- | --- |
| `cities` | none | `id.asc` |
| `observations` | `ts >= now−48h`, `ts <= now+72h` | `city_id.asc, ts.asc` |
| `forecasts` | `target_ts >= now`, `target_ts <= now+72h` | `city_id.asc, target_ts.asc, issued_at.asc` |
| `fires` | `acquired_at >= now−48h`, `acquired_at <= now` | `acquired_at.asc, lat.asc, lon.asc` |

Pagination: 1,000 rows per request, up to 40 pages per table. The client keeps the latest
`issued_at` batch per city and writes future-hour medians only where no observation exists.

**Planned column changes (Day 1/3; not in `0001_init.sql` yet — §9.1).** `observations` gains
`co2_ppm`, `ch4`, `aod`, `dust` (nullable); `cities` gains `country` and `region`. No new tables:
carbon stays a static asset and world cities reuse `cities` / `observations`.

---

## 3. Validation rules (`engine/src/vayu/validate.py`)

Plausibility ranges; a value outside its range becomes `NULL` and produces an `Issue` (counted in
the ingest summary, never clamped, never imputed):

| Field | Range | Field | Range |
| --- | --- | --- | --- |
| `pm25` | 0 – 2,000 | `temp` | −35 – 60 |
| `pm10` | 0 – 3,000 | `humidity` | 0 – 100 |
| `no2` | 0 – 2,000 | `wind_speed` | 0 – 75 |
| `so2` | 0 – 2,000 | `wind_dir` | 0 – 360 (wraps) |
| `o3` | 0 – 1,000 | `rain` | 0 – 500 |
| `co` | 0 – 50,000 | `pressure` | 800 – 1,100 |
| `frp` | 0 – 10,000 | | |
| `co2_ppm` *(planned)* | 250 – 1,500 | `ch4` *(planned)* | 500 – 5,000 |
| `aod` *(planned)* | 0 – 10 | `dust` *(planned)* | 0 – 10,000 |

The planned ranges are proposals derived from the 27 Dec 2026 probes (CO₂ 443–731 ppm observed;
CH₄ ≈ 1,340–1,360 µg/m³ at Mauna Loa) and are frozen in `validate.py` on Day 3 together with the
client change. `co2_ppm` and `ch4` are stored in ppm and µg/m³ respectively, `aod` is unitless.

Hours are floored to the UTC hour (`utc_now_hour`). `co` may arrive in ppm from some sources and is
converted to µg/m³ in `unit_ppm_to_ugm3`. Confidence strings are normalised to
`low | nominal | high`.

---

## 4. AQI bands and derived values

- CPCB-aligned **PM2.5 sub-index** bands (simplified, 24 h): Good ≤ 30, Satisfactory ≤ 60,
  Moderate ≤ 90, Poor ≤ 120, Very poor ≤ 250, Severe > 250 µg/m³. Colours in `DESIGN.md`.
- The numeric "CPCB sub-index" (0–500) on the field card is derived from the PM2.5-only breakpoints.
  It is **not** the multi-pollutant national AQI (which also needs PM10, NO₂, SO₂, CO, O₃, NH₃, Pb).
- National median = median of reporting cities at the selected hour (nulls excluded). A city
  "reports" at an hour when `pm25` is non-null.
- Delta = value at selected hour minus value 24 h earlier (same series), only when both exist.

---

## 5. Demo snapshot (`apps/web/public/data/demo.json`)

`schemaVersion: 1` (planned `schemaVersion: 2` additions are in §9.2). Written by `vayu snapshot`;
compact JSON (no whitespace).

```
{
  "schemaVersion": 1,
  "meta": {
    "product": "VAYU — India air & fire atlas",
    "mode": "demo-snapshot" | "live-supabase",
    "dataSource": "demo" | "supabase",
    "generatedAt": ISO, "now": ISO, "nowIndex": 48,
    "hours": [ISO × 121],            // now-48h … now+72h, hourly
    "hourCount": 121, "pastHours": 48, "futureHours": 72,
    "timezone": "Asia/Kolkata",
    "units": { ... }, "aqiBands": [ { id, label, max|null, color, note } ],
    "aqiNote": string,
    "provenance": {
      "label": string, "isDemo": boolean, "hasModelForecasts": boolean,
      "airQuality": string, "weather": string, "fires": string,
      "forecastBand": string, "boundaries": string
    },
    "sources": [ { name, url, attribution, retrievedAt } ],
    "limitations": [ string ]
  },
  "windSeeds": [ [lat, lon] × 72 ],   // deterministic seeds inside India
  "national": {
    "citiesReporting": 40, "citiesTotal": 40,
    "medianPm25": number|null, "meanPm25": number|null, "maxPm25": number|null,
    "worstCityId": string|null,
    "bandCounts": { good, satisfactory, moderate, poor, "very-poor", severe },
    "medianSeries": [ number|null × 121 ]
  },
  "cities": [ {
    "id", "name", "state", "lat", "lon", "validationIssues",
    "series": {
      "pm25","pm10","no2","so2","o3","co","temp","humidity","windSpeed","windDir","rain",
      "low","high": [ number|null × 121 ]
    }
  } ],
  "fires": [ { "lat", "lon", "frp", "confidence", "satellite", "acquiredAt" } ]
}
```

**Honesty invariants enforced by `snapshot.py` and tests**

- `meta.provenance.isDemo === true` and `hasModelForecasts === false` for the shipped snapshot.
- `low` / `high` exist only at `index >= nowIndex`; they are the illustrative envelope
  `low,high = pm25 ∓ (pm25·(0.08 + 0.0035·lead) + 4 + 0.12·lead)`, floored at 0.
- `meta.provenance.forecastBand` states explicitly that the band is not the VAYU LightGBM output.
- Low-confidence fires are absent. `fires` is sorted by `acquiredAt`.
- `low`/`high` and all measured fields are nullable; gaps are preserved.
- `national.medianSeries[i]` is the median of reporting cities at hour `i`.

**Live adapter** returns the same `AtlasData` shape with `dataSource: "supabase"`. Its forecast
provenance string names the model version only when forecast rows exist. Future wind
(`windSpeed`, `windDir` at index > `nowIndex`) is `null`, so streamlines and trajectories thin out
honestly in future hours.

**Geo assets** (`apps/web/public/geo/`): `india.geojson` (SoI-aligned DataMeet union, tolerance
0.025°), `india-states.geojson` (state polygons, tolerance 0.015°), `neighbors.geojson` (Natural
Earth 1:110m clipped context, tolerance 0.03°). Coordinates rounded to 4 decimals. No raster tiles.

---

## 6. Model manifest (`models/manifest.json`)

Written by `vayu train`, read by `vayu predict` and the hourly job.

| Key | Meaning |
| --- | --- |
| `version` | Model version string echoed into `forecasts.model_version` and the live provenance text |
| `features` | Ordered feature names (`features.FEATURE_COLUMNS`) |
| `city_codes` | Map `city_id → integer code` used as the `city_code` feature |
| `quantiles` | `[0.1, 0.5, 0.9]` |
| `horizons` | `[24, 48, 72]` |
| `files` | `{ "<horizon>": { "<quantile>": "<relative booster path>" } }` |
| `metrics` | Per horizon: `rows`, `mae`/`rmse` for the median, `pinball` per quantile, `interval.nominal_coverage` (0.8) and `interval.empirical_coverage`, `baselines.{persistence, same_hour_yesterday}`, `vs_persistence_mae_pct`, per-city breakdown |
| `train_rows` / window timestamps | Provenance for the report |

Inference output rows (`predict.py`): `{city_id, issued_at, target_ts, pm25, low, high, model_version}`
matching `public.forecasts`.

---

## 7. Assistant RPC contract

The model sees five tool names; the Python layer maps each to one PostgREST RPC. Every function
returns `jsonb` and clamps its arguments again in SQL.

| Tool | RPC | Arguments (clamped) | Result `kind` and key fields |
| --- | --- | --- | --- |
| `national_pulse` | `assistant_national_pulse(p_at)` | none exposed | `{kind, at, cities_reporting, cities_total, median_pm25, max_pm25, worst_city_id, worst_city_name, band_counts, note}` |
| `top_cities` | `assistant_top_cities(p_limit)` | `limit` 1–40 (default 10) | `{kind, as_of, cities:[{rank, city_id, city, state, pm25, observed_at}]}` |
| `city_snapshot` | `assistant_city_snapshot(p_city)` | `city` regex length ≤ 40 | `{kind, city:{id,name,state,lat,lon}, latest_observation:{ts,pm25,pm10,no2,so2,o3,co,temp,humidity,wind_speed,wind_dir,rain}, next_forecast:{target_ts,pm25,low,high,model_version,issued_at}|null, fires_within_150km_24h:{detections_24h,total_frp_24h}, note}` or `{error:"unknown_city", hint}` |
| `city_history` | `assistant_city_history(p_city, p_hours)` | `city`; `hours` 1–96 (default 72) | `{kind, city, hours, anchor, points:[{ts, pm25, low, high, kind:"observed"|"forecast"}]}` |
| `fires_near` | `assistant_fires_near(p_city, p_hours, p_radius_km)` | `city`; `hours` 1–72 (default 24); `radius_km` 25–500 (default 150) | `{kind, city, hours, radius_km, count, total_frp, detections:[{acquired_at, lat, lon, distance_km, frp, confidence, satellite}] (≤ 25 nearest), note}` |

Unknown tool names, extra argument keys, non-integer limits and malformed city strings are rejected
in Python before any network call. A failed or errored tool never raises to the CLI; it returns a
JSON error object to the model.

---

## 8. QA debug surface (`window.__VAYU_DEBUG__`)

Set by `MapScene.tsx` for automated checks; not read by the app.

`ready`, `layerIds` (ordered deck layer ids currently built), `hourIdx`, `nowIdx`, `mode`
(`atlas | forecast | origins`), `selectedId`, `streamlines`, `windSpanDeg`, `windTs`, `fires`
(count after the 24 h-up-to-hour filter), `trajectoryVisible`, `windTime`, `trajTime`, `frames`,
`windCtor`. Planned globe/lens fields (`view`, `lens`, `pollutant`, `globeReady`, `carbonLoaded`)
are listed in §9.5.

---

## 9. Planned contracts — accepted direction, not built yet

These drafts become binding as Days 3–8 of the 15-day plan land. Until then the shipped artefacts
stay at `schemaVersion: 1` with the table shapes in §2, and none of the keys below exist in code.
Decisions: [ADR 0007](adr/0007-globe-renderer-and-mit-reuse.md),
[ADR 0008](adr/0008-carbon-and-pollutant-lenses.md).

### 9.1 Planned Postgres column changes

| Table | Column | Type | Null | Rule |
| --- | --- | --- | --- | --- |
| `observations` | `co2_ppm` | `double precision` | yes | 250 ≤ x ≤ 1,500 |
| `observations` | `ch4` | `double precision` | yes | 500 ≤ x ≤ 5,000 (µg/m³) |
| `observations` | `aod` | `double precision` | yes | 0 ≤ x ≤ 10 (unitless) |
| `observations` | `dust` | `double precision` | yes | 0 ≤ x ≤ 10,000 (µg/m³) |
| `cities` | `country` | `text not null default 'IN'` | no | ISO 3166-1 alpha-2 (`IN`, `US`, …) |
| `cities` | `region` | `text` | yes | first-level region for world cities; India keeps `state` |

The nullability rule is unchanged: NULL means "not reported or failed validation", never zero.
Columns are added to `0001_init.sql` before it is first applied (Day 1), so no live `ALTER` is
needed. Carbon adds no table — it is the static asset in §9.3.

### 9.2 Demo snapshot v2 (additive to `schemaVersion: 1`)

`meta.schemaVersion: 2`; every v1 key stays, with these additions:

| Location | Addition | Notes |
| --- | --- | --- |
| `meta` | `scope: "india+world"`, `carbon: { year, generatedAt, source: "OWID", licence: "CC BY 4.0" }` | `meta.now`, horizons, `nowIndex` unchanged |
| `cities[]` | `country` (ISO alpha-2), `region`, `scope: "india" \| "world"` | The 40 Indian cities are `scope: "india"`; `national`, the default watchlist and all assistant data stay India-only |
| `cities[].series` | `co2Ppm`, `ch4`, `aod`, `dust`: `(number \| null)[]` of length 121 | Same hourly grid as v1; same null rules |
| `meta.provenance` | `gasModelled`, `carbon` sentences | Shown in the field/carbon card and Method modal |
| `meta.sources[]` | OWID entry (name, url, attribution, retrievedAt) | Displayed wherever carbon numbers appear |

World cities join the same `cities` array (not a parallel list) so picking, chart and fingerprint
code works unchanged. `national` remains India-only in v2. The live adapter maps the same fields
when `cities.country` / the new columns exist in Supabase.

### 9.3 `apps/web/public/data/carbon.json` (planned)

Written by the extended `vayu snapshot`, fetched lazily when the Carbon lens is opened. Compact
JSON. All values `number | null`; null means not reported for that year.

```json
{
  "schemaVersion": 1,
  "meta": {
    "dataset": "OWID CO2 dataset + grapher CSVs",
    "licence": "CC BY 4.0",
    "attribution": "Our World in Data — CO2 and Greenhouse Gas Emissions",
    "retrievedAt": "ISO",
    "generatedAt": "ISO",
    "units": {
      "co2": "Mt CO2/yr", "co2PerCapita": "t CO2/person/yr", "cumulativeCo2": "Mt CO2",
      "totalGhg": "Mt CO2e/yr", "methane": "Mt CO2e/yr", "nitrousOxide": "Mt CO2e/yr",
      "fuelMix": "Mt CO2/yr", "sectors": "Mt CO2e/yr"
    },
    "sectorNote": "Sector split is total greenhouse gases in CO2e, not CO2 only.",
    "yearNote": "Each country carries its latest year with a non-null co2 value."
  },
  "world": { "co2": 0, "year": 0, "sectorTotals": { "<sectorKey>": 0 } },
  "countries": [ {
    "iso3": "IND", "name": "India", "year": 0,
    "population": 0, "co2": 0, "co2PerCapita": 0, "shareGlobalPct": 0,
    "cumulativeCo2": 0, "co2ChangeSince1990Pct": 0,
    "totalGhg": 0, "methane": 0, "nitrousOxide": 0,
    "fuelMix": { "coal": 0, "oil": 0, "gas": 0, "cement": 0, "flaring": 0, "landUseChange": 0 },
    "sectors": {
      "electricityAndHeat": 0, "transport": 0, "industry": 0, "agriculture": 0,
      "buildings": 0, "landUseChangeAndForestry": 0, "waste": 0, "fugitive": 0,
      "manufacturingAndConstruction": 0, "aviationAndShipping": 0, "otherFuelCombustion": 0
    }
  } ]
}
```

(Values shown as `0` are placeholders for `number | null`.)

| JSON key | OWID source |
| --- | --- |
| `co2`, `population` | `owid-co2-data.csv`: `co2`, `population` |
| `co2PerCapita` | `co2_per_capita` |
| `shareGlobalPct` | `share_global_co2` |
| `cumulativeCo2` | `cumulative_co2` |
| `totalGhg`, `methane`, `nitrousOxide` | `total_ghg`, `methane`, `nitrous_oxide` |
| `fuelMix.*` | `coal_co2`, `oil_co2`, `gas_co2`, `cement_co2`, `flaring_co2`, `land_use_change_co2` |
| `sectors.*` | `ghg-emissions-by-sector`: `electricity_and_heat`, `transport`, `industry`, `agriculture`, `buildings`, `land_use_change_and_forestry`, `waste`, `fugitive`, `manufacturing_and_construction`, `aviation_and_shipping`, `other_fuel_combustion` (CO₂e) |
| `co2ChangeSince1990Pct` | Derived: `(co2[year] − co2[1990]) / co2[1990] × 100`; null if either is missing or 1990 is zero |

**Invariants**

- `countries` sorted by `iso3`; a country without any non-null `co2` is omitted.
- `year` is the latest year with a non-null `co2` for that country, never a hardcoded year.
- Fuel mix (CO₂) and sector split (CO₂e, all greenhouse gases) come from different datasets and are
  never summed together. Each country's card shows both headings with their units.
- `world.co2` and `world.year` are the global total and latest common year; `world.sectorTotals`
  sums the sector columns over all countries for that year.
- The carbon ramp in the UI caps at the 95th percentile of country values so a few large emitters do
  not flatten the rest; the legend states the cap (final threshold frozen at build).

### 9.4 Pollutant references and the fingerprint rule

| Pollutant | Series key | Unit | Encoding | Reference (printed in the legend) |
| --- | --- | --- | --- | --- |
| PM2.5 | `pm25` | µg/m³ | CPCB bands (existing) | CPCB 24 h table, §4 |
| PM10 | `pm10` | µg/m³ | × health reference | WHO 2021, 24 h: 45 µg/m³ |
| NO₂ | `no2` | µg/m³ | × health reference | WHO 2021, 24 h: 25 µg/m³ |
| SO₂ | `so2` | µg/m³ | × health reference | WHO 2021, 24 h: 40 µg/m³ |
| O₃ | `o3` | µg/m³ | × health reference | WHO 2021, 8 h: 100 µg/m³ |
| CO | `co` | µg/m³ | × health reference | WHO 2021, 24 h: 4,000 µg/m³ |
| CO₂ | `co2Ppm` | ppm | vs background | CAMS world-city background for the hour |
| CH₄ | `ch4` | µg/m³ | vs background | CAMS world-city background for the hour |
| AOD | `aod` | unitless | opacity only | none — not a surface concentration |

- **Multiplier bands** for the five criteria gases: ≤ 1× "within guideline", 1–2×, 2–3×, 3–5×,
  5–8×, > 8×. Labels are "× guideline", never "CPCB band".
- **Elevated** means value / reference > 1. The **fingerprint** lists elevated pollutants with the
  "consistent with" wording (ADR 0008); it never outputs a percentage or a source name.
- The reference table and band thresholds are frozen as constants in one module when built (Day 5);
  the legend always prints the reference value used.

### 9.5 QA debug surface additions (planned)

Added to `window.__VAYU_DEBUG__` when the globe ships: `view` (`globe | map`), `globeReady`,
`lens` (`air | fire | carbon`), `pollutant` (series key above), `worldCities` (count),
`carbonLoaded` (boolean), `globeFallback` (boolean). The QA script uses them to assert the globe
loads, the pollutant switch re-encodes values, the carbon card renders, and a forced chunk error
falls back to `view: 'map'`.
