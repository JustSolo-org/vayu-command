# Daily report — Day 4 · 2026-12-31

**Baseline note:** pre-existing at Day 1 = engine, MapLibre atlas, demo snapshot, schema/workflows
(written), assistant code. Days 1–3 were completed on 2026-12-30 (live spine, backfill, snapshot v2);
work below is what was done today.

## Morning check (60 s)
- Latest scheduled hourly ingest: 11:12 UTC (16:42 IST), `runs.status = 'success'` · G1: 3 consecutive
  scheduled successes (30 Dec 21:29 UTC, 31 Dec 02:49 UTC, 31 Dec 11:12 UTC)
- Failed scheduled runs since the 30 Dec URL fix: 0 · DB/anon checks from Day 1 bootstrap: 20/20 PASS

## Goal for today
Ship the Day 4 deliverable: lazy Three.js globe shell as the default view, with Globe / Map switch and
Map-view fallback → D4.

## Did
- Installed `three@0.188.0`, `@react-three/fiber@9.8.2`, `three-globe@2.45.7`, `@types/three@0.188.0`
  and vendored `cobe@2.2.1` with its MIT `LICENSE` for the boot glyph and About panel.
- Built lazy `apps/web/src/globe/GlobeScene.tsx` (default export, React Three Fiber `<Canvas>`):
  ink sphere, copper rim glow + atmosphere, patina graticule, Natural Earth dot-grain land, paper
  India polygon, day/night terminator from the selected hour, 96 city points, global fires, sparse
  stars, drag/inertia, slow idle spin (off under reduced motion), DPR capped 1.75 desktop / 1.5 mobile.
- Added Globe / Map switch in `MapToolbar`; globe is the default, Map keeps the existing 40-city
  MapLibre atlas and its 3D/Flat controls; globe sits behind an error boundary that falls back to Map.
- Split data paths in `App.tsx`: globe receives all 96 cities + global fires; Map, panels, watchlist,
  search and national summary stay India-only (40 cities).
- Added debug surface `window.__VAYU_DEBUG__.view` (`globe`/`map`) + `globeReady`, globe counts.
- Added `Suspense` fallback, About-modal credit, noticed-file headers; extended `scripts/qa.mjs` with
  globe and fallback screenshots.

## Evidence
- Commit: `d3e1b36` (code + docs, Day 4).
- `npm run build` → clean (Vite 2.98 s). Chunks: `GlobeScene` 2,190.31 kB / **622.82 kB gzip**
  (budget ≤700 kB gzip), main 2,551.93 kB / 723.08 kB gzip, CSS 20.44 kB gzip.
- Headless QA (desktop 1440×900 + mobile 390×844, SwiftShader Chromium):
  `view: 'globe'`, `globeReady: true`, `globeCities: 96`, `globeFires: 7067`,
  `globeWorldFeatures: 177`, `globeIndiaFeatures: 1`, `selectedId: 'kolkata'`;
  Map click → `view: 'map'`, `ready: true`, mode/search/scrub/sheet/drawer all pass.
  **Zero console errors**; one non-app warning from three.js internals
  (`THREE.Clock ... deprecated, use THREE.Timer`) per context.
- Fallback drill (block `geo/world-countries.geojson`): boundary catches `Failed to fetch`,
  app lands in `view: 'map'`, `ready: true` with the India atlas; 2 expected fetch errors only.
- Screenshots (`C:\Users\KRRISH\AppData\Local\Temp\vayu-shots`): `desktop-globe.png`,
  `desktop-atlas.png`, `mobile-globe.png`, `mobile-atlas.png`, `desktop-globe-fallback.png`.
- Third-party files: `THIRD_PARTY_NOTICES.md` updated (three-globe + cobe in use; github-globe not
  copied); `docs/DESIGN.md`, `docs/adr/0007-...md`, `ARCHITECTURE.md`, `README.md` status updated.
- G1 evidence: scheduled run IDs `52843724182`, `52889160564`, `52954171654`, all `success`.

## Blockers, decisions, surprises
- `three-globe` exposes only one `pointsData` layer, so fires were moved to an original Three.js
  `FireLayer` (`THREE.Points`, high vs nominal confidence); cities stay on three-globe points.
- GitHub's scheduled `:17` ticks ran late / skipped some hours (21:29, 02:49, 11:12 UTC). Three
  consecutive scheduled runs are green, so G1 is met on runs; cadence stays worth watching for G6.
- Fallback relies on the globe boundary; verified by aborting one geo fetch in QA.

## Next
- Day 5: Air lens — pollutant selector (PM2.5 + gases/AOD), plume marks on the globe, picking and
  selected-city card on the globe; fallback decision point at end of Day 5 if the lens slips.
