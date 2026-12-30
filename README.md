# VAYU (वायु) — India air & fire atlas

An interactive 3D atlas of hourly PM2.5 across 40 Indian cities, satellite fire detections, wind,
48-hour air origins, and a clearly labelled forecast band — built on public feeds, a zero-cost
serverless data plane, and a cartographic interface rather than a dashboard template.

**Next phase (accepted direction, not built yet):** a Three.js globe, a pollutant lens (PM10, NO₂,
SO₂, O₃, CO, CO₂, CH₄, AOD alongside PM2.5), a national carbon lens from Our World in Data, and
world-city context. [`docs/PROJECT.md`](docs/PROJECT.md) tells the whole project in one place;
[`docs/internship/15-DAY-PLAN.md`](docs/internship/15-DAY-PLAN.md) is the 15-day delivery plan.

- **Project document:** [`docs/PROJECT.md`](docs/PROJECT.md) — scope, data, architecture, honesty rules, status
- **Design + architecture:** [`ARCHITECTURE.md`](ARCHITECTURE.md) (engineering blueprint; §9.9 = planned globe and lenses)
- **Design system:** [`docs/DESIGN.md`](docs/DESIGN.md) · **Roadmap review:** [`docs/ROADMAP_CRITIQUE.md`](docs/ROADMAP_CRITIQUE.md)
- **Operations:** [`docs/RUNBOOK.md`](docs/RUNBOOK.md) · **Data contracts:** [`docs/DATA_CONTRACTS.md`](docs/DATA_CONTRACTS.md)
- **Internship:** [`15-day plan`](docs/internship/15-DAY-PLAN.md) · [`daily report template`](docs/internship/DAILY-REPORT-TEMPLATE.md)
- **Decisions:** [`docs/adr/`](docs/adr) (0001–0008) · **Third-party notices:** [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)

## What's in the box

| Path | What it is |
| --- | --- |
| `apps/web/` | React 19 + Vite + TypeScript app. MapLibre GL 6 + deck.gl 10 (`ColumnLayer`, `ScatterplotLayer`, `TripsLayer`), custom vector style, paper field card, modes, timeline, search, mobile sheet/drawer |
| `engine/` | Python ≥ 3.10 data engine (`vayu`): hourly ingest, validation, clients (Open-Meteo, FIRMS, OpenAQ), trajectory math, features, quantile LightGBM training/inference, snapshot + geo builders, backfill, retention |
| `apps/web/public/data/demo.json` | Real-feeds snapshot pulled 27 Dec 2026 (Open-Meteo CAMS + weather, NASA FIRMS) with explicit provenance and an **illustrative** forecast band |
| `apps/web/public/geo/` | Survey-of-India aligned India boundary via DataMeet, state lines, simplified neighbours (Natural Earth) |
| `supabase/migrations/0001_init.sql` | Tables, indexes, read-only RLS, fixed-query assistant RPCs, freshness view |
| `.github/workflows/` | `hourly.yml` (cron ingest → retention → freshness assertion) and `ci.yml` (web build, engine lint + tests) |
| `assistant/` | Local Ollama assistant limited to five fixed read-only RPCs + 30-question evaluation set |
| `vercel.json`, `models/README.md`, `docs/` | Deploy config, model artefact contract, documentation |
| `docs/PROJECT.md`, `docs/internship/` | One-place project document; 15-day plan with gates and evidence; daily report template |
| `THIRD_PARTY_NOTICES.md` | MIT notices for the globe code cleared for reuse (`three-globe`, `cobe`, `github-globe`); nothing copied yet |
| `scripts/qa.mjs` | Playwright screenshot + interaction QA for desktop and mobile |

## Quick start (frontend, demo snapshot)

```powershell
npm install
npm run dev          # http://localhost:5173
npm run build        # tsc --noEmit + vite build
npm run preview -w @vayu/web
node scripts/qa.mjs http://localhost:4173 "$env:TEMP\vayu-shots"   # needs Playwright Chromium
```

No environment variables are needed: the app loads `public/data/demo.json`.

### Switching the frontend to live Supabase

Set both variables (at build time, locally or in Vercel):

```powershell
$env:VITE_SUPABASE_URL = "https://<project>.supabase.co"
$env:VITE_SUPABASE_ANON_KEY = "<anon key>"
```

If both are present the app reads `cities`, `observations`, `forecasts` and `fires` directly from
PostgREST with the anon key. Any failure falls back to the demo snapshot and shows a visible warning.

## Quick start (engine)

```powershell
cd engine
uv sync --extra dev --python 3.10
uv run pytest -q
uv run vayu ingest-hourly --dry-run      # public feeds only, nothing written
uv run vayu snapshot                     # rebuild apps/web/public/data/demo.json from live feeds
uv run vayu build-geo                    # rebuild apps/web/public/geo/*.geojson
```

Write commands need `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; optional `OPENAQ_API_KEY` and
`FIRMS_MAP_KEY`. Other variables and the full command list are in [`docs/RUNBOOK.md`](docs/RUNBOOK.md).

| Command | Purpose |
| --- | --- |
| `vayu ingest-hourly [--dry-run]` | Fetch → validate → predict (if a model manifest exists) → upsert → record run |
| `vayu snapshot [--out]` | Build the real-feeds demo JSON for the static app |
| `vayu build-geo [--cache-dir] [--out]` | Build simplified India / states / neighbours GeoJSON |
| `vayu backfill [--start --end --workers --force]` | 12 months of archive air + weather to Parquet shards |
| `vayu build-panel` | Assemble the DuckDB/Parquet training panel |
| `vayu train [--version ...]` | Train q10/q50/q90 LightGBM models at 24/48/72 h with held-out metrics |
| `vayu predict [--horizons --out]` | Dry inference with the committed model |
| `vayu retention [--dry-run]` | Apply rolling retention windows |

## Quick start (local assistant, optional)

```powershell
ollama pull qwen2.5:7b-instruct
$env:SUPABASE_URL = "https://<project>.supabase.co"
$env:SUPABASE_ANON_KEY = "<anon key>"
python assistant/vayu_assistant.py --selftest
python assistant/vayu_assistant.py --question "Why is Delhi's air bad right now?"
python assistant/eval/run_eval.py
```

It needs the SQL migration applied (for the five RPCs) and never receives the service-role key.
See [`assistant/README.md`](assistant/README.md).

## Planned next phase — globe, pollutants, carbon (not built yet)

| Planned | What it will add | Where it is specified |
| --- | --- | --- |
| Globe view | Lazy Three.js + React Three Fiber + `three-globe` chunk as the default view; the MapLibre atlas stays as the Map view and fallback | `ARCHITECTURE.md` §9.9, [ADR 0007](docs/adr/0007-globe-renderer-and-mit-reuse.md) |
| Animated marks | Rising particle plumes for city pollution, fire embers, wind flow threads, trajectory smoke thread, emission fountains, sector fan | `ARCHITECTURE.md` §9.9, [`docs/DESIGN.md`](docs/DESIGN.md) |
| Pollutant lens | Selector for PM2.5, PM10, NO₂, SO₂, O₃, CO, CO₂, CH₄, AOD; pollutant fingerprint on the field card | [ADR 0008](docs/adr/0008-carbon-and-pollutant-lenses.md), `docs/DATA_CONTRACTS.md` §9.4 |
| Carbon lens | Country fills (total CO₂ ↔ per capita), fuel mix, sector split, CountryCard with year and source; static `carbon.json` from OWID | ADR 0008, `docs/DATA_CONTRACTS.md` §9.3 |
| Data expansion | Extended CAMS variables, ~40–60 world cities, global FIRMS (deduped, downsampled), Natural Earth 110m, demo snapshot v2 | [`15-day plan`](docs/internship/15-DAY-PLAN.md) Day 3 |

Nothing in this table is in the current build: no globe chunk, pollutant selector, carbon file or
reused third-party code exists in the repository yet. MIT reuse is cleared in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## What is real, what is illustrative

- **Real data:** the demo snapshot (v2, 30 Dec 2026) is fetched from live Open-Meteo (CAMS air
  quality incl. CO₂/CH₄/AOD/dust + weather) for 96 cities, global NASA FIRMS VIIRS feeds (NOAA-20 /
  NOAA-21, downsampled) and Our World in Data CO₂/sector CSVs (`carbon.json`, CC BY 4.0). Nothing
  in `demo.json` or `carbon.json` is hand-written mock data. The web app still shows the 40 Indian
  cities; world cities wait for the globe (Day 4+).
- **Air and weather values are modelled fields**, not CPCB monitor readings. Ground stations live in
  a separate table (`station_readings`).
- **The demo forecast band is illustrative:** an envelope around the CAMS forecast that widens with
  lead time. It is **not** the VAYU-LightGBM output, and the UI says so in the field card and the
  Method modal. Live inference stays empty until a trained `models/manifest.json` passes its gates.
- **Back-trajectories are a simplified kinematic screening hint** from 10 m winds — not HYSPLIT, and
  never evidence of blame for any fire.
- **The numeric AQI is the PM2.5-only CPCB sub-index**, not the multi-pollutant national AQI.
- **Carbon and gas data (in the files; UI lenses not built yet):** carbon numbers are annual,
  territorial country CO₂ from Our World in Data (CC BY 4.0) with the year always printed (CO₂
  2025, gas 2024, sectors 2023) — never local CO₂ exposure and never a city emission inventory.
  City CO₂ / CH₄ values are modelled CAMS concentrations, not measurements. Other gases will be
  labelled as modelled values against a printed WHO 2021 guideline multiple; "causes" will be a
  pollutant signature with "consistent with" wording, never source apportionment
  ([ADR 0008](docs/adr/0008-carbon-and-pollutant-lenses.md)).
- **Deployment status:** Supabase migration and RLS checks passed live (30 Dec 2026, 20/20); the
  hourly workflow ran green manually (7,105 rows, 40 cities) and the scheduled `:17` tick is live.
  `vercel.json` is written but the public demo is not deployed yet (Day 8); no LightGBM model is
  committed; the live assistant path needs Ollama. The globe, pollutant selector and carbon lens
  are still specified but not built (Days 4–8). Details in
  [`ARCHITECTURE.md` §18](ARCHITECTURE.md#18-what-was-verified-and-what-still-needs-a-live-account).

## Attribution

Air quality and weather data by Open-Meteo.com (CAMS), CC BY 4.0. Fire detections: NASA FIRMS /
LANCE / EOSDIS (VIIRS 375 m). India boundary: DataMeet `india-soi` (Survey of India aligned,
CC-BY-SA 4.0 / ODbL). Neighbour outlines: Natural Earth 1:110m (public domain). Basemap rendering:
MapLibre GL; layers: deck.gl. Fonts via Fontsource (Bricolage Grotesque, IBM Plex Sans, IBM Plex
Mono, Noto Sans Devanagari).

Data: Our World in Data CO₂ dataset and sector CSV (CC BY 4.0); Natural Earth 1:110m countries
(public domain, `world-countries.geojson`). Planned (not yet in the bundle): globe rendering with
three.js, React Three Fiber and `three-globe`, with adapted code from `cobe` and `github-globe`
(all MIT — see [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)).

## Licence

Code: MIT (add a `LICENSE` file before publishing). Data files retain their upstream licences listed
above.
