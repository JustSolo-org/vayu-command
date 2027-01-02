# Daily report — Day 6 · 2027-01-02

**Baseline note:** pre-existing at Day 1 = engine, MapLibre atlas, demo snapshot, schema/workflows
(written), assistant code. Days 1–3 were completed on 2026-12-30; Day 4 (globe shell) on
2026-12-31; Day 5 (Air lens) on 2027-01-02; work below is what was done for Day 6.

## Morning check (60 s)
- Latest scheduled hourly ingest: 1 Jan 2027 17:33 UTC (23:03 IST), `runs.status = 'success'`
  (run 53173936742); previous at 08:31 UTC (run 53113471479) · G1 streak already satisfied (runs
  52843724182, 52889160564, 52954171654) · failed scheduled runs since the 30 Dec URL fix: 0
- `demo.json` v2: 96 cities, 7,067 fires (570 high confidence, 6,497 nominal; FRP 0.08–618.03,
  median 7.38; acquired 29 Dec 00:00Z → 30 Dec 14:07Z), 72 wind seeds, 121 hours, `nowIndex` 48;
  engine untouched at 36 tests pass, ruff clean

## Goal for today
Ship Day 6: fire embers, wind flow threads and the 48 h trajectory smoke thread on the globe, with
Atlas / Forecast / Origins rules → D6.

## Did
- `apps/web/src/globe/GlobeScene.tsx`:
  - **Fire embers** (`EmberLayer`, original shader `Points`): size and brightness scale with FRP
    (`log1p(frp)`), warm high-confidence / amber nominal colours, soft halo + bright core; per-ember
    flicker and slight drift along the wind sampled from the same coarse city wind field used by the
    Map view (screening hint only). Recent 24 h fires in Atlas, 36 h in Origins, none in Forecast;
    mobile thins nominal embers and scales sizes.
  - **Wind flow threads** (`WindThreadLayer`, original `LineSegments` shader): 72 patina filaments
    from `buildStreamlines` (same seeds as Map view) with a travelling highlight and fading tail;
    static filaments under reduced motion.
  - **Trajectory smoke thread** (`TrajectoryLayer`, original `LineSegments` shader + origin ring):
    copper-vermilion thread from the origin ring to the selected city, travelling head with fading
    trail, one-shot ease-out pulse on the ring; static under reduced motion.
  - **Origins auto-fit:** switching to Origins rotates the globe to the trajectory midpoint
    (`globeOriginFit`); DOM label at the origin projects "48 h earlier · ≈N km <compass>".
  - Globe `mode` / `showColumns` / `firesVisible` / `streamlines` / `trajectory` / `originLabel` /
    `windFields` props wired from `App.tsx`; left-rail layer toggles now hide/show the matching
    globe marks (PM2.5 columns → plumes + halos, Fire detections → embers, Wind streamlines →
    threads, 48 h plume → trajectory + ring + label). Forecast disables fires and plume toggles.
- `apps/web/src/App.tsx`: visible-fire window memo (`globeFires`), globe streamlines memo
  (`globeStreamlines`, 72), `globeTrajectory`; debug surface adds `mode`, `globeFiresVisible`,
  `globeWindThreads`, `globeTrajectory`, `globeOriginLabel`, `globeColumns` (GlobeScene adds
  `globeFiresShown`, `globeMode`, `globeOriginFit`, fit lon/lat).
- `apps/web/src/styles/globe.css`: `.globe-origin-label` chip with vermilion ring mark.
- `scripts/qa.mjs`: globe layer-toggle loop, Origins auto-fit + label check, Forecast zero-fire /
  no-trajectory check and disabled-toggle check, mode screenshots.
- Docs: `docs/DESIGN.md`, ADR 0007, `ARCHITECTURE.md` status board and §9.9 heading, `README.md`
  updated (fire/wind/trajectory marks built; carbon lens still planned).

## Evidence
- `npm run build` clean: `GlobeScene-jWkq84x6.js` 2,205.84 kB / **627.62 kB gzip** (budget ≤700 kB);
  `index-CnSJq8zx.js` 2,562.50 kB / 726.08 kB gzip; CSS unchanged.
- Headless Chromium desktop 1440×900, zero console errors (only three.js's `THREE.Clock` warning):
  - Atlas globe debug: `globeFiresShown: 4015`, `globeWindThreads: 72`, `globeColumns: true`,
    `globeTrajectory: false`;
  - layer toggles: fires off → `0`, on → `4015`; wind off → `0`, on → `72`; columns off → `false`,
    on → `true`; 48 h plume on → `globeTrajectory: true` + label, off → `false`;
  - Origins: `mode: 'origins'`, `globeTrajectory: true`, `globeOriginFit: true` (fit 21.6°N,
    81.8°E), label DOM `48 h earlier · ≈79 km NNE`, `globeFiresVisible: 6725` (36 h window);
  - Forecast: `mode: 'forecast'`, `globeFiresShown: 0`, `globeFiresVisible: 0`,
    `globeTrajectory: false`; fires and plume toggles disabled (`true`/`true`);
  - Day 5 checks still pass: NO₂ 42.8, CO₂ 521, AOD 0.95 match `demo.json`; pick
    kolkata → raipur; hover tooltip unchanged.
- Screenshots (`C:\Users\KRRISH\AppData\Local\Temp\vayu-shots`): `desktop-globe.png` (Atlas, embers +
  wind threads), `desktop-globe-fires-off.png`, `desktop-globe-trajectory.png`,
  `desktop-globe-origins.png` (auto-fit + origin label), `desktop-globe-forecast.png` (no fires, no
  trajectory, toggles disabled), `desktop-globe-atlas.png`, plus refreshed `mobile-globe.png`,
  `desktop-globe-reduced.png`, `desktop-globe-fallback.png`.
- Mobile 390×844, reduced-motion and fallback drills all exit 0: mobile globe
  (`firesShown: 4015`, `wind: 72`) → Map; reduced-motion globe static (`firesShown: 4015`,
  `wind: 72`, frozen time uniforms); fallback lands in `view: 'map'` with `globeFallback: true`.

## Blockers, decisions, surprises
- No blocker. **Fallback decision (end of Day 6): globe continues** — embers, wind threads,
  trajectory thread and Origins auto-fit render cleanly within the chunk budget.
- `WindFieldSet` on the globe uses the 40 India city profiles and the 72 wind seeds, same as the Map
  view, so wind threads sit over India only; global fires still drift using that coarse field and
  are described as a screening hint, not a transport model.
- Ember drift is an oscillation along the local wind direction (no wrap pop) and pauses under
  reduced motion, so static screenshots keep the same ember positions.
- Forecast mode keeps wind threads (wind is forecast data) but empties fires and trajectory, exactly
  like the Map view.

## Next
- Day 7: carbon lens + CountryCard — country fills (total CO₂ ↔ per capita), emission fountains,
  sector fan / stacked arcs, CountryCard with year and source, country search, attribution lines.
