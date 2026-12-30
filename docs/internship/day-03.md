# Daily report — Day 3 · 2026-12-30 (catch-up, same UTC day as Day 1)

**Baseline note:** pre-existing before Day 1 = engine (31 tests), MapLibre atlas, 27 Dec demo
snapshot, schema/workflows (written, never run), assistant code and docs. Work below is what was
done on the day.

## Morning check (60 s)
- Latest observation age: 0.8 h (17:00Z observation) · Streak: 1 manual green run;
  scheduled ticks pending (18:17Z / 19:17Z).
- Archive: 40 shards, 350,400 rows, complete. DB: 40 India cities, 7,105 rows.

## Goal for today
Expand the data layer to the globe's inputs: gases/aerosols, world cities, OWID carbon, global
FIRES, snapshot v2, world polygons, tests. → D3 evidence gate.

## Did
- `cities.py`: 56 world cities (Asia, Europe, N America, S America, Africa, Oceania), 96 total;
  `City` gains `country`, `region`, `scope`.
- `clients/open_meteo.py`: added `carbon_dioxide`, `methane`, `aerosol_optical_depth`, `dust`
  (10 variables) and batched multi-location air fetch (chunks of 20), with per-city fallback.
- `validate.py`: ranges for `co2_ppm` (250–1,500), `ch4` (500–5,000), `aod` (0–10), `dust`
  (0–10,000); `ingest.py` writes the new nullable observation columns + `cities.country/region`,
  hourly ingest stays 40 India cities; `_lookup` tolerates missing upstream keys.
- `clients/firms.py`: global NOAA-20/21 24h feeds (`GLOBAL_BBOX`, `GLOBAL_FEEDS`) and
  deterministic `downsample_fires` (highest FRP per 0.5° cell, cap 12,000, sorted).
- New `carbon.py`: caches OWID `owid-co2-data.csv` + `ghg-emissions-by-sector.csv`, validates
  required columns, emits `carbon.json` per contract; sectors are tonnes CO₂e → Mt, Title-case
  columns mapped to camelCase, latest non-null CO₂ year per country, gas/sector years recorded.
- `snapshot.py` → v2: 96 cities, gas/aerosol series, country/region/scope, India-only `national`,
  global downsampled fires, OWID provenance/sources/limitations; `geo.py` writes
  `world-countries.geojson` (177 features); `cli.py` snapshot writes `carbon.json` and prints
  counts. Web types/loader accept v2 and keep the MapLibre atlas on 40 India cities (commit
  `1569a42`); engine commit `128e1d9`.

## Evidence
- Engine: **36 passed**, ruff check + format clean (32 files). Web `npm run build` clean.
- Live runs (2026-12-30): `vayu build-geo` → `world-countries.geojson` 243,519 B / 177 features
  (neighbours 20, states 36, India 1); `vayu snapshot` (17:00Z) →
  `demo.json` **1,870,442 B**, `carbon.json` **138,013 B**; `schemaVersion 2`, 96 cities (40 India
  + 56 world), 7,067 global fires (N20+N21, nominal/high), 72 wind seeds, national median PM2.5
  **61.9** (40/40 reporting, worst Kolkata).
- Non-null series: all 11,616 values per gas key present; CO₂ 420–978 ppm, CH₄ 1,288–4,787 µg/m³,
  AOD 0.02–2.3, dust 0–6,047 µg/m³. Now: Delhi 67.5 PM2.5 / 453 ppm CO₂; Tokyo 30.7 / 471;
  London 5.3 / 459.
- Carbon: **220 countries** (sorted iso3), CO₂ year **2025**, gas year 2024, sector year 2023;
  world CO₂ 38,995.105 Mt. Spot checks vs raw CSV exact: India 3,203.406 Mt / 2.188 t per capita /
  8.215%; China 12,417.493; USA 5,035.562; Germany 573.466; Brazil 496.686.
- Contracts updated in `docs/DATA_CONTRACTS.md` (incl. grapher CSV header correction), status
  board in `ARCHITECTURE.md`, README.

## Blockers, decisions, surprises
- Grapher sector CSV header is Title-case with spaces (not snake_case as drafted) and values are
  tonnes CO₂e; mapped and converted in code and documented.
- Sector year (2023) and gas totals (2024) lag the CO₂ year (2025); added additive `sectorYear` /
  `gasYear` fields instead of faking alignment.
- World cities are in `demo.json` but not yet rendered by the web app (filtered in loader until
  the globe consumes them); hourly Postgres ingest remains India-only.
- OWID cross-check slugs beyond the sector CSV were probe-verified but not fetched by the build.

## Next
- Day 4: globe shell (lazy React Three Fiber + `three-globe`), consuming the 96 cities, world
  polygons, global fires and `carbon.json`; check the 18:17Z / 19:17Z scheduled runs at the
  morning check.
