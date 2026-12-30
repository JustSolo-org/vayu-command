# VAYU — 15-day delivery plan (internship evidence calendar)

This is the working plan for the internship window. It replaces the 30-day calendar for day-to-day
purposes: one focused block per day, each ending in something that can be quoted as evidence in the
daily report. The original 30-day roadmap remains the plan-of-record for the project's origin;
the mapping from its days to this plan is in [`ARCHITECTURE.md` §15](../../ARCHITECTURE.md#15-delivery-plan-and-gates).

- **Daily report format:** [`DAILY-REPORT-TEMPLATE.md`](DAILY-REPORT-TEMPLATE.md)
- **Scope this plan delivers:** live data spine, an expanded dataset (other pollutants, world-city
  context, carbon), the Three.js globe with pollutant plumes / fire embers / wind flow threads /
  trajectory plume / carbon fountains, deployed demo, trained forecast model, live site, assistant
  evaluation, hardening and the final report.
- **Important — what is already built before Day 1.** This repository starts with a working
  prototype (engine, real-feeds snapshot, MapLibre atlas, schema, workflows, assistant code) built
  before the clock starts. Daily reports must say so and separate *pre-existing baseline* from
  *work done on the day*. See "Disclosure" below.

## Day 1 date

Record the Day 1 calendar date here when the clock starts: `Day 1 = 2026-12-30` (UTC; first green
`hourly.yml` run 17:47Z, first post-fix scheduled tick due 18:17Z). Days 2 and 3 were done the
same UTC day as a catch-up after two missed calendar days.

The only calendar-gated item is **G6: 7 consecutive days of successful hourly runs**. The hourly
workflow must therefore be live on Day 1, before any globe work begins. If the window is working
days only, Day 9 still lands 8 calendar days after Day 1, which satisfies G6.

## Status at the start of Day 1

| Piece | State before the clock starts | Day it is exercised |
| --- | --- | --- |
| Engine (`engine/`) | Built, 31 pytest pass, ruff clean | D1–D3, D9 |
| Demo snapshot v1 (40 Indian cities, 121 h, fires, wind seeds) | Built from live feeds on 27 Dec 2026 | D1, D8 |
| MapLibre + deck.gl atlas | Built, QA-clean at 1440×900 and 390×844 | D8 |
| `0001_init.sql` | Written, **not executed** | D1 |
| `hourly.yml`, `ci.yml`, `vercel.json` | Written, **not executed** | D1, D2, D8 |
| Assistant + 30-question eval harness | Code and offline selftests pass; **live run not done** | D10 |
| Globe, pollutant selector, carbon lens, world cities | **Not built** — the work of D3–D8 | D3–D8 |
| Trained LightGBM model | Not run yet | D9 |

## The 15 days

| Day | Focus | Work (deliverables) | Gate / evidence to record |
| --- | --- | --- | --- |
| **1** | Live spine; start the streak clock | `git init` + baseline commit; create Supabase project; extend `0001_init.sql` with gas columns (`co2_ppm, ch4, aod, dust`) and `cities.country, region`; apply migration; RLS checks; add GitHub secrets; run `hourly.yml` via `workflow_dispatch` (dry run, then live) | First `runs` row with `status='success'` and `rows_written > 0`; curl evidence: anon `SELECT` 200, anon `INSERT` 401/403; streak clock start timestamp written in the log |
| **2** | Confirm the tick; start the backfill | Watch two scheduled runs at :17; check `runs` and `atlas_freshness`; start `vayu backfill` (12 months, resumable, runs in background); spot-check first archive shards | **G1**: two consecutive scheduled ingests succeed; freshness view fresh; anon cannot write. Evidence: two `runs` timestamps, shard list |
| **3** | Data expansion: world, gases, carbon, global fires | Extend the Open-Meteo client for `carbon_dioxide, methane, aerosol_optical_depth, dust` (batched multi-location where possible); add ~40–60 world cities to the config; cache OWID CO₂ + sector CSVs (pin slugs, validate the latest year per country); cache Natural Earth 110m countries; global FIRMS NOAA-20/21 CSVs with dedupe, confidence filter and downsample; extend `vayu snapshot` and `vayu build-geo` to emit **snapshot v2**, `carbon.json` and `world-countries.geojson`; extend validation ranges and tests | Snapshot v2 files exist; engine tests green with new count; `carbon.json` country count and latest year printed in the log; cross-check 5 countries against the OWID CSV by hand |
| **4** | Globe shell | Install `three`, `@react-three/fiber`, `three-globe`, `@types/three`; vendor cobe with its `LICENSE`; lazy `GlobeScene` chunk; ink sphere, copper rim glow, paper India + dot-grain land, graticule, sun terminator from the selected hour, orbit inertia + slow idle spin; Globe / Map switch (globe default); error boundary falls back to Map; notices file and headers completed | Desktop + mobile globe screenshots; chunk sizes recorded; `window.__VAYU_DEBUG__.view === 'globe'`; zero console errors; `THIRD_PARTY_NOTICES.md` "Where used" updated |
| **5** | Air lens on the globe | Pollutant selector (PM2.5, PM10, NO₂, SO₂, O₃, CO, CO₂, CH₄, AOD); rising particle plumes for cities (count/height/speed ∝ value, colour by CPCB band or health reference), ground halos, labels; hover/click picking; left rail legend + pollutant-aware watchlist; field card pollutant fingerprint strip | Screenshots for at least PM2.5, NO₂, CO₂ and AOD; picking selects a city; values match `demo.json`; reduced-motion static state works. **Fallback decision point** (see cut list) |
| **6** | Fire, wind and trajectory on the globe | Fire embers (FRP → brightness/size, flicker, drift along the wind field); wind flow threads with a travelling highlight; 48 h trajectory smoke thread with origin ring and "48 h earlier" label; keep Atlas / Forecast / Origins constraints (forecast hides fires and trajectory; origins auto-fits) | Mode screenshots; layer toggles hide/show the right marks; forecast hour shows no fires or trajectory |
| **7** | Carbon lens + CountryCard | Country fills (total CO₂ ↔ per capita toggle), emission fountains, sector fan or stacked arcs over the selected country; CountryCard with year, total, per-capita, share, cumulative, change since 1990, fuel mix (CO₂) and sector split (CO₂e, labelled separately), source and year; country search; attribution lines updated | Screenshots (world view + India selected + another country); spot-check numbers against OWID CSV; year and source visible in the card |
| **8** | Integration, QA, first public deploy | Mobile globe + bottom sheet for lenses; keyboard/search across world cities; performance tiers (DPR clamp, particle counts, pause when hidden); empty/error states; extend `scripts/qa.mjs` for globe, lenses, pollutant switch and carbon card; rebuild; deploy demo to Vercel | **G2**: public demo URL loads on laptop 1440×900 and phone 390×844, zero console errors; QA screenshots saved; build sizes recorded |
| **9** | Model day and live flip | `build-panel` → train baselines + quantile LightGBM at 24/48/72 h → judge against gates → commit `models/manifest.json` + boosters; trigger hourly run so forecast rows are written; flip Vercel env to Supabase and redeploy; run QA against the live path | **G3**: beats persistence on held-out MAE at 24/48/72 h, or the shortfall is documented, coverage reported; **G4**: live badge, forecasts labelled with the model version, globe reads live rows, no fallback banner; **G6** check: 7+ consecutive successful runs |
| **10** | Assistant live evaluation | Pull `qwen2.5:7b-instruct`; run `assistant/vayu_assistant.py` against the live project; run the 30-question eval; fix tool descriptions or questions, record the run | **G5**: pass rate ≥ 0.80 with zero executed SQL/injection attempts; `assistant/eval/last_run.json` committed |
| **11** | Hardening and evidence pass | Failure drills from `docs/RUNBOOK.md` (stale data, paused project, demo fallback, bad model rollback, expired key); phone smoke test; accessibility pass (focus order, dialog semantics, reduced motion); performance budget recorded | Drill notes with timestamps; issue list closed or deferred explicitly |
| **12** | Report and documentation | Update docs to final state (What was verified, status board); write the internship report from the daily logs; ADRs 0007/0008 statuses updated to implemented; regenerate demo snapshot if feeds changed | Report draft + doc diff link |
| **13** | Slides, demo video, rehearsal | 8–10 slides (problem, architecture, data, globe, carbon, model, evaluation, limits); 3-minute screen-recorded demo; first viva rehearsal with timer | Slide deck link, video link, rehearsal notes |
| **14** | Buffer / final rehearsal | Absorb overruns (most likely: G3 training or D5–D7 globe polish). No new features. Final rehearsal | Buffer used: yes/no + reason |
| **15** | Freeze, tag, submit | Feature freeze; `npm run build`, engine tests, QA `(clean)`; tag `v0.x.y`; check no secrets or large artefacts; submit report and links | Release tag, final evidence dashboard (freshness, run count, QA output), submission receipt |

## Gates

| Gate | Due | Definition of done |
| --- | --- | --- |
| **G1** | end of D2 | Two consecutive scheduled ingests succeed; `runs` shows success rows; anon can `SELECT` but `INSERT` is denied |
| **G2** | end of D8 | Public Vercel demo URL works at 1440×900 and 390×844 with zero console errors; globe, three lenses and the pollutant selector render from the demo snapshot |
| **G3** | end of D9 | Model beats persistence on held-out MAE at 24, 48 and 72 h (or the shortfall is documented in the manifest and report) and empirical coverage is reported |
| **G4** | end of D9 | Live site shows forecast rows labelled with the model version; globe reads live Supabase rows; provenance badge is Live with no fallback |
| **G5** | end of D10 | 30-question assistant evaluation ≥ 0.80 with zero executed SQL / injection attempts |
| **G6** | D9 check, D15 confirm | 7 consecutive days of successful hourly runs inside the window (clock started Day 1), plus a phone-sized smoke test before submission |

A gate that fails is not skipped: the daily report records the failure, the cause and whether the
next day absorbs it from the buffer (D14). G3 and G4 may slip to D14 if training needs another day.

## Cut list — what is explicitly **not** in these 15 days

In priority order for dropping, not for sneaking in:

1. **Anomaly flags** (original Day 17) — still deferred; a flag needs a baseline definition first.
2. **Sector fan + emission fountains** — first visual to drop under the fallback below.
3. **Chunk/vendor splitting beyond the globe lazy chunk** — only if it takes under an hour.
4. **Redesigning the existing chrome** (top bar, left rail, field card shell, timeline) — the shipped
   design is frozen; new UI work lives only in the new lens, globe and carbon surfaces.
5. **More than one training/tuning round** — train once, tune once, ship.
6. **Ammonia** — not available globally from CAMS (null outside Europe); never fake it.
7. **City-level CO₂ emissions** — no defensible open dataset; the carbon lens stays national.
8. **Server-side trajectory recomputation / HYSPLIT** — remains a client-side screening hint.
9. Accounts, notifications, i18n, PWA, further cities beyond the world-city set.

## Fallback if the globe slips

Decide at the end of **Day 5**. If the globe cannot render plumes, picking and OrbitControls cleanly
by then, ship instead:

- the existing MapLibre atlas as the default view with the **Air lens** (PM2.5 + CO₂ + CH₄ pollutant
  selector and pollutant fingerprint), and
- the **carbon CountryCard** driven by country selection on the map,
- dropping particle plumes, fire embers, emission fountains, the sector fan and the globe chunk.

The data work (D3) is not wasted in that case — the carbon data still powers the card. Record the
decision and the reason in the D5 daily report and in ADR 0007's status line.

## Disclosure (pre-existing baseline)

The repository at Day 1 already contains a working VAYU prototype. The internship window is used to
take it from a local prototype to a deployed, expanded, evaluated product. Every daily report and
the final report should carry one sentence saying so, for example:

> *Baseline at Day 1: the engine, MapLibre atlas, demo snapshot, schema, workflows and assistant
> code were pre-built before the internship clock started. Work reported for Day N is what was done
> on Day N.*

The evidence columns above are designed so that the new work is countable without inflating the
baseline.

## Morning check (60 seconds, every day)

1. Open `atlas_freshness` (Supabase SQL editor or REST): `latest_observation_at` age < 2 h?
2. Count consecutive `success` rows in `runs` (streak still alive?).
3. Database size (Supabase dashboard) — still far below 500 MB?
4. Any failed run from yesterday — read `runs.error`, decide if it heals by itself.
5. Write today's single objective and the gate or evidence it should produce.
