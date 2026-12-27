# ADR 0002 — Keep measured station readings separate from modelled observations

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** VAYU architecture

## Context

The original roadmap lists a `stations` table but stores city pollution in a single `observations`
table. In practice VAYU's hourly series come from Open-Meteo's CAMS modelled surface fields, while
ground truth (when available) comes from OpenAQ monitors. These differ in spatial support (grid cell
vs point), sampling, latency, completeness and trust. Merging them into one column would make a
modelled estimate indistinguishable from a monitor reading — the exact confusion public-health data
cannot afford — and would poison training data with silently mixed sources.

## Decision

1. `observations` holds only modelled hourly fields for the 40 city proxy points, written every hour
   with a 48 h lookback.
2. `station_readings` holds measured values, keyed by `(station_id, measured_at, parameter)`, with
   its own `stations` rows and retention. It is written only when `OPENAQ_API_KEY` is present.
3. Provenance is explicit at every layer: `forecasts.model_version`, `runs` for job history, a
   `provenance` block and `limitations` list in the payload, `DataOrigin` (`demo | supabase |
   demo-fallback`) in the loader, and visible copy in the field card, About modal and map credit.
4. The map and forecast model consume `observations` only. Station readings are additive and never
   block or alter the city series in this release.
5. The UI shows the *modelled estimate* wording wherever a value could be mistaken for a monitor
   reading; the numeric AQI is labelled as the PM2.5-only CPCB sub-index.

## Consequences

- **Positive:** no silent conflation; station data can be added to the UI later without a migration;
  provenance survives offline copies of the demo snapshot.
- **Negative:** two tables to reason about; station coverage is unused by the model until a
  validation/calibration step exists (deliberate — stations are sparse and selection-biased).
- **Follow-up:** when station history is long enough, calibrate CAMS to monitors per city and write
  the calibration as a new named model version rather than editing observations in place.
