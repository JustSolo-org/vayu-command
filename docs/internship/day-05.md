# Daily report — Day 5 · 2027-01-02

**Baseline note:** pre-existing at Day 1 = engine, MapLibre atlas, demo snapshot, schema/workflows
(written), assistant code. Days 1–3 were completed on 2026-12-30; Day 4 (globe shell) on 2026-12-31;
work below is what was done for Day 5.

## Morning check (60 s)
- Latest scheduled hourly ingest: 11:12 UTC (16:42 IST), `runs.status = 'success'` · G1: 3 consecutive
  scheduled successes (30 Dec 21:29 UTC, 31 Dec 02:49 UTC, 31 Dec 11:12 UTC)
- Globe shell from Day 4 loads (`view: 'globe'`, `globeReady: true`, zero console errors); engine
  untouched at 36 tests pass

## Goal for today
Ship the Day 5 deliverable: the **Air lens** on the globe — nine-pollutant selector, rising city
plumes, halos, labels, hover/click picking, pollutant-aware rail/card → D5. Fallback decision point.

## Did
- New `apps/web/src/data/pollutants.ts`: one frozen module for the nine pollutants (PM2.5, PM10, NO₂,
  SO₂, O₃, CO, CO₂, CH₄, AOD) with units, WHO 2021 health references, the six × guideline bands,
  the CO₂/CH₄ background ramp, AOD opacity scales, plume strength, world-city background median and
  the pollutant fingerprint helpers.
- `GlobeScene.tsx`: original `PlumeLayer` (shader-driven rising motes, count / height / speed scaled
  by value, colour by band, rebuilt on pollutant or hour change) and `HaloLayer` (ground ring + core
  on the mark's base, enlarged for selected/hovered); `GlobePicker` raycasts the globe sphere to the
  nearest city (hover tooltip + click selects); DOM labels projected each frame for the selected
  city, hovered city and the three highest-value Indian cities; reduced motion freezes plume time.
- `LeftPanel.tsx`: **Air lens** vertical selector (each row: name, national median + unit,
  `× guideline` / `vs bg` / `optical depth`), pollutant-aware national pulse, legend bands with city
  counts, and pollutant-aware watchlist ranking; `FieldCard.tsx` hero now shows the selected
  pollutant with its own band / ratio and a `PollutantFingerprint` strip (nine ticks on one rail,
  absent ticks for missing values, "consistent with" wording only).
- `App.tsx`: `pollutant` state (default `pm25`), background memo, pollutant-aware announcements,
  globe gets `pollutant` + `background` + `onSelectCity`; debug surface adds `lens`, `pollutant`,
  `worldCities`, `globeFallback`, `carbonLoaded`, `pollutantValue`.
- `scripts/qa.mjs`: switches NO₂ / CO₂ / AOD on the globe and compares the debug value with
  `demo.json`; clicks a projected city label to test picking; hovers a label for the tooltip; adds a
  reduced-motion context.
- Docs: `docs/DESIGN.md`, ADR 0007, `ARCHITECTURE.md` status board and `README.md` updated (Air lens
  built; wind/trajectory/fire marks and carbon lens remain planned).

## Evidence
- `npm run build` → clean (Vite 2.67 s): main `index-DF4nCbks.js` 2,561.99 kB / 725.89 kB gzip;
  `GlobeScene` chunk 2,199.12 kB / **625.75 kB gzip** (budget ≤700 kB); CSS 21.23 kB gzip.
- Headless QA desktop 1440×900 (SwiftShader Chromium, zero console errors; one three.js-internal
  `THREE.Clock` deprecation warning):
  - values match `demo.json` for Kolkata at hour 48: NO₂ **42.8 µg/m³**, CO₂ **521 ppm**,
    AOD **0.95** — all `match: true`;
  - picking: clicking the Raipur label changed `selectedId` from `kolkata` → `raipur`;
  - hover tooltip: `Kolkata · PM2.5 199 µg/m³ · Very poor · 2026-12-30 17:00 UTC · modelled, CAMS`;
  - debug: `lens: 'air'`, `pollutant: 'pm25'`, `worldCities: 56`, `globeFallback: false`,
    `globeCities: 96`, `globeFires: 7067`, `hourIdx: 48`.
- Screenshots (`C:\Users\KRRISH\AppData\Local\Temp\vayu-shots`): `desktop-globe.png` (PM2.5 plumes +
  selector + fingerprint), `desktop-globe-no2.png`, `desktop-globe-co2.png`, `desktop-globe-aod.png`,
  `desktop-globe-picked.png`, `desktop-globe-hover.png`.
- Reduced motion: separate context with `prefers-reduced-motion: reduce`; globe renders static
  (plume time frozen) — `desktop-globe-reduced.png`.
- Mobile 390×844 (globe → map, sheet/drawer, zero console errors) and reduced-motion (`desktop-globe-reduced.png`, static plumes) pass; fallback drill lands in `view: 'map'` (`globeFallback: true`, `globeError: Failed to fetch`).

## Blockers, decisions, surprises
- **Fallback decision (end of Day 5): globe continues.** Plumes, halos, hover tooltip, label
  projection and click-picking all render cleanly in headless Chromium within the chunk budget, so
  the MapLibre-only fallback plan is not triggered; the error-boundary fallback stays in place.
- First pick test selected a *world* city label (Riyadh), which the panels ignore because every
  panel, the watchlist and search are India-only. Playback: labels now show the three highest Indian
  cities plus selected/hovered (and the selected city); world cities stay hoverable with the
  tooltip, and clicking one is a no-op until world-city search arrives on Day 8.
- `three-globe` has a single `pointsData` layer, so the aerosol plume, halo and fire marks are
  original Three.js layers (`THREE.Points` with shaders) rather than competing three-globe layers.
- The first Air-lens rail was cramped (nine pollutant rows pushed the watchlist to one row); rows
  were compacted to a single line each.

## Next
- Day 6: fire embers, wind flow threads and the 48 h trajectory smoke thread on the globe; mode
  rules (forecast hides fires and trajectory, origins auto-fits).
