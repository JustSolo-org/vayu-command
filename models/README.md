# Trained model artefacts (never committed here until a run passes its gates)

`vayu train` writes LightGBM boosters and `manifest.json` into this directory by default
(`VAYU_MODEL_DIR` overrides it). `vayu ingest-hourly` looks for `manifest.json`:

- **Present** → the hourly job calls the models for +24, +48 and +72 h and upserts a new
  `issued_at` batch into `forecasts`. The UI then labels the band as the VAYU-LightGBM
  quantile forecast (q10–q90) and reports the model version from the manifest.
- **Absent** → forecasts are skipped cleanly (no invented numbers). The demo snapshot
  labels its own envelope as illustrative, not the model.

What a trainable model must contain (see `engine/src/vayu/train.py`):

| File | Purpose |
| --- | --- |
| `manifest.json` | version, feature list, city codes, quantiles, horizons, per-horizon metrics, file map |
| `q{quantile}_h{horizon}.txt` | LightGBM booster text files referenced by the manifest |

Publishing rules:

1. Train from a panel built by `vayu backfill` → `vayu build-panel`; never from live snapshot JSON.
2. Promote only when the manifest's held-out `vs_persistence_mae_pct` is negative at all three
   horizons (or the limitation is written into the report and the About modal copy).
3. Record the model version (`git tag` + manifest `version`) in the release notes so any
   forecast row can be traced back to the exact artefacts.
