# Daily report — Day 7 · 2027-01-03

**Baseline note:** pre-existing at Day 1 = engine, MapLibre atlas, demo snapshot, schema/workflows
(written), assistant code. Days 1–3 were completed on 2026-12-30; Day 4 (globe shell) on
2026-12-31; Day 5 (Air lens) and Day 6 (fire, wind, trajectory marks) on 2027-01-02; work below is
what was done for Day 7.

## Morning check (60 s)
- Latest scheduled hourly ingest: 2 Jan 2027 14:37 UTC (20:07 IST), `runs.status = 'success'`
  (run 53311719171); previous 06:39 UTC (run 53261362938), 1 Jan 23:49 UTC (run 53218655608) and
  1 Jan 17:33 UTC (run 53173936742) — 4 consecutive scheduled successes · G1 streak satisfied
- `carbon.json` (220 countries, OWID, year 2025) is in the public snapshot; engine untouched at
  36 tests pass, ruff clean

## Goal for today
Ship Day 7: the **Carbon lens** — country fills (total CO₂ ↔ per capita), emission fountains,
sector fan, a Carbon CountryCard with year and source, and country search → D7.

## Did
- `apps/web/src/data/carbon.ts` (new): one module for the carbon lens — types, the five-step
  copper → vermilion ramp, the 95th-percentile cap, measure helpers (total / per capita),
  fuel-mix and sector key lists, number formatting (`Gt`/`Mt`, `t` per person), `loadCarbon()`.
- `apps/web/src/components/CountryCard.tsx` (new): paper card with country name, **year chip beside
  the total**, per-capita, share of world, cumulative since 1750, change since 1990; **Fuel mix
  (CO₂ only)** bars and a separate **Sector split (total GHG, CO₂e)** block; OWID attribution,
  licence and the "territorial, annual — not the CO₂ in the air today" note.
- `apps/web/src/components/LeftPanel.tsx`: **Air · Fire · Carbon** lens nav (Fire disabled,
  marked planned); carbon rail with world total (39.00 Gt CO₂/yr, 2025), Total ↔ per capita
  toggle, ramp legend stating the 95th-percentile cap, and a Top emitters list with share of world.
- `apps/web/src/globe/GlobeScene.tsx`: world polygons are filled by the carbon measure (ramp capped
  at the 95th percentile; selected country outlined in vermilion); emission fountains (original
  `Points` shader, top 36 countries, rate/height scale with √(value / cap)); sector fan of paper
  wedges with ink outlines at the selected country; `CarbonPicker` selects a country by
  point-in-polygon on click; credit line adds OWID CC BY 4.0 and "Click a country to open its
  card". Air marks, labels and the city picker are hidden while the carbon lens is active.
- `apps/web/src/components/SearchPalette.tsx`: world-country mode (name or ISO3, value with unit
  and year, "viewing" marker) when the carbon lens is active.
- `apps/web/src/App.tsx`: `lens`, `carbon`, `carbonCountry`, `carbonMeasure` state; lazy
  `loadCarbon()` on mount; dynamic debug surface (`lens`, `carbonLoaded`, `carbonCountry`,
  `carbonMeasure`, `carbonYear`, `carbonCountries`, `carbonCap`, `carbonWorldCo2`,
  `globeLens`, `globeWorldFills`, `globeCarbonCap`).
- `scripts/qa.mjs`: carbon block — Carbon lens, per-capita toggle, India and USA cards compared
  with `carbon.json`, country search for "japan", back to Air lens.
- Docs: `docs/DESIGN.md`, ADR 0007, ADR 0008, `ARCHITECTURE.md` status board and §9.9 heading,
  `README.md` updated (Carbon lens built; Fire lens still planned).

## Evidence
- `npm run build` clean: `GlobeScene-Dnu_XzEF.js` 2,213.74 kB / **629.82 kB gzip** (budget
  ≤700 kB); `index-B9mW7jPC.js` 2,577.10 kB / 729.86 kB gzip; CSS 124.81 kB / 21.60 kB gzip.
- Headless Chromium desktop 1440×900, zero console errors (only three.js's `THREE.Clock` warning):
  - Carbon lens debug: `lens: 'carbon'`, `carbonLoaded: true`, `carbonCountries: 220`,
    `carbonYear: 2025`, `carbonCap: 496.686` Mt (total), `carbonWorldCo2: 38995.105` Mt,
    `carbonCountry: 'IND'`, `carbonMeasure: 'total'`; per-capita cap 14.5 t;
  - Country card spot-check against `carbon.json`: India 3.20 Gt CO₂ (2025), 2.2 t per person,
    8.2% of world, 69.2 Gt cumulative, +448% since 1990; United States 5.04 Gt, 14.5 t, 12.9% —
    value, year and source present in the card for both;
  - Country search: "japan" → `carbonCountry: 'JPN'`, card shows Japan; Air lens returns cleanly;
  - Day 5/6 regression still passes: NO₂ 42.8, CO₂ 521, AOD 0.95 match `demo.json`; pick
    kolkata → raipur; hover tooltip; fires 4,015 / wind 72 / Origins auto-fit / Forecast zero-fire.
- Screenshots (`C:\Users\KRRISH\AppData\Local\Temp\vayu-shots`): `desktop-carbon.png` (world
  fills + fountains + carbon rail), `desktop-carbon-india.png` (India selected, sector fan,
  CountryCard), `desktop-carbon-usa.png`, `desktop-carbon-japan.png`,
  `desktop-carbon-percapita.png`; refreshed `mobile-globe.png`, `desktop-globe-reduced.png`,
  `desktop-globe-fallback.png`.

## Blockers, decisions, surprises
- No blocker. **Fire lens** is the one lens not built: its nav row is disabled and marked
  "planned" rather than faking a lens — it belongs to Day 8.

## Next
- Day 8: integration, QA, first public deploy — mobile globe + bottom sheet for lenses, world-city
  keyboard search, performance tiers, extended QA, Vercel demo (G2).
