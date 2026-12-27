# ADR 0003 — Quantile forecast bands with honest labels before a model exists

- **Status:** Accepted
- **Date:** 2026-12-27
- **Deciders:** VAYU architecture

## Context

The roadmap commits to LightGBM forecasts at 24, 48 and 72 hours with low/high quantile bounds, and
to publishing a demo before the model is trained. A single point forecast hides uncertainty; an
invented band hides dishonesty. The demo needs to show the forecast *mechanic* on day one without
implying a validated model is already serving.

## Decision

1. Forecasts are three quantile LightGBM regressors per horizon — q10, q50, q90 — evaluated on
   strictly time-ordered train/validation/test splits (last 14 days validation, last 14 days test),
   with persistence (`pm25_lag_1`) and same-hour-yesterday (`pm25_lag_24`) baselines measured on
   the same test rows.
2. Quantile crossing is corrected at prediction time (sort/rearrange, clip at zero) and every
   forecast row carries `model_version`, `issued_at`, `target_ts`, `low`, `pm25`, `high`.
3. Promotion gates: beats persistence on held-out MAE at all three horizons (or the shortfall is
   documented in the manifest and report) and reports empirical coverage of the nominal 80% band.
4. The public demo snapshot uses Open-Meteo/CAMS as the centre line plus an **illustrative**
   envelope `pm × (0.08 + 0.0035·lead) + 4 + 0.12·lead` and states this in the data provenance, the
   field card and the About modal.
5. Live inference writes nothing when `models/manifest.json` is absent. Future hours stay blank;
   the UI never borrows CAMS values to fill them in live mode.

## Consequences

- **Positive:** one schema for illustrative and real bands; the UI code does not change when the
  model is promoted; a viewer can always tell which kind of band they are looking at.
- **Negative:** a live deployment without a trained model shows an empty future — intentionally.
- **Follow-up:** add coverage recalibration (e.g. conformalised quantile regression on the
  validation window) if empirical coverage falls outside 65–92% at any horizon.
