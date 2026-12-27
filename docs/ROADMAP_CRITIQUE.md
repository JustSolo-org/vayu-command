# Critique of the original 30-day roadmap

Source reviewed: `India environmental command center 30-day roadmap.docx` (27 Dec 2026, @Krrish Kumar).
The original is a sound, cost-aware plan. This note records what is strong, what is underspecified
or risky, and how the shipped architecture responds. It is written to be read alongside
[`ARCHITECTURE.md`](../ARCHITECTURE.md).

## What the roadmap gets right

- **Cost is designed in, not hoped for.** Free tiers are named with their limits and the architecture
  (static CDN + serverless cron + Postgres REST) has no always-on server.
- **The serving shape is right.** Precomputed forecasts, a read-only public key, and a static SPA keep
  page loads fast and remove FastAPI from the critical path.
- **Local-first ML and assistant.** Keeping history in Parquet and the model on a laptop avoids
  database bloat and per-token bills.
- **Risk table is candid** about runner IP limits, Supabase pausing, GitHub disabling schedules after
  60 days, boundary correctness and the "trajectory read as blame" hazard.
- **The "done means" list is testable** — seven consecutive hourly loads, beats persistence or explain
  why, loads on phone and laptop, explain every feature.

## Gaps and how the architecture closes them

| # | Gap in the roadmap | Why it matters | Response in VAYU |
| --- | --- | --- | --- |
| 1 | **Measured vs modelled data is blurred.** `stations` exists, but `observations` has no source distinction and the table has no provenance columns. | CAMS grid estimates and CPCB monitors differ sharply at street scale; mixing them invites false claims. | ADR 0002: modelled `observations` and measured `station_readings` are separate tables with separate PKs and retention. `forecasts.model_version`, `runs`, and the payload's `provenance` block carry traceability. Every UI surface states modelled vs measured. |
| 2 | **Forecast band is undefined before the model exists.** Day 14 trains, Day 16 adds quantiles, but the public demo ships earlier — what does the chart show on Day 10? | A blank or fake band either looks broken or lies. | Demo snapshot uses Open-Meteo/CAMS as the centre line with an explicitly **illustrative** envelope, labelled so in the data file, field card, About modal and README. Live inference writes nothing until a validated manifest exists; future hours stay blank and the UI says why. |
| 3 | **Idempotency without healing.** "Every load is an upsert" prevents duplicates but does not repair a missed hour. GitHub cron is best-effort. | A single delayed/dropped run leaves a hole that persists into the UI. | Each run rebuilds a 48 h lookback window; `runs` records every attempt; a freshness assertion fails the workflow when observations are > 4 h old; the UI always prints observation time. |
| 4 | **No concrete retention arithmetic or watch-table.** "Under 150 MB, verify on day 14" gives no expected row counts. | The first limit to bite is database size or egress, as the roadmap itself notes. | Row estimates per table in ARCHITECTURE §5.4. `station_readings` is identified as the largest table and the first retention knob (90 → 30 days). Seed data from 40 cities is sized explicitly. |
| 5 | **Trajectory methodology is one line** ("compute 48-hour back-trajectories from hourly wind and match them with fire points"). | It is the most easily challenged claim in the project. | ADR 0004: client-side kinematic path from IDW-interpolated 10 m city winds, 30-minute midpoint steps, steering 0.6 (documented heuristic, not fitted), cone-based fire matching, limits printed in the product. Never called HYSPLIT, never "source attribution". |
| 6 | **Boundary handling is a risk-table row, not an artefact.** | Basemap borders can disqualify a submission. | ADR 0006: custom MapLibre style with no raster tiles; DataMeet SoI-aligned India layer simplified at 0.025°, states at 0.015°, Natural Earth neighbours labelled as context only. Built by `vayu build-geo` with sources cached. |
| 7 | **UI is described only as "React map… 3D layers".** Day 19–21 are three days for columns, fires, wind, slider, smoke paths, and city page. | Three days is unrealistic for a distinctive, accessible, responsive 3D UI; "map" without an interaction model produces a generic dashboard. | This repository implements the full UI as the Day 1–10 vertical slice's design target: a deliberate cartographic system (DESIGN.md), explicit modes with time-semantic constraints, mobile sheet/drawer, keyboard and reduced-motion support. |
| 8 | **Testing is back-loaded (Days 24–26).** | Data bugs found on Day 24 are expensive to trace. | Tests and CI exist from the start: engine unit/orchestration tests, strict TypeScript build, Playwright QA, assistant selftests with synthetic scorer cases. |
| 9 | **Assistant security is a single sentence** ("it never writes raw SQL"). | A prompt instruction is not a control. | ADR 0005: allow-list in Python, five typed RPC functions in Postgres, argument regex/clamps in both layers, no SQL-evaluation path, service-role-key refusal, 30-question eval including SQL-injection and unknown-city items. |
| 10 | **Anomaly flags (Day 17) have no definition.** | An unexplained red badge is an unfalsifiable claim. | Deferred as a stretch item; the field card already shows 24 h delta and 48 h history. Any future flag needs a documented baseline and validation before it ships. |
| 11 | **"Cache reads and load layers only when needed" (Day 25) is vague.** | Vague performance work slips. | Concrete budgets in ARCHITECTURE §9.7: gzip size today, vendor split target, per-frame O(1) layer cloning, paginated reads, and a documented animation clock. |
| 12 | **Nothing measures service health after launch.** | Stale data looks the same as fresh data without a freshness signal. | `atlas_freshness` view, `runs` table, SLOs in §11.2, RUNBOOK procedures, and visible observation timestamps in the UI. |
| 13 | **Day 10 "deploy a plain map" may freeze the wrong UI.** | Two days later the real design arrives and the "plain map" is thrown away. | Demo snapshot + atlas UI are built together as one slice. The production data path swaps in behind `loadData.ts` without redesigning components. |

## Scope expansion (27 Dec 2026): globe, other pollutants, carbon

After the first release was reviewed, the product owner widened the brief: include carbon and its
emissions; include the other major air pollutants and their causes; make "3D" a Three.js globe that
can grow into global monitoring; and replace cylinders and arrows with animated marks that show what
they represent. The critique above still stands; the expansion adds these positions.

| Expansion | Why it is not just "more of the same" | How the architecture responds |
| --- | --- | --- |
| **Three.js globe** | A different renderer from MapLibre. Building sphere projection, country tessellation and label collision from scratch would eat the schedule | Lazy React Three Fiber chunk on `three-globe` (MIT) as the default view; MapLibre atlas kept as the secondary Map view and as the automatic fallback; MIT reuse from `three-globe`, `cobe`, `github-globe` with notices retained (ADR 0007) |
| **Other pollutants** | CAMS global returns PM2.5, PM10, NO₂, SO₂, O₃, CO and also CO₂, CH₄, AOD, dust; `ammonia` is null outside Europe, so it cannot be a global field | Pollutant selector for nine series; PM2.5 keeps CPCB bands; other criteria gases are coloured by a printed multiple of the WHO 2021 guideline; CO₂ / CH₄ are compared with background; AOD is labelled column optical depth (ADR 0008). The six air pollutants were already in the v1 data |
| **"Causes"** | Source apportionment is a research problem, not a chart | City: a **pollutant signature** with "consistent with" wording and no percentages; country: fuel and sector composition from OWID. No blame claims (ADR 0008) |
| **Carbon and emissions** | Open city-level emission inventories do not exist at the needed coverage; country CO₂ is annual and territorial, not the air a person breathes | National annual OWID CO₂ (CC BY 4.0) as a static `carbon.json`: total / per-capita fills, emission fountains, fuel mix (CO₂) and sector split (CO₂e) kept distinct; year printed everywhere; no city CO₂ derived from country totals (ADR 0008) |
| **Global expansion** | World cities and global fires multiply rows and API calls | ~40–60 world cities via batched multi-location calls; global FIRMS deduped and downsampled; country carbon already covers all countries; India stays the primary scope and the assistant stays India-scoped |

**What it costs the schedule.** The expansion is scheduled as Days 3–8 of the 15-day plan
([`docs/internship/15-DAY-PLAN.md`](internship/15-DAY-PLAN.md)): data expansion, globe shell, air
lens, fire/wind/trajectory, carbon lens, then integration. Two consequences follow:

- Original **Day 17 anomaly flags** remain dropped. The cut list also names the sector fan and
  emission fountains as the first visuals to sacrifice under the recorded fallback.
- **Fallback if the globe slips** (decided at the end of Day 5): ship the Air lens (PM2.5 + CO₂/CH₄)
  and the carbon CountryCard on the existing MapLibre view, dropping the globe chunk and particle
  marks. Day-3 data work is kept either way.

The 15-day plan replaces the 30-day calendar for day-to-day delivery because the internship requires
a daily report; the original calendar is kept in ARCHITECTURE.md §15.2 and in the table below so the
report can show planned versus actual.

## Schedule realism

The original plan spends Days 1–9 on data plumbing before any pixel reaches a user, then compresses
all visual design into Week 3. VAYU front-loads a real, screenshot-tested UI against a real snapshot
so the design risk is retired early, and keeps the roadmap's calendar for the credential-dependent
work (Supabase project, GitHub Actions, Vercel deploy, backfill/training, live Ollama eval).

With the scope expansion, the working calendar is the 15-day plan
([`docs/internship/15-DAY-PLAN.md`](internship/15-DAY-PLAN.md)): one focused block per day, the
hourly-workflow clock started on Day 1 so **G6** (7 consecutive successful runs) matures inside the
window, and the globe/carbon build on Days 3–8. The mapping below describes the original 30-day
calendar and where its days now sit.

| Original day | Kept? | Adjustment |
| --- | --- | --- |
| 1–7 | Yes | Day 6 migration includes RLS, indexes, `station_readings`, five fixed-query RPCs and the freshness view. Day 7 workflow adds lookback healing and a freshness assertion. |
| 8–9 | Yes | Validation rules are documented in `docs/DATA_CONTRACTS.md` and enforced in `validate.py`. |
| 10 | Yes, earlier in this repo | Demo snapshot + static atlas exist in this repository already; Day 10 becomes "deploy with live adapter env" and is a gate. |
| 11–14 | Yes | Feature list and split policy are frozen in `features.py` / `train.py`; Day 14 gate reports database size and coverage. |
| 15–16 | Yes | Manifest promotion gate; inference already wired into `ingest-hourly`. |
| 17 | Stretch | Anomaly flags deferred behind a baseline definition. Replaced by geo assets + custom style work. |
| 18–21 | Yes, rebalanced | 18: trajectory lib (already built), 19–20: layers/animation polish, 21: field card/modes/search/mobile QA. |
| 22–24 | Yes | RPCs and assistant already in repo; Day 22–24 become live wiring, 30-question eval, and prompt/model tuning on the laptop. |
| 25–26 | Yes | Mobile and failure-state drills; runbook and freshness alert already written. |
| 27–30 | Yes | Unchanged: freeze, report, slides/video, release. |

## Acceptance criteria, sharpened

The original "done means" list is kept with measurable thresholds:

1. Hourly loads succeed for 7 consecutive days — measured from `runs` (`status='success'`).
2. Model beats persistence on held-out MAE at 24, 48 and 72 h **or** the manifest and report state
   where it does not, with pinball loss and empirical 80% coverage reported per horizon.
3. Public URL loads at 390×844 and 1440×900 with zero console errors in `scripts/qa.mjs`.
4. Every feature, metric and limitation can be explained without notes — the About modal, field card
   provenance lines and DATA_CONTRACTS.md are the study sheet.
5. Anonymous key cannot write: an `INSERT` with the anon key is rejected by RLS (test on Day 6).
6. Assistant evaluation passes ≥ 0.80 with zero executed SQL/injection attempts (q28).
