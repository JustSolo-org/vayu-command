# VAYU — Architecture

**India air & fire atlas.** A serverless, zero-cost-at-hobby-scale system that turns three public
feeds into a 3D interactive map of India's air, a labelled forecast band, and a local,
tool-constrained assistant.

This document is the start-to-finish engineering blueprint for the project described in
`India environmental command center 30-day roadmap.docx`, now extended by an accepted next phase: a
**Three.js globe**, a **pollutant lens** (other criteria gases, CO₂, CH₄, AOD) and a national
**carbon lens** (§9.9, ADRs 0007–0008). Every part states its status: **built and verified**,
**specified but needs accounts/credentials to deploy**, or **planned — not built yet**.
[`docs/ROADMAP_CRITIQUE.md`](docs/ROADMAP_CRITIQUE.md) reviews the original plan;
[`docs/PROJECT.md`](docs/PROJECT.md) is the one-place project document; this document is the
resulting architecture.

---

## 1. At a glance

| Concern | Decision |
| --- | --- |
| Product | VAYU (वायु), a public atlas of hourly PM2.5 for 40 Indian cities, active fire detections, wind, and 48 h kinematic air origins — expanding (planned) to a Three.js globe, other pollutants and a national carbon lens |
| Serving shape | Static React app on a CDN; browser queries Supabase PostgREST directly with the anon key under RLS |
| Write shape | One GitHub Actions cron job per hour: fetch → validate → predict → upsert → retention → freshness check |
| History & training | Laptop / offline: 12 months of Open-Meteo archive to Parquet shards → DuckDB panel → LightGBM quantile models |
| Assistant | Local Ollama model that may only call five fixed read-only RPCs; never deployed publicly |
| Map | MapLibre GL (custom vector style, no raster tiles) + deck.gl layers (column, scatterplot, trips) |
| Cost | ₹0 on the free tiers listed in the roadmap, with explicit guardrails (§11) |
| Honesty rule | Every number states its provenance. A modelled field is never labelled a measurement; a missing forecast stays blank; a trajectory is never proof of blame |

**Planned expansion — accepted direction, not built yet.** Spec in §9.9, decisions in
[ADR 0007](docs/adr/0007-globe-renderer-and-mit-reuse.md) and
[ADR 0008](docs/adr/0008-carbon-and-pollutant-lenses.md), data contracts in
[`docs/DATA_CONTRACTS.md`](docs/DATA_CONTRACTS.md) §9.

| Concern | Decision |
| --- | --- |
| View | A Three.js globe (lazy React Three Fiber chunk + `three-globe`, MIT) becomes the default view; the shipped MapLibre + deck.gl map stays as the secondary **Map** view |
| Data marks | Rising particle plumes (cities), fire embers, wind flow threads, trajectory smoke thread, country fills, emission fountains, sector fan — one motion vocabulary per data type, every mark bound to a value and a time |
| Pollutants | Selector for PM2.5, PM10, NO₂, SO₂, O₃, CO, CO₂, CH₄, AOD from Open-Meteo CAMS; PM2.5 keeps CPCB bands, other gases use a printed health reference; CO₂ / CH₄ are shown against a background reference, not a health band |
| Carbon | National annual territorial CO₂ from Our World in Data (CC BY 4.0), served as a static `carbon.json`: total ↔ per capita, fuel mix (CO₂) and sector split (CO₂e) kept distinct; no invented city-level CO₂ |
| Causes | National = sector/fuel composition; city = pollutant **signature** with "consistent with" wording, never "caused by" or a percentage apportionment |
| Scope | India's 40 cities stay primary; ~40–60 world cities, global fires and all-country carbon provide globe context; the globe already projects any location |
| Reuse | MIT repos `three-globe`, `cobe`, `github-globe`; notices in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) |

### Status board (what exists in this repository today)

| Piece | Status | Evidence |
| --- | --- | --- |
| Data engine (`engine/`) | **Built & verified** | 36 pytest tests pass (Day 3), ruff check + format clean, snapshot v2 pulled from live feeds |
| Demo dataset (`apps/web/public/data/demo.json`) | **Built from real feeds (v2, Day 3)** | `meta.now = 2026-12-30T17:00:00Z`, 96 cities (40 India + 56 world), 121 hourly slots, 7,067 downsampled global FIRMS detections, 72 wind seeds; `carbon.json` 220 countries (OWID, 2025) |
| Geo assets (`apps/web/public/geo/*.geojson`) | **Built** | DataMeet `india-soi` (SoI-aligned), states, Natural Earth neighbours, and `world-countries.geojson` (177 features, Day 3) |
| Web app (`apps/web/`) | **Built & verified in headless Chromium** | Globe is the default view (Day 4); Map view keeps the 40-city India atlas, search, Origins and Forecast; `npm run build` clean; Playwright desktop + mobile screenshots, zero console errors |
| Supabase schema (`supabase/migrations/0001_init.sql`) | **Applied & verified live (Day 1)** | `bootstrap-db.yml` run 52805426887: migration applied, 20/20 RLS/grant/RPC checks passed; anon reads 200, anon writes 401 |
| Hourly workflow (`.github/workflows/hourly.yml`) | **Live; scheduled ticks succeeding** | Manual run 52806042757 green (17:47Z 30 Dec 2026, 7,105 rows, 40 cities); scheduled successes: 52843724182 (30 Dec 21:29Z), 52889160564 (31 Dec 02:49Z), 52954171654 (31 Dec 11:12Z) — G1 satisfied |
| CI (`.github/workflows/ci.yml`), `vercel.json` | **CI green; Vercel not deployed yet** | Push CI passed; Vercel deploy scheduled Day 8 (G2) |
| Local assistant (`assistant/`) | **Code + eval harness built; offline selftests pass** | 18 assistant checks + eval-harness selftest; a live run needs Ollama and a Supabase project |
| LightGBM models (`models/`) | **Pipeline built; no model committed** | `vayu backfill → build-panel → train` works; `ingest-hourly` skips forecasts cleanly if `manifest.json` is absent, and the UI says so |
| Globe shell and Air lens (§9.9, Days 4–5) | **Built & verified in headless Chromium; fire/wind/trajectory marks and the carbon lens not built yet** | Lazy `GlobeScene` chunk (2,199.12 kB / 625.75 kB gzip, under the 700 kB budget): ink sphere, copper rim, paper India + dot-grain world, graticule, sun terminator, global fires, city points, orbit inertia + idle spin, Globe / Map switch, error boundary fallback to Map. **Day 5 Air lens:** nine-pollutant selector (PM2.5, PM10, NO₂, SO₂, O₃, CO, CO₂, CH₄, AOD) in the left rail, rising city plumes + ground halos driven by the selected pollutant, labels, hover tooltip and click picking, pollutant-aware national pulse / legend / watchlist, field-card fingerprint strip. Playwright 1440×900 and 390×844 screenshots; `window.__VAYU_DEBUG__.view === 'globe'`, `pollutant`; zero console errors. Remaining (Days 6–7): wind/trajectory/carbon marks, CountryCard, world-city search |
| Extended data (world cities, CO₂ / CH₄ / AOD / dust, OWID carbon, global FIRMS) | **In the engine and snapshot v2 (Day 3)** | 96 cities (40 India + 56 world), gas series in `demo.json`, `carbon.json` (220 countries, OWID 2025 / gas 2024 / sectors 2023), global FIRMS downsampled to 7,067 fires, `world-countries.geojson` (177 features); engine 36 tests pass |

---

## 2. Reading the roadmap: what survives, what changes

The original 30-day roadmap is a good cost-first sketch: three public feeds, hourly GitHub Actions,
Supabase as the only backend, a static React/deck.gl front end, laptop-trained LightGBM, and a local
Ollama assistant limited to fixed queries. Five things were changed or sharpened for this build:

1. **Modelled vs measured is a schema boundary, not a footnote.** The roadmap lists `stations` but its
   `observations` table cannot distinguish a CAMS grid cell from a CPCB monitor. VAYU adds
   `station_readings` (OpenAQ, separate PK and retention) and keeps `observations` strictly for
   modelled fields, with provenance recorded in `runs`, `model_version` on every forecast, and a
   `dataSource` / `provenance` block in the payload the UI renders. See ADR 0002.
2. **The forecast band must be honest before the model exists.** A newly cloned repo has no trained
   booster. VAYU's demo snapshot uses Open-Meteo/CAMS as the centre line and labels its widening
   envelope "illustrative, not VAYU-LightGBM" in the field card, About modal, README and data file.
   When `models/manifest.json` is present, inference writes quantile rows and the label switches to
   the trained model with its version. See ADR 0003.
3. **Idempotency needs a healing window, not only an upsert.** The hourly job looks back 48 hours on
   every run, so one missed or delayed cron slot is healed silently. A `runs` row records every
   attempt and a post-ingest freshness assertion fails the workflow if observations are older than 4 h.
4. **The map is the product.** A generic dark dashboard would not communicate geography, density or
   time. VAYU is built as a cartographic survey instrument: ink and paper palette, CPCB-coloured
   columns extruded on a paper-white India, FIRMS fires as embers, wind as animated patina comets,
   and a paper field card that reads like a gazetteer entry. §9.
5. **Naming the limits of the trajectory.** The roadmap's "48-hour back-trajectories" is specified
   here as a client-side kinematic approximation from 10 m winds (steering 0.6, 30-minute steps,
   IDW from city winds), labelled a screening hint in every surface. See ADR 0004.

**Scope expansion (27 Dec 2026).** The product owner widened the question: other pollutants and
their causes, carbon and its emissions, and a globe meant to grow into global monitoring — with
Three.js marks animated to show what they represent rather than cylinders and arrows. §9.9,
ADR 0007 and ADR 0008 specify that next phase. Shipped behaviour and planned behaviour are kept
visibly separate throughout this document.

---

## 3. System context (current + planned additions dashed)

```mermaid
flowchart LR
  subgraph Public feeds
    OM[Open-Meteo<br/>Air Quality + Forecast]
    OA[OpenAQ v3<br/>stations]
    FIRMS[NASA FIRMS<br/>VIIRS 24h CSV]
    DM[DataMeet india-soi<br/>Natural Earth 110m]
    OWID[OWID CO2 + sector CSVs<br/>annual, national · planned]
  end

  subgraph GitHub Actions
    HOURLY[hourly.yml<br/>:17 every hour]
    CI[ci.yml<br/>push / PR]
  end

  subgraph Laptop / offline
    BF[vayu backfill → build-panel → train]
    GEO[vayu build-geo / snapshot]
    ASST[assistant/<br/>Ollama + fixed RPCs]
  end

  subgraph Supabase
    PG[(Postgres + PostgREST<br/>7 tables + 5 RPCs<br/>RLS read-only)]
  end

  subgraph Vercel CDN
    WEB[Static Vite build<br/>React + MapLibre + deck.gl<br/>+ lazy Three.js globe chunk · planned]
  end

  VISITOR([Visitor<br/>desktop or phone])

  HOURLY --> OM & OA & FIRMS
  HOURLY -->|service-role key| PG
  BF -->|models/ committed after gates| HOURLY
  DM --> GEO
  OWID -.->|planned: cached CSV| GEO
  GEO -->|demo.json + geo/*.geojson<br/>+ carbon.json · planned| WEB
  VISITOR --> WEB
  WEB -->|anon key, RLS SELECT| PG
  ASST -->|anon key, 5 RPCs| PG
  ASST -->|localhost| OLLAMA[Ollama<br/>qwen2.5:7b-instruct]
  CI -.->|build + tests| WEB
```

**Trust boundaries**

| Zone | Credential | Can do |
| --- | --- | --- |
| GitHub Actions | `SUPABASE_SERVICE_ROLE_KEY`, optional provider keys | Upsert/delete every table; call Edge Functions |
| Browser | `VITE_SUPABASE_ANON_KEY` (public) | `SELECT` on tables, `EXECUTE` on five fixed RPCs, nothing else |
| Assistant | the same anon key | The five RPCs only, through a Python allow-list |
| Static build | none | Serves committed `demo.json`, geodata and (planned) `carbon.json` from the CDN |

The write key never enters the web bundle: `apps/web` only reads `VITE_SUPABASE_URL` and
`VITE_SUPABASE_ANON_KEY`, and the engine is a separate Python package.

---

## 4. Container view

```mermaid
flowchart TB
  subgraph apps/web["apps/web — @vayu/web (static)"]
    LOAD[data/loadData.ts<br/>demo ⇄ Supabase adapter]
    APP[App.tsx<br/>modes · clock · selection · layers]
    MAP[components/MapScene.tsx<br/>MapLibre + MapLibreOverlay + rAF clock]
    GLOBE[globe/GlobeScene.tsx<br/>lazy Three.js + R3F + three-globe<br/>shell built Day 4; lenses planned]
    UI[LeftPanel · FieldCard · Timeline<br/>TopBar · SearchPalette · AboutModal<br/>+ CountryCard · pollutant selector · planned]
    LIB[lib/wind.ts · lib/national.ts · lib/format.ts]
    APP --> MAP & UI & LIB
    APP -.->|lazy import · planned| GLOBE
    LOAD --> APP
  end

  subgraph engine["engine — vayu (Python ≥3.10)"]
    CLI[cli.py]
    ING[ingest.py → validate.py]
    CLIENTS[clients/{http,open_meteo,firms,openaq}]
    TRJ[trajectory.py]
    FEAT[features.py → train.py → predict.py]
    SNAP[snapshot.py · geo.py]
    BACK[backfill.py]
    RET[retention.py]
    DB[db.py — PostgREST writer]
    CLI --> ING --> CLIENTS
    ING --> TRJ & FEAT
    CLI --> SNAP & BACK & RET
    ING & RET --> DB
  end

  subgraph supabase["supabase/"]
    SQL[0001_init.sql<br/>tables · RLS · RPCs · view]
  end

  subgraph assistant
    VA[vayu_assistant.py]
    EV[eval/run_eval.py + questions.jsonl]
  end

  LOAD -->|/rest/v1| SQL
  VA -->|/rest/v1/rpc| SQL
  DM2[(public/data · public/geo<br/>+ carbon.json · planned)] --> LOAD
  SNAP --> DM2
  SNAP -.->|planned: OWID carbon + world cities| DM2
```

### Repository map

```
├─ apps/web/                 React 19 + Vite 8 + TypeScript 5.9 atlas
│  ├─ public/data/demo.json  real-feeds snapshot (Open-Meteo CAMS + weather, FIRMS)
│  ├─ public/data/carbon.json  PLANNED: annual country CO2 + fuel + sector (OWID)
│  ├─ public/geo/*.geojson   India (SoI-aligned), states, neighbours
│  ├─ public/geo/world-countries.geojson  PLANNED: Natural Earth 110m
│  └─ src/                   see §9; src/globe/ (PLANNED), src/vendor/cobe/ (PLANNED)
├─ engine/                   Python data engine (uv, src layout)
│  ├─ src/vayu/              config, cities, validate, clients, db, ingest, trajectory,
│  │                         features, train, predict, snapshot, geo, backfill, retention, cli
│  └─ tests/                 7 test modules, 31 tests
├─ supabase/migrations/0001_init.sql
├─ .github/workflows/        ci.yml, hourly.yml
├─ assistant/                vayu_assistant.py, eval/questions.jsonl, eval/run_eval.py
├─ models/README.md          model artefact contract (no model committed yet)
├─ scripts/qa.mjs            Playwright visual + interaction QA
├─ docs/                     PROJECT.md, ARCHITECTURE companions, ROADMAP_CRITIQUE, RUNBOOK,
│                            DATA_CONTRACTS, DESIGN, adr/ (0001–0008), internship/ (15-day plan)
├─ THIRD_PARTY_NOTICES.md    MIT notices for reused globe code (planned reuse, nothing copied yet)
├─ vercel.json
└─ package.json              npm workspaces root
```

---

## 5. Data plane

### 5.1 Sources

| Source | Used for | Auth | Notes |
| --- | --- | --- | --- |
| Open-Meteo Air Quality API | Hourly modelled PM2.5, PM10, NO₂, SO₂, O₃, CO for 40 cities | none | CAMS European/global ensemble; attribution CC BY 4.0 |
| Open-Meteo Forecast API | Temperature, humidity, wind speed (m/s), wind direction, rain, pressure, plus forecast weather for features | none | Same provider, batched per city |
| NASA FIRMS | VIIRS 375 m thermal anomalies, South Asia bbox | optional `FIRMS_MAP_KEY`; public 24h CSV fallback | Low-confidence detections removed; deduped |
| OpenAQ v3 | Ground station PM2.5 readings | `OPENAQ_API_KEY` | Optional; stored in `station_readings`, never mixed with modelled observations |
| DataMeet / Natural Earth | India boundary, states, neighbours | none | `india-soi.geojson` (SoI-aligned), Natural Earth 1:110m |

All HTTP goes through `clients/http.py`: 30 s timeout, bounded attempts, exponential backoff with
jitter, `Retry-After` awareness, and a single `UpstreamError` carrying the last status.

**Planned upstream feeds (probed live 27 Dec 2026 — not yet in engine clients)**

| Source | Used for | Auth | Notes |
| --- | --- | --- | --- |
| Open-Meteo Air Quality, extended variables | Hourly `carbon_dioxide` (ppm), `methane` (µg/m³), `aerosol_optical_depth`, `dust` (µg/m³) for Indian and world cities | none | `ammonia` is null outside Europe in CAMS global and is omitted; multi-location batches return an array (tested with 3 points); ranges in DATA_CONTRACTS §9.1 |
| OWID CO₂ dataset + grapher CSVs | Annual national CO₂, per-capita, fuel mix, cumulative, total GHG, sector shares, methane series | none | CC BY 4.0; ~34 MB, 79 columns; slugs pinned in one config and validated at build time; written to static `carbon.json`, not to Postgres |
| NASA FIRMS global 24 h CSVs | Global VIIRS detections (NOAA-20 + NOAA-21) for the globe | none | ~64k rows per satellite per day; dedupe across satellites, confidence filter, downsample at low zoom; South Asia keeps full resolution |
| Natural Earth 1:110m countries | World polygons for globe land and carbon fills | none | 177 features cached; India keeps the SoI-aligned layer |

### 5.2 Hourly flow (GitHub Actions → engine)

```mermaid
sequenceDiagram
  autonumber
  participant Cron as hourly.yml (:17)
  participant CLI as vayu ingest-hourly
  participant Src as Open-Meteo / FIRMS / OpenAQ
  participant Val as validate.py
  participant ML as predict.py
  participant DB as Supabase (service role)
  Cron->>CLI: uv run vayu ingest-hourly
  CLI->>Src: fetch 40 city environments + fires (+ stations if keyed)
  Src-->>CLI: raw JSON / CSV
  CLI->>Val: align to hourly UTC grid, clean ranges/units
  Val-->>CLI: values or None + Issue list (gaps stay NULL)
  CLI->>ML: features from envs; predict if models/manifest.json exists
  ML-->>CLI: 120 rows (40 cities × 3 horizons) or []
  CLI->>DB: upsert cities→stations→observations→station_readings→fires→forecasts
  CLI->>DB: upsert runs(job, started_at, status, rows_written, error)
  Cron->>CLI: uv run vayu retention
  Cron->>DB: freshness assertion via atlas_freshness view (fail if > 4 h)
```

**Idempotency.** Every write is an upsert on a natural primary key declared in
`engine/src/vayu/ingest.py::ON_CONFLICT` and mirrored in the SQL primary keys:
`cities(id)`, `stations(id)`, `observations(city_id, ts)`,
`station_readings(station_id, measured_at, parameter)`, `fires(acquired_at, lat, lon, satellite)`,
`forecasts(city_id, issued_at, target_ts)`, `runs(job, started_at)`.

**Healing window.** Each run rebuilds 48 hours of `observations` up to the current hour
(`LOOKBACK_HOURS = 48`). A missed cron slot is repaired by the next successful run without
duplication; a gap upstream stays `NULL` rather than being interpolated.

**Forecast batches.** Forecast rows are keyed by `issued_at`. The UI keeps only the latest
`issued_at` per city and never mixes batches. If no model manifest exists, no forecast rows are
written — the live UI shows empty future hours rather than borrowed CAMS numbers.

**Failure semantics.** Any upstream or database error marks the `runs` row `failed` with a 2,000
character error tail and re-raises, failing the workflow (GitHub notifies the owner). The previous
hour's data remains served untouched.

### 5.3 Backfill & training data (offline)

- `vayu backfill` — 12 months (default: 365 days back → 5 days ago) of Open-Meteo archive air +
  weather per city, chunked into 120-day windows per endpoint, written as `city_<id>.parquet` shards
  in `data/archive/` (`VAYU_ARCHIVE_DIR`). `--force` refetches; default resumes missing shards.
- `vayu build-panel` — DuckDB assembles shards into `training_panel.parquet`.
- Archive data is CAMS reanalysis, not observations; forecast-weather columns at valid time are a
  proxy for what the forecast API will provide at inference. Features never see the target's own future.

### 5.4 Retention & size

`vayu retention` deletes rows older than each window (engine constants, `retention.py`):

| Table | Window | Steady-state rows (estimate) |
| --- | --- | --- |
| `observations` | 90 days | 40 × 24 × 90 ≈ 86,400 |
| `station_readings` | 90 days | stations × parameters × 24 × 90 — the largest table to watch; if OpenAQ returns ~150 station-parameter pairs it is ≈ 324,000 rows. Reduce to 30 days if the database passes 60% of 500 MB |
| `forecasts` | 14 days | 40 × 3 horizons × 24 runs × 14 ≈ 40,320 |
| `fires` | 30 days | ~2,000–5,000/day × 30 ≈ 60,000–150,000 |
| `runs` | 30 days | 24 × 30 = 720 |

Total is well within Supabase's 500 MB free database; the 90-day `station_readings` window is the
first knob to turn (Day-14 check from the roadmap, now with a concrete table to watch).

**Planned additions (not in the migration or engine yet).** Four nullable columns on `observations`
(`co2_ppm`, `ch4`, `aod`, `dust`) add ~1.7 MB at 86k rows — negligible. Carbon never enters
Postgres: `carbon.json` is a static asset of a few hundred kB built at most daily from annual data.
About 50 world cities in `observations` would add ≈ 108,000 rows per 90 days (≈ +10 MB); Day 3 of
the 15-day plan decides between ingesting them to Postgres (so the globe reads live world context)
and keeping them snapshot-only for the demo.

---

## 6. Data model

Full DDL with comments, indexes, RLS and grants: [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql).

```mermaid
erDiagram
  CITIES ||--o{ OBSERVATIONS : "city_id"
  CITIES ||--o{ FORECASTS : "city_id"
  CITIES ||--o{ STATIONS : "city_id"
  STATIONS ||--o{ STATION_READINGS : "station_id"
  CITIES ||--o{ STATION_READINGS : "city_id"
  CITIES {
    text id PK
    text name
    text state
    float lat
    float lon
  }
  OBSERVATIONS {
    text city_id PK
    timestamptz ts PK
    float pm25
    float pm10
    float no2
    float so2
    float o3
    float co
    float temp
    float humidity
    float wind_speed
    float wind_dir
    float rain
    float pressure
  }
  FORECASTS {
    text city_id PK
    timestamptz issued_at PK
    timestamptz target_ts PK
    float pm25
    float low
    float high
    text model_version
  }
  STATIONS {
    bigint id PK
    text city_id FK
    text name
    text source
    float lat
    float lon
    text parameter
  }
  STATION_READINGS {
    bigint station_id PK
    timestamptz measured_at PK
    text parameter PK
    float value
    text unit
  }
  FIRES {
    timestamptz acquired_at PK
    float lat PK
    float lon PK
    text satellite PK
    float frp
    text confidence
  }
  RUNS {
    text job PK
    timestamptz started_at PK
    text status
    bigint rows_written
    text error
  }
```

**Design notes**

- **Why a separate `station_readings` table.** Measured regulator-grade (or low-cost sensor) values
  have different sampling, units, latency and trust than a 11 km CAMS grid cell. Keeping them apart
  makes it impossible to silently average a monitor into a model series. Contract details are in
  [`docs/DATA_CONTRACTS.md`](docs/DATA_CONTRACTS.md).
- **Why `issued_at` and `model_version` on forecasts.** A forecast is a statement made at a time by a
  model version. Both are required to reproduce, compare, and expire it.
- **Why FKs and checks.** Range checks (`lat`, `lon`, non-negative pollutants, humidity ≤ 100,
  quantile ordering) catch mapping bugs at write time instead of on the map. `ON DELETE CASCADE` from
  cities keeps a city removal clean.
- **Indexes** target the browser's exact predicates: `observations(ts)`,
  `forecasts(city_id, target_ts, issued_at desc)`, `fires(acquired_at desc)`,
  `station_readings(city_id, measured_at desc)`.
- **`atlas_freshness` view** (security invoker) exposes the latest timestamps per table and the count
  of successful ingest runs. The hourly workflow asserts on it; the runbook reads it.
- **Fixed-query RPCs** — `assistant_national_pulse`, `assistant_top_cities`,
  `assistant_city_snapshot`, `assistant_city_history`, `assistant_fires_near` — all `STABLE`,
  `SECURITY INVOKER`, `search_path = public, pg_temp`, clamping every argument, returning `jsonb`.
  They are the assistant's entire vocabulary (§8).
- **Planned columns (Day 1–3; not in `0001_init.sql` yet):** `observations.co2_ppm`, `ch4`, `aod`,
  `dust` (nullable, range-checked); `cities.country` (ISO 3166-1 alpha-2, default `'IN'`) and
  `cities.region`. No new tables: carbon is a static asset and world cities reuse the same tables.
  Contract: DATA_CONTRACTS §9.1.

---

## 7. Machine learning lifecycle

| Stage | Command / module | Detail |
| --- | --- | --- |
| Archive | `vayu backfill` → `backfill.py` | 12 months Open-Meteo archive per city, resumable Parquet shards |
| Panel | `vayu build-panel` | DuckDB assembles shards into a single time-ordered panel |
| Features | `features.py` | Lags 1, 3, 6, 12, 24, 48 h of PM2.5; rolling mean 6/24/72 h, std 24 h, max 24 h; hour-of-day and day-of-year sin/cos; issue-time temp, RH, wind speed, wind sin/cos, rain; forecast-weather at the target hour (temp, RH, wind speed, wind sin/cos, rain); city code. 29 features |
| Targets | 24, 48, 72 h ahead | Quantiles 0.10, 0.50, 0.90 |
| Model | LightGBM `objective="quantile"` per horizon × quantile | 500 trees, lr 0.04, 31 leaves, early stopping 50 rounds on the validation window |
| Splits | `features.time_split` | Strictly time-ordered: train < validation (last 14 days) < test (last 14 days). Never shuffled |
| Baselines | `train.py::_with_baselines` | Persistence (`pm25_lag_1`) and same-hour-yesterday (`pm25_lag_24`) measured on the *same* test rows |
| Metrics | `train.py` → `manifest.json` | MAE and RMSE for median, pinball loss per quantile, empirical 80% interval coverage vs nominal 0.80, per-city MAE and persistence comparison, `vs_persistence_mae_pct` |
| Coherence | `train.py` | Quantile crossing fixed by sorting/rearranging the three predictions; predictions clipped at zero |
| Publishing | `models/manifest.json` + booster text files | Contract in `models/README.md`; promoted only if gates pass |
| Inference | `vayu predict` / hourly job | One row per city per horizon at `utc_now_hour`; future wind is **not** available from the model, so the UI never fabricates future wind |

**Gates before a model is promoted**

1. `vs_persistence_mae_pct < 0` at 24, 48 and 72 h on the held-out test window (or the shortfall is
   documented in the report and About modal).
2. Empirical 80% coverage is reported per horizon; a band that covers < 65% or > 92% on test is
   re-calibrated or widened before publishing.
3. Manifest version is tagged in git; the same version string appears on every forecast row.
4. A dry inference run (`vayu predict --out ...`) passes schema checks against `forecasts`.

**Current state, honestly:** the pipeline, tests and manifest format exist; no model artefact is
committed because the 12-month backfill and training were not run in this environment. The demo
snapshot therefore labels its band illustrative (half-width =
`pm × (0.08 + 0.0035·lead) + 4 + 0.12·lead` µg/m³), and the live adapter writes no forecasts until a
manifest is promoted.

---

## 8. Assistant boundary

The assistant is a laptop tool, not a public endpoint (ADR 0005). Its architecture is a capability
allow-list, not a prompt instruction:

```
question → Ollama /api/chat (tools=[5 schemas])
             │  tool_calls: [{name, arguments}]
             ▼
   validate_tool_call()  ── unknown tool / unexpected key / bad city → error fed back to model
             │  typed payload (p_city, p_limit, p_hours, p_radius_km)
             ▼
   SupabaseRPC.call()  ── anon key, POST /rest/v1/rpc/assistant_*  (allow-listed names)
             │  jsonb
             ▼
   tool message → Ollama → final answer (6-round cap, per-call error capture)
```

- **No raw SQL path exists in the code.** `SupabaseRPC.call` rejects any function not in
  `RPC_FOR_TOOL`; the five SQL functions take typed parameters, clamp them again, and `SELECT` only.
- **Injection surface is closed twice:** Python city regex `^[A-Za-z][A-Za-z .'-]{0,39}$` and
  parameterised SQL. Unknown cities return `{"error":"unknown_city"}` with a hint to call
  `top_cities`.
- **Prompt guardrails:** no medical advice, no blame attribution, no invented numbers, modelled
  ≠ measured, forecast horizon ≤ 96 h, reply concisely.
- **Evaluation:** 30 questions across national, ranking, city, history, fires and guardrails
  (medical, blame, horizon, SQL injection, unknown city, station misrepresentation), with 12 offline
  scorer selftests. Live scoring records tool-routing accuracy and regex guardrails.
- **Why local only:** hosting an LLM would break the zero-cost and privacy posture and puts an
  unverifiable chat surface next to public health claims. The public product answers questions by
  showing data, not by generating prose. See `docs/adr/0005-local-assistant.md`.

---

## 9. Presentation tier

### 9.1 Stack and build

React 19, Vite 8, TypeScript 5.9 (`strict`, `noUnusedLocals`), MapLibre GL 6.23.1, deck.gl 10
(`@deck.gl/core`, `layers`, `geo-layers`, `maplibre`), Fontsource fonts only (Bricolage Grotesque
Variable, IBM Plex Sans, IBM Plex Mono, Noto Sans Devanagari 600). No CSS framework, no chart library:
the trend chart and sparkline are hand-built SVG.

Production build: JS ≈ 2.5 MB (≈ 714 kB gzip), CSS ≈ 116 kB. The Vite `chunkSizeWarningLimit` is
1,600 kB; deck.gl + MapLibre account for most of it. §9.7 lists the planned split.

**Planned additions (not installed yet):** `three@0.188.0`, `@react-three/fiber@9.8.2` (React 19),
`three-globe@2.45.7`, `@types/three@0.188.0`, used only inside a lazy globe chunk; a vendored
`cobe` subset for the boot glyph; React.lazy + Suspense for the globe, CountryCard and carbon data.

### 9.2 Data loading (`src/data/loadData.ts`)

- **Default:** `GET ${BASE_URL}data/demo.json` — the committed real-feeds snapshot.
- **Live:** only when both `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set. Four paginated
  PostgREST reads (1,000 rows/page, ≤ 40 pages): `cities`, `observations` over
  `[now−48h, now+72h]`, `forecasts` over `[now, now+72h]` (latest `issued_at` per city kept), `fires`
  over `[now−48h, now]`. National series are rebuilt client-side from city series.
- **Fallback:** any live failure logs a warning, loads the demo snapshot and marks the origin
  `demo-fallback` with a visible message. A failure never yields a blank screen.
- The adapter returns `{ data, origin }`; provenance strings, source list and limitations travel with
  the payload so the UI can print them.

### 9.3 Layout and modes

| Region | Desktop (≥ 1101 px) | Mobile (< 1100 px) |
| --- | --- | --- |
| Top bar | Brand (VAYU वायु + mark), segmented mode switch, search trigger (`Ctrl/⌘K`), provenance badge, Method | Compact: menu button, mark, mode switch, search icon, badge (Method in drawer) |
| Left rail (312 px, ink) | National pulse hero (median, band, delta, sparkline, stacked band bar + legend), ranked City watchlist with delta and 24 h, Map layers toggles | Becomes a left drawer opened by the "Cities" button; closes on backdrop/Escape |
| Map | Full-bleed canvas behind floating chrome | Full-bleed, toolbar top-left; timeline floated above the bottom sheet |
| Field card (376 px, paper) | Right column: selected city, big PM2.5, CPCB sub-index, trend chart (48 h observed + 72 h forecast band), "Where the air came from" compass + text + plume toggle, upwind fire detections, conditions | Bottom sheet: collapsed peek (name, value, band, timestamp) ↔ expanded full card via handle or "More detail" |
| Timeline | Bottom-centre: play/pause, timestamp, context chip, day window, scrubbable range, tick labels, Now button | Same, docked above the sheet |
| Provenance | Always visible: badge in top bar ("Demo snapshot" / "Live"), data-credit line bottom-right, limitations in Method modal and field card | Badge shortened to "Demo"/"Live"; credit line retained |

**Modes** (the timeline domain is the mode's constraint, not a cosmetic filter):

| Mode | Window | Fires | Trajectory | Notes |
| --- | --- | --- | --- | --- |
| Atlas (default) | now−24 h → now+24 h, opens at now | shown, filtered to the 24 h up to the selected hour | manual toggle, off by default | General exploration |
| Forecast | now → now+72 h, opens at now | hidden | disabled | Only forecast-eligible hours; future wind is null, so streamlines thin out honestly |
| Origins | now−48 h → now, opens at now | shown, 24 h up to selected hour | on; camera auto-fits the trajectory | Selecting a city or scrubbing re-fits |

### 9.4 Map and 3D layers (`components/MapScene.tsx`)

MapLibre owns projection, camera, interactions and vector geography; deck.gl draws the data layers
through `MapLibreOverlay` (`interleaved: false`, added with `map.addControl(overlay)` after `load`,
updated with `overlay.setProps({ layers })`). The style is fully custom — no raster basemap: a deep
sea-teal background, paper-white India fill from `india.geojson`, ink state lines, muted neighbour
outlines, and a faint graticule feel from the palette rather than tiles.

| Order | Layer id | deck.gl class | Encoding |
| --- | --- | --- | --- |
| 1 | `city-plinths` | `ColumnLayer` | Thin dark base discs that anchor columns to the paper |
| 2 | `wind-streamlines` | `TripsLayer` (static `PathLayer` when reduced motion) | 14 steps × 2.4 h along the wind field, 13 h of path, moving comet with 4.4 h trail |
| 3 | `fire-halos` | `ScatterplotLayer` | Soft vermilion halo, radius `12 km + FRP × 300 m`, 2.2–15 px, alpha 32 |
| 4 | `fire-cores` | `ScatterplotLayer` | Core dot, radius `3.6 km + FRP × 72 m`, 1.6–5.2 px |
| 5 | `city-columns` | `ColumnLayer` | Height `intro × max(3400, PM2.5 × 1900)` m, radius 16 km, 22-gon, extruded, lit by ambient + directional `LightingEffect`, CPCB band fill |
| 6 | `city-selected-ring` / hover ring | `ColumnLayer` | Flat ring at the base of the selected and hovered city |
| 7 | `trajectory-track` | `PathLayer` | Faint static 48 h path with an origin marker |
| 8 | `trajectory-plume` | `TripsLayer` | Animated plume travelling along the trajectory toward the city |

- **Column heights are deliberately exaggerated** (ΔPM2.5 of 100 µg/m³ ≈ 190 km in scene units on a
  16 km footprint) so the Ganges belt reads from orbit; the About modal and field card say so.
- **Transitions:** an intro rise (1,250 ms, ease-out cubic) when columns first appear; mode or hour
  scrubs tween heights over 420 ms via `useInterpolatedValues`; colour follows CPCB bands
  (Good `#2F7D5B` ≤ 30, Satisfactory `#8FA33A` ≤ 60, Moderate `#D9A21B` ≤ 90, Poor `#E8742A` ≤ 120,
  Very poor `#C63D3D` ≤ 250, Severe `#7B1E3A` > 250).
- **Animation loop:** one `requestAnimationFrame` clock computes `loopTime` for both comet layers
  and clones only the two `TripsLayer`s each frame (`currentTime`, `trailLength`); all other layers
  keep referential identity. `prefers-reduced-motion` drops the rAF loop and renders static paths.
- **Labels:** DOM labels (not deck text) positioned by projecting `[lon, lat, heightMeters]` through
  `overlay.getViewports()[0].project()`. Top PM2.5 cities, the selected city and the hovered city are
  proposed in priority order with collision rejection (bounding-box test against placed labels).
- **Picking:** hover shows a tooltip (city → value, band, timestamp; fire → FRP, confidence,
  satellite, time) and updates the cursor readout (lat/lon under pointer); click selects a city and
  opens its field card. Layer toggles hide columns/rings/labels together.
- **Camera handle:** `resetView`, `flyToCity`, `fitTrajectory`, `zoomBy` — plus a 3D/Flat pitch
  toggle.

### 9.5 Wind and trajectory methodology (client-side)

All in `src/lib/wind.ts`, recomputed from city winds at the selected hour. Future hours have no wind
value, so a future hour yields an empty field.

1. **Field:** inverse-distance weighting (IDW) over the cities that report wind at that hour,
   capped to a neighbourhood; `WindFieldSet.sample(lat, lon, hour)` returns `(u, v)` in m/s.
2. **Streamlines (visual only):** forward integration from 72 fixed seeds inside India (generated by
   `vayu.snapshot.sample_wind_seeds`), 14 steps × 2.4 h, `steering = 1.6` to make drift legible at
   country scale. Timestamps `0..13`; the rAF clock loops `currentTime` over 13 h at 1.25 units/s.
3. **Back-trajectory (Origins / plume):** 48 h, 97 points at 30-minute steps, midpoint sampling,
   `steering = 0.6` to account for surface drag and boundary-layer shear (10 m wind overstates
   transport aloft), timestamps `0..48`. 0.6 is a documented heuristic, not a fitted parameter.
4. **Summary for the field card:** origin coordinates, compass bearing, distance (haversine),
   mean transport wind, path length, whether the path leaves the sampled area.
5. **Upwind fires:** FIRMS detections inside a cone around the trajectory (core width rising with
   distance) in the 24 h up to the selected hour, using the same time filter as the map layer.

**Limits, printed in the product and About modal:** kinematic approximation, no vertical motion,
single-layer 10 m winds, IDW from ~40 city points, no terrain, no chemistry. It is a screening hint
for where air may have travelled, never evidence that a specific fire or group caused a city's
pollution. See ADR 0004.

### 9.6 Interaction and keyboard

- `Ctrl/⌘ + K` or `/` opens the search palette; arrow keys move, Enter selects (flies to city, opens
  field card), Escape closes.
- Space toggles play/pause when focus is not in an input. Escape closes the top-most overlay
  (palette, About modal, mobile drawer, expanded sheet).
- Every interactive control is a real `<button>`/`<input>` with an accessible name; the About modal
  and mobile drawer expose dialog semantics and close on Escape; a visually hidden polite
  `aria-live` region announces mode changes, selections and hours.
- 3D toggle: pitch 0 when flat, default pitch when 3D. `prefers-reduced-motion` shortens playback
  steps, skips camera tweening, disables the intro rise, replaces animated comets with static
  paths and removes CSS transitions.
- If the initial data load fails, the boot layer shows the error message and a retry path instead
  of an empty frame.

### 9.7 Performance budget & next steps

| Item | Current | Budget / plan |
| --- | --- | --- |
| Initial JS (gzip) | ~714 kB | Split `maplibre-gl` + deck.gl into a vendor chunk; lazy-load About/modal and the Supabase adapter; target < 500 kB gzip on first paint |
| Initial CSS | ~116 kB | Fine; fonts are subset by Fontsource imports |
| Per-frame work | O(1) layer clones, 2 TripsLayers | No per-frame data rebuilds; wind `useMemo` keyed by field + hour |
| Live query volume | 4 paginated reads; fires is the biggest | Add `issued_at` + `target_ts` composite filter; reuse cache headers at the CDN |
| Draw calls | 8 layers, 40 columns, ≤ ~3.3k fires, 72 streamlines | Comfortable for integrated GPUs; halve fires on mobile if frame budget is exceeded |

**Planned globe budget (not built yet).** The globe is a separate lazy chunk fetched only when the
Globe view is shown, so the 714 kB initial JS stays as it is until then. Budget for the chunk:
≤ 700 kB gzip (three ≈ 170 kB gzip plus three-globe and React Three Fiber); its own React.lazy
boundary with an error fallback to the Map view. Device pixel ratio is clamped (≤ 1.75 desktop,
≤ 1.5 mobile); particle counts for plumes, embers and fountains are tiered by viewport; the render
loop pauses when the tab is hidden or the Map view is active; `prefers-reduced-motion` renders
static positions, no auto-rotation and no idle spin. Carbon data is fetched lazily with the lens
(a few hundred kB JSON, cached).

### 9.8 Design system

Cartographic survey-instrument, not a dashboard template: ink `#0B1B1A` and deep sea teal
`#08262B` chrome, paper `#EAE2CF`/`#F4EFE2` data surfaces, copper patina `#0E4F4A` for wind, vermilion
`#E4572E`/`#FF4D1F` for fire and alert accents. Bricolage Grotesque for display, IBM Plex Sans for
body, IBM Plex Mono for numerics. No purple gradients, no pill-card grids, no tracked all-caps
eyebrows, no rounded generic cards. Full tokens and rationale: `apps/web/src/styles/base.css` and
[`docs/DESIGN.md`](docs/DESIGN.md).

### 9.9 Globe renderer and lens model — planned, not built yet

> **Status:** accepted direction, specified here so the build days (Day 4–8 of the 15-day plan) have
> a contract. Nothing in this subsection exists in the current bundle. Contracts for the new data are
> in [`docs/DATA_CONTRACTS.md`](docs/DATA_CONTRACTS.md) §9; visual language in
> [`docs/DESIGN.md`](docs/DESIGN.md) "Globe and lenses (planned)".

**Views.** A **Globe** view (default) and the shipped **Map** view, switched from the map toolbar /
left rail. The globe is a `React.lazy` chunk (`GlobeScene`) wrapped in an error boundary: if WebGL
or the chunk fails, the app stays on the Map view with a notice. Atlas / Forecast / Origins keep
their meaning in both views, and the lens control (Air · Fire · Carbon) is independent of both.

**Stack and reused code** (ADR 0007): `three`, `@react-three/fiber`, `three-globe` (MIT) render the
sphere, country polygons, rings and HTML markers; the data marks below are in-house particle/
instanced systems; `cobe` (MIT) supplies the boot glyph; glow shader, light rig and ring-pulse
easing are adapted from `github-globe` (MIT). Notices: [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

**Marks, in draw order.** One motion vocabulary per data type; every mark is bound to a value and
the selected hour.

| # | Mark | Built with | Encodes | Motion | Reduced motion |
| --- | --- | --- | --- | --- | --- |
| 1 | Ink sphere + copper graticule | three-globe / three | Orientation reference | None | Same |
| 2 | Land: paper India, dot-grain rest of world | three-globe polygon layer (India SoI-aligned; Natural Earth 110m elsewhere) | Geography | None | Same |
| 3 | Day/night terminator | Soft shading oriented by solar position for the selected hour | Where it is night at that hour | Shifts when the hour scrubs | Static |
| 4 | Carbon country fills (Carbon lens) | three-globe polygon layer, custom material | Annual CO₂ total or per capita (toggle); sequential copper → vermilion | Fade in on lens change | Fade removed |
| 5 | Emission fountains (Carbon lens) | In-house particle system anchored per country | Annual CO₂ → particles emitted per second and mean rise | Continuous fountain | Static dot sized by value |
| 6 | Sector fan (Carbon lens, selected country) | In-house wedges above the country | Sector share of GHG (CO₂e) → wedge angle | Opens on selection | Static |
| 7 | Wind flow threads | In-house lines from `buildStreamlines` (same field as Map view) | Wind direction/curvature; travelling highlight → speed | Highlight travels; tail fades | Static thin threads |
| 8 | Fire embers | In-house particles | FRP → ember size/brightness; location → detection | Flicker + drift along the wind field | Static dots |
| 9 | City pollution plumes | In-house particle system above a ground halo | Selected pollutant value → particle count, rise height and speed; colour → CPCB band (PM2.5), multiple of the health reference (other gases), or reference-relative ramp (CO₂ / CH₄) | Continuous rise; intro swell; tweened on hour change | Static halo dots sized by value |
| 10 | Selection / hover rings | three-globe rings | Selection event | Ease-out ring pulse that settles | Static ring |
| 11 | Trajectory smoke thread | In-house line + particle head from `backTrajectory` (same math as Map view) | 48 h back-trajectory of the selected city; origin ring labelled "48 h earlier" | Moving head with fading trail | Static path + origin ring |
| 12 | Labels | HTML markers projected on the sphere with collision rejection | Top values, selected, hovered, origin | None | Same |

**Lenses.**

| Lens | Rail + card read | Globe / map reads |
| --- | --- | --- |
| Air (default) | India national pulse for the selected pollutant, watchlist, pollutant fingerprint on the field card | City plumes, wind threads, trajectory, fires if toggled |
| Fire | Fire detections, FRP totals, nearest detections to the selected city | Embers prominent, wind threads |
| Carbon | World ranking; selected country's CountryCard | Country fills, fountains, sector fan |

**Pollutant selector (Air lens):** PM2.5, PM10, NO₂, SO₂, O₃, CO, CO₂, CH₄, AOD — all CAMS hourly,
all labelled modelled. PM2.5 keeps the CPCB bands. Other criteria gases are coloured by their
multiple of a printed WHO 2021 guideline value. CO₂ (ppm) and CH₄ (µg/m³) are compared with the
CAMS world-city background for that hour and are not given a health band. AOD is labelled column
optical depth, not a surface concentration. The **pollutant fingerprint** strip on the field card
lists which gases are elevated, with "consistent with" wording and no percentages (ADR 0008).

**Carbon lens:** reads static `carbon.json` (OWID, CC BY 4.0), latest year per country, fetched
lazily. The CountryCard always prints the year and "territorial annual emissions" and separates the
CO₂ fuel mix (coal, oil, gas, cement, flaring, land use) from the total-GHG sector split (CO₂e).
No city-level CO₂ emissions are derived from country totals.

**Interaction.** Drag to orbit with inertia, wheel/pinch to zoom, slow idle auto-rotation that stops
on interaction, click city/country to select and fly, hover for a tooltip, search finds world cities
and countries (flagship: Indian cities). A custom focus/rotation helper keeps keyboard selection
working (arrow keys rotate the camera to the selected city when the globe has focus).

**Failure and fallback.** Globe chunk error → Map view. `carbon.json` fetch error → the Carbon lens
shows an explicit error state in the rail/card and the previous view stays usable; no invented
numbers. End of Day 5 is the recorded fallback decision point (15-day plan).

---

## 10. Security, privacy and compliance

| Control | Implementation |
| --- | --- |
| Least-privilege reads | RLS enabled on all seven tables; `SELECT` policies for `anon, authenticated`; no write policies; table grants revoked from `anon` before granting `SELECT` only |
| Secrets | Only in GitHub repository secrets. Vercel gets `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` at most. No `.env` is committed |
| Assistant | Local only; refuses a service-role-looking key; allow-listed RPC names; typed + clamped args; no SQL evaluation path |
| Browser hardening | `vercel.json` sets `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy` |
| Input hygiene | City argument regex; PostgREST parameter binding; React escapes all data-derived strings |
| Data licence | Open-Meteo attribution (CC BY 4.0) and NASA FIRMS credit in the map credit line and Method modal; DataMeet SoI boundary CC-BY-SA 4.0 / ODbL with attribution; Natural Earth public domain; planned: OWID CO₂ CC BY 4.0 credited wherever carbon numbers appear |
| Third-party code (planned reuse) | MIT notices for `three-globe`, `cobe`, `github-globe` retained in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md); adapted files carry a copyright header; no code from repositories with unverified licences (ADR 0007) |
| Boundaries | India outline follows the Survey of India aligned DataMeet layer; neighbours are simplified context only and labelled as such (ADR 0006). Planned globe: India keeps the SoI-aligned polygon; other countries use Natural Earth 110m context-only outlines |
| PII | None collected; no accounts, no analytics beacons, no cookies |

**Threat model highlights**

- *Abusive scraping of the anon key*: only public data is exposed; egress is capped by the free plan
  and the read shape is small. If needed, add a Supabase spend cap and swap to an Edge Function proxy.
- *Prompt injection through data*: FORMATS tool outputs are JSON values only (place names,
  numbers); the system prompt treats tool content as data. The attacker-controlled surface (city
  names) is validated to a name regex and never interpreted as instructions.
- *Malicious forecast or observation rows*: only the service-role key can write, and that key lives
  in GitHub Actions secrets.

---

## 11. Observability, SLOs and cost guardrails

### 11.1 Signals (no extra infrastructure)

| Signal | Where | Use |
| --- | --- | --- |
| `runs` rows | Postgres | Job history, rows written, error tail; drives a Day-14 health check |
| `atlas_freshness` view | Postgres | Freshness of observations, forecasts, fires, station readings |
| Workflow step summary | GitHub Actions | Human-readable per-run JSON summary |
| Freshness assertion | `hourly.yml` final step | Fails the job if the newest observation is older than 4 h |
| `/__VAYU_DEBUG__` | Browser (non-enumerable global) | Ready flag, layer ids, hour index, mode, selected city, visible counts — used by QA |
| `scripts/qa.mjs` | Local / CI optional | Desktop and mobile screenshots, console capture, mode/search/scrub assertions |

### 11.2 Service objectives

| Objective | Target | Measured by |
| --- | --- | --- |
| Hourly data freshness | Latest observation ≤ 2 h old at least 95% of hours; never > 4 h without a red badge | `atlas_freshness`, runs |
| Ingest reliability | ≥ 23 successful runs per 30-day window | `runs` |
| Page availability | Static CDN availability; demo fallback renders if Supabase is down | Vercel | 
| Web console errors | Zero on load and during QA flows | `qa.mjs` |
| Forecast honesty | 100% of displayed forecast hours either carry a model version or are labelled illustrative/none | Field card + `provenance.hasModelForecasts` |

If freshness is violated, the UI continues to show the last good data with its observation time;
the provenance badge is the contract that tells a viewer how old "now" is.

### 11.3 Free-tier guardrails

| Resource | Limit (from the roadmap) | Our usage | Guardrail |
| --- | --- | --- | --- |
| Open-Meteo | 10,000 calls/day, 5,000/h, 600/min, non-commercial | Today: 1 hourly run ≈ 80 calls (40 cities × 2 endpoints) → ≤ 1,920/day. Planned with ~50 world cities: ≈ 180 calls/run → ≤ 4,320/day, or fewer with multi-location batches; backfill ≈ 320 calls one-off | Single batched run per hour; multi-location batches for world cities where the API allows; no per-visitor calls; caching archive shards |
| OWID CO₂ (planned) | none (static CSV download) | Two CSVs fetched at build/snapshot time and cached in `data/cache/` | Never fetched by the browser; served from `carbon.json` |
| OpenAQ | 60/min, 2,000/h | ≤ 40 calls/hour when enabled | Throttled sequentially; optional key |
| NASA FIRMS | 5,000 transactions / 10 min | 24 calls/day; planned global: two 24 h satellite CSVs per snapshot (NOAA-20 + NOAA-21) | Area endpoint or public CSV fallback; global CSVs cached and downsampled at build time |
| Supabase | 500 MB DB, 5 GB egress, pauses after 7 days idle | ~10–40 MB steady state; browser reads ~1–2 MB per load | Hourly job keeps it awake; retention; §5.4 watch-table |
| GitHub Actions | Free for public repos; schedules disabled after 60 days without repo activity | 720 runs/month + CI | Commit activity or a monthly keepalive note in runbook |
| Vercel Hobby | 100 GB, non-commercial | Static assets | No serverless functions in this design |
| Ollama | Local GPU | Laptop only | Not in the request path of the public site |

---

## 12. Scaling path

1. **Readers grow.** The static bundle is already on a CDN. Add immutable cache headers for `/assets`
   (in `vercel.json`) and `Cache-Control` via a thin proxy only if PostgREST egress becomes the cost.
2. **Cities grow (40 → 400).** UI density breaks first: label collision and fire counts. Switch top
   labels to screen-space clustering and move national aggregates into an RPC/materialised view
   refreshed hourly. `observations` grows linearly (86k → 864k rows/90 days) — still small.
3. **History grows.** Keep Postgres hot-only; archive to Parquet in Supabase Storage or a public
   object bucket, and query with DuckDB-WASM for a "this day last year" mode.
4. **Forecast cadence.** Move from hourly to 3-hourly issuance for 24/48/72 h (already a batch keyed
   by `issued_at`), or add 6-hourly nowcasts as a new horizon.
5. **Trajectories beyond the client.** Replace IDW with a small gridded wind field (e.g. 0.25°
   Open-Meteo wind grid packaged as a static JSON per hour) and compute true 3D trajectories offline;
   the UI contract (`trajectory.points`, timestamps, origin) stays unchanged.
6. **Assistant as a product (only with a budget and a review process).** A hosted model behind an
   Edge Function with the same five RPCs, rate limits, logging and an answer disclaimer. Until then
   it stays local.
7. **World and carbon (planned phase).** The globe is the scale surface: adding a city is adding a
   config row, and world-country carbon already covers every country with data. Label density is
   managed with top-N labels and hover details; world-city rows in Postgres scale linearly as in
   item 2. National aggregates and assistant RPCs stay India-scoped until a separate decision
   expands them; a world pulse would be a new RPC, not a rewrite.

---

## 13. Testing strategy

| Layer | Tool | What it proves |
| --- | --- | --- |
| Engine unit + orchestration | pytest (31 tests): `test_validate`, `test_ingest`, `test_trajectory`, `test_features`, `test_train_predict`, `test_snapshot`, `test_firms_snapshot` | Range cleaning, retry/backoff, idempotent orchestration with fakes, IDW/trajectory math, time-ordered splits, quantile coherence, persistence baselines, snapshot assembly, FIRMS parsing/dedupe |
| Engine lint | `ruff check`, `ruff format --check` | CI gate in `.github/workflows/ci.yml` |
| Web type + build | `tsc --noEmit && vite build` | Strict types, production bundle |
| Web visual + interaction | `scripts/qa.mjs` (Playwright, SwiftShader WebGL) | Desktop 1440×900 and mobile 390×844 screenshots; modes; search palette; About modal; timeline scrub; bottom sheet; drawer; zero console errors/warnings |
| Assistant | `--selftest` (18 checks), eval harness selftest (30 questions, 12 scorer cases) | Argument validation, injection rejection, loop recovery, transport failure, tool-budget cap, evaluator correctness |
| Data honesty | Snapshot tests + provenance strings + snapshot meta | Demo payload cannot claim model forecasts; low-confidence fires dropped; nulls stay null |
| CI | `ci.yml` | Builds web; lint, format, pytest engine on every push/PR |
| Planned globe + carbon (Day 3–8) | New pytest cases + extended `scripts/qa.mjs` | Multi-location parsing, extended variable validation, OWID year/sector mapping, carbon null handling, snapshot v2 invariants; globe loads (`view === 'globe'`), pollutant switch updates values and colours, carbon card numbers match `carbon.json`, chunk error falls back to the Map view, console still clean |

Not yet automated: live Supabase integration tests (need a project), GitHub Actions dry run, live
LLM eval (needs Ollama), visual regression diffs (screenshots are reviewed manually). Globe and
carbon tests arrive with the build days (15-day plan, Days 3–8).

---

## 14. Operations

See [`docs/RUNBOOK.md`](docs/RUNBOOK.md) for step-by-step procedures. Summary:

- **Deploy order:** apply SQL migration → set GitHub secrets → enable `hourly.yml` (dry run, then
  live) → set Vercel env (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) → deploy → check `/`.
- **Common failures:** stale badge (read `runs` + `atlas_freshness`), Supabase paused (send a manual
  workflow run), Open-Meteo limit (reduce backfill workers; hourly job already batched), UI falls back
  to demo (check env vars on Vercel).
- **Retention emergency:** lower `RETENTION_POLICY["station_readings"]` to 30 days in
  `engine/src/vayu/retention.py` and the next hourly run reclaims space.
- **Planned phase (from Day 3–8):** `carbon.json` rollback is a file revert
  (`git checkout -- apps/web/public/data/carbon.json`); a globe failure falls back to the Map view
  through its error boundary, so the map release is never blocked by the globe chunk; QA gains globe
  screenshots and a `view === 'globe'` assertion.

---

## 15. Delivery plan and gates

Two calendars describe the same system. The **15-day plan** is the working plan for the internship
window: one focused block per day, each ending in evidence that can be quoted in the daily report.
The **mapped 30-day plan** keeps the original roadmap's calendar and shows where its days now sit.
Day-by-day notes, cut list, fallback and disclosure: [`docs/internship/15-DAY-PLAN.md`](docs/internship/15-DAY-PLAN.md).

### 15.1 Fifteen-day plan (current)

Record the Day 1 calendar date when the clock starts. **G6** (7 consecutive days of successful hourly
runs) is the only calendar-gated item, so the hourly workflow goes live on Day 1. The repository
starts with a pre-built prototype; daily and final reports separate the Day-1 baseline from the work
done on each day.

| Day | Focus | Ends with |
| --- | --- | --- |
| 1 | Live spine: git baseline, Supabase project, migration + schema additions (`co2_ppm, ch4, aod, dust`, `cities.country, region`) applied, RLS checks, secrets, first manual run | Streak clock started; first `runs` success row; anon SELECT 200 / INSERT 401–403 |
| 2 | Confirm the scheduled tick; start 12-month backfill | **G1** two scheduled ingests succeed; freshness view fresh; anon cannot write |
| 3 | Data expansion: extended CAMS gases, ~40–60 world cities, OWID carbon, global FIRMS, world geo, snapshot v2 + tests | Snapshot v2 + `carbon.json` + `world-countries.geojson`; engine tests green |
| 4 | Globe shell: R3F + `three-globe`, ink sphere, land, terminator, orbit, Globe / Map switch, notices | Globe screenshots; chunk sizes recorded; `THIRD_PARTY_NOTICES.md` updated |
| 5 | Air lens: pollutant selector, rising particle plumes, labels, picking, pollutant fingerprint | Lens screenshots; values match data; **fallback decision point** |
| 6 | Fire embers, wind flow threads, trajectory smoke thread on the globe; Atlas / Forecast / Origins preserved | Mode screenshots; layer toggles verified; forecast hides fires and trajectory |
| 7 | Carbon lens: country fills, emission fountains, sector fan, CountryCard with year and source | Numbers spot-checked against OWID; card screenshots |
| 8 | Integration, mobile globe + sheet, performance tiers, QA script extension, public demo deploy | **G2** public demo clean at 1440×900 and 390×844 |
| 9 | Train, judge and commit the model; hourly run writes forecasts; flip Vercel env to live; live QA | **G3** model gate · **G4** live forecasts and globe · **G6** 7-day streak |
| 10 | Assistant live evaluation with Ollama; fix tool descriptions; record the run | **G5** pass rate ≥ 0.80 with zero executed SQL/injection attempts |
| 11 | Hardening drills from the runbook, phone and accessibility pass, performance budget recorded | Drill notes; issues closed or explicitly deferred |
| 12 | Report and documentation to final state; ADR statuses updated | Report draft; updated status board |
| 13 | Slides, 3-minute demo video, first rehearsal | Deck, video, rehearsal notes |
| 14 | Buffer / final rehearsal (absorbs G3 or globe overruns) | Buffer decision recorded |
| 15 | Freeze, tag, submit | Release tag; final evidence table |

**Gates.** **G1** two consecutive scheduled ingests succeed and the anon key cannot write.
**G2** the public Vercel demo URL works on laptop and phone; globe, three lenses and the pollutant
selector render from the demo snapshot. **G3** the model beats persistence on held-out MAE at 24, 48
and 72 h (or the shortfall is documented) and empirical coverage is reported. **G4** the live site
shows forecasts labelled with the model version and the globe reads live Supabase rows with no
fallback banner. **G5** the 30-question assistant evaluation scores ≥ 0.80 with zero executed
SQL/injection attempts. **G6** 7 consecutive days of successful hourly runs (clock started Day 1)
plus a phone-sized smoke test before submission.

**Fallback if the globe slips (decided at the end of Day 5).** Ship the existing MapLibre atlas as
the default view with the **Air lens** (PM2.5 + CO₂/CH₄ selector and fingerprint) and the carbon
**CountryCard**, dropping the globe chunk, particle plumes, embers, emission fountains and sector
fan. The Day-3 data work is kept. Record the decision in the Day-5 report and in ADR 0007.

**Cut list.** Anomaly flags; sector fan and fountains (first visual to drop); vendor splitting
beyond the globe chunk; redesigning the shipped chrome; more than one retrain round; ammonia;
city-level CO₂ inventories; server-side trajectories.

### 15.2 Mapped 30-day plan (original calendar)

For reference and for the report's "planned vs actual": the original calendar (Weeks 1–4) is kept
below; the sequence is tightened so the same gates apply. Day-by-day detail and the critique behind
these changes are in [`docs/ROADMAP_CRITIQUE.md`](docs/ROADMAP_CRITIQUE.md).

| Week | Outcomes | Gate (must be true to proceed) |
| --- | --- | --- |
| 1 — Data spine | Repo + engine env (Day 1–2); 40 cities chosen with coverage check (Day 3); Open-Meteo/OpenAQ/FIRMS clients with retry (Day 4–5); schema + RLS migration applied (Day 6); idempotent ingest + hourly workflow live (Day 7) | **G1:** two consecutive scheduled ingests succeed; `runs` shows success rows; anon can SELECT but INSERT is denied |
| 2 — History, model, first release | 12-month backfill (Day 8); validation rules documented (Day 9); deploy static map + demo snapshot to Vercel — **first release**; EDA + baselines (Day 10–11); features + splits (Day 12); train 24/48/72 h quantile models (Day 13); size check (Day 14) | **G2:** demo URL is public and works on phone + laptop; **G3:** model beats persistence on held-out MAE at all three horizons (or shortfall documented) and coverage is reported |
| 3 — Forecasts, 3D atlas | Promote model, inference in hourly job (Day 15); pull live path in UI + provenance (Day 16); custom MapLibre style + geo assets (Day 17); deck column + fire layers (Day 18); wind comets + trajectory + origins mode (Day 19–20); field card, timeline, modes, search polish (Day 21) | **G4:** live mode shows forecast rows labelled with model version; Origins mode fits trajectory; QA screenshots clean at 1440 and 390 px |
| 4 — Assistant, hardening, delivery | Fixed RPCs + assistant client (Day 22–23); 30-question eval and fixes (Day 24); mobile sheet/drawer + accessibility pass (Day 25); staleness/empty states, failure drills, runbook (Day 26); **feature freeze** (Day 27); report + limitations (Day 28); slides, demo video, viva rehearsal (Day 29); tag, README, submission (Day 30) | **G5:** assistant eval pass rate ≥ 0.80 with zero SQL executions; **G6:** 7 consecutive days of successful hourly runs and a phone-sized smoke test before submission |

Note on Day 17 ("anomaly flags" in the original roadmap): kept in scope as a stretch item only. A
defensible anomaly needs a baseline definition and validation; shipping a coloured badge without one
would violate the honesty rule. The field card already shows the 24 h change and the 48 h history,
which is the honest core of the idea.

---

## 16. Risks and mitigations

| Risk | Likelihood | Impact | Mitigation in this architecture |
| --- | --- | --- | --- |
| Cron delayed or skipped | High (GitHub schedules are best-effort) | Stale map | 48 h lookback heals; `runs` history; freshness assertion fails loudly; UI shows observation time |
| Upstream rate limit / outage | Medium | Missed hour | Retry with backoff + jitter; optional keys; next run heals; sources are independent (a FIRMS failure should not wipe air data — handled by per-source fetch order) |
| Supabase free project pauses after 7 idle days | Medium if cron stops | Demo fails | Hourly keep-alive; runbook check before demo; workflow_dispatch manual run resumes it |
| GitHub disables schedules after 60 days inactive | Medium after submission | Silent staleness | Monthly calendar reminder in runbook to push/run workflow |
| Modelled values mistaken for monitor readings | High if unlabelled | Credibility / harm | Separate tables; explicit provenance in every surface; assistant prompt + eval q30 |
| Trajectory read as blame | Medium | Ethical harm | Labelled screening hint everywhere; "Where the air came from" wording; no "source" claims; cone fires labelled "consistent with" |
| Boundary misrepresentation | Low if tested | Submission rejected | SoI-aligned DataMeet layer shipped and attributed; neighbours labelled context only |
| Forecast band under-covers | Medium before calibration | Overconfidence | Empirical coverage in manifest; gate G3; coverage recalibration |
| Model artefact absent on first deploy | Certain until Week 3 | Empty future hours | UI stays blank for future, says why; demo labelled illustrative |
| Bundle too large on low-end phones | Medium | Slow first load | Gzip 714 kB today; vendor split + lazy modal in §9.7; globe is a separate lazy chunk (≤ 700 kB gzip budget) that the Map view never fetches |
| Globe scope overruns the 15-day window | Medium | Slipped gate or thin globe | Fallback decided at end of Day 5: Air lens + CountryCard on the existing map, dropping the globe, fountains and sector fan; Day 14 is buffer; the map release is never blocked by the globe chunk |
| Globe chunk slow or broken on a device | Low–Medium | Blank or heavy globe | Error boundary falls back to the Map view; WebGL capability check before mounting; DPR clamp, particle tiers, pause when hidden |
| Carbon totals misread as local CO₂ exposure | Medium | Misinformation | Year and "territorial annual emissions" on every carbon surface; city CO₂ ppm shown separately as modelled local concentration versus background; no city-level CO₂ emissions derived (ADR 0008) |
| Pollutant signature read as source apportionment | Medium | False causal claim | "Consistent with" wording enforced in copy and review; no percentages; no "caused by"; ADR 0008 |
| OWID slugs or schema change at build time | Low | Carbon build failure | Slugs pinned in one config and validated at build; cached CSVs + last good `carbon.json` retained |
| Global FIRMS volume overwhelms the globe | Medium | Visual noise, slower frames | Dedupe across satellites, confidence filter, downsampling at low zoom; South Asia stays full resolution |
| Pre-existing prototype inflates the internship report | Medium | Credibility | Baseline disclosed in every daily report; evidence columns count only new work (15-day plan, "Disclosure") |
| Secrets leaked | Low | Write access abuse | Service-role key only in Actions secrets; anon key safe by design under RLS; assistant refuses service-role key |
| OpenAQ station gaps | High | Fewer measured rows | `station_readings` is additive; never blocks the map or the model |

---

## 17. Architecture decision records

| ADR | Decision |
| --- | --- |
| [0001](docs/adr/0001-serverless-read-path.md) | Serverless read path: static CDN app reads Postgres via PostgREST under RLS; no FastAPI |
| [0002](docs/adr/0002-station-readings-and-provenance.md) | Separate measured `station_readings` from modelled `observations`; provenance travels with data |
| [0003](docs/adr/0003-quantile-forecast-bands.md) | q10/q50/q90 LightGBM bands, time-ordered evaluation, honest labels when no model exists |
| [0004](docs/adr/0004-kinematic-trajectories.md) | Client-side kinematic back-trajectories as a screening hint, not HYSPLIT or blame |
| [0005](docs/adr/0005-local-assistant.md) | Assistant stays local with fixed read-only RPCs; never a public LLM endpoint |
| [0006](docs/adr/0006-custom-map-and-soi-boundary.md) | Custom MapLibre style, no raster tiles, Survey-of-India aligned boundary |
| [0007](docs/adr/0007-globe-renderer-and-mit-reuse.md) | Three.js globe (lazy R3F + three-globe chunk) as default view, MapLibre map kept; MIT reuse from `three-globe`, `cobe`, `github-globe` with notices retained — **accepted, implementation pending** |
| [0008](docs/adr/0008-carbon-and-pollutant-lenses.md) | Pollutant and carbon lenses: city hourly CAMS gases, national annual OWID CO₂ as static data, "consistent with" signatures instead of source apportionment — **accepted, implementation pending** |

---

## 18. What was verified, and what still needs a live account

**Verified in this workspace**

- `npm run build` (TypeScript strict + Vite production build) passes.
- Headless Chromium (Playwright + SwiftShader WebGL) loads the built app with zero console errors or
  warnings; Atlas, Forecast and Origins modes switch layers correctly; search selects Delhi and flies
  to it; timeline scrubbing changes the hour and column heights; About modal, mobile bottom sheet and
  drawer open; screenshots reviewed at 1440×900 and 390×844.
- Engine: 31 pytest tests pass; ruff check and format clean; `vayu snapshot` produced `demo.json` from
  live Open-Meteo and FIRMS data on 27 Dec 2026; `vayu build-geo` produced the simplified GeoJSON.
- Assistant: 18 offline checks pass; eval harness passes its selftest.

**Probed live on 27 Dec 2026 — inputs for the planned phase, not yet built**

- Open-Meteo CAMS returns hourly `carbon_dioxide` (ppm), `methane` (µg/m³), `aerosol_optical_depth`
  and `dust` for cities, historical and forecast; multi-location batches return an array;
  `ammonia` is null everywhere outside Europe and is therefore omitted.
- OWID CO₂ dataset (≈ 34 MB, 79 columns, CC BY 4.0) and the pinned sector/methane grapher CSVs
  download and parse; several guessed slugs return 404, hence pinning and build-time validation.
- Global FIRMS 24 h CSVs for NOAA-20 and NOAA-21 are reachable (≈ 64k rows each; the SUOMI global
  path returned a header only). Natural Earth 110m countries are cached (177 features).
- npm versions checked: `three@0.188.0`, `@react-three/fiber@9.8.2`, `three-globe@2.45.7`,
  `@types/three@0.188.0`; MIT licence files of `three-globe`, `cobe` and `github-globe` were read.

**Not built — do not mistake for shipped features**

- No globe chunk, pollutant selector, carbon lens, `carbon.json`, CountryCard, world-city data,
  extended database columns or MIT-reused code exists in the repository yet. `THIRD_PARTY_NOTICES.md`
  records the cleared reuse in advance; ADRs 0007–0008 are marked "Accepted — implementation
  pending". The build days are Days 3–8 of the [15-day plan](#151-fifteen-day-plan-current).

**Needs credentials or infrastructure not present here**

- Applying `supabase/migrations/0001_init.sql` to a real Supabase project and exercising RLS/RPCs.
- Running `hourly.yml` on GitHub (secrets, cron, freshness step).
- Deploying to Vercel with live env vars.
- Backfilling 12 months, training, and promoting a LightGBM manifest.
- A live assistant session against Ollama + Supabase.

Until those are done, the shipped front end runs on the committed real-feeds demo snapshot and
labels itself as such on every screen.
