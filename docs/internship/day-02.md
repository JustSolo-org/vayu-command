# Daily report — Day 2 · 2026-12-30 (catch-up, same UTC day as Day 1)

**Baseline note:** pre-existing before Day 1 = engine (31 tests), MapLibre atlas, 27 Dec demo
snapshot, schema/workflows (written, never run), assistant code and docs. Work below is what was
done on the day.

## Morning check (60 s)
- Latest observation age: 0.8 h (17:00Z observation, 17:47Z run) · Streak: 1 manual green run;
  scheduled ticks not yet observed.
- Archive: `data/archive/` empty; DB 40 cities / 7,105 rows after the first manual run.

## Goal for today
Start the resumable 12-month archive backfill and prepare G1 evidence. → D2, G1.

## Did
- Launched `uv run vayu backfill --workers 4` from `engine/`. First attempt failed all 40 cities
  with `No validation range registered for 'rh'`: the archive frame used `rh` while validation
  registers `humidity`.
- Fixed `engine/src/vayu/backfill.py`: keep the model-facing column name `rh` (required by
  `features.py` and the panel builder) and validate it as `humidity`; commit `84b1395`.
- Deleted 8 partial shards from a killed trial run and restarted the full backfill; it is
  resumable (existing shards skipped unless `--force`).
- Checked a shard: `data/archive/city_delhi.parquet` shape `(8760, 14)`, columns `city_id, ts,
  pm25, pm10, no2, so2, o3, co, temp, rh, wind_speed, wind_dir, rain, pressure`, timestamps
  2025-12-26 00:00Z … 2026-12-25 23:00Z.

## Evidence
- Backfill summary (completed 2026-12-30 23:02 UTC): **40 cities, 0 skipped, 0 failed, 350,400
  hourly rows, range 2025-12-26 … 2026-12-25**; 40 `city_*.parquet` files (~220 KB each).
- Engine after fix: `uv run pytest -q` → **36 passed** (after Day 3 test additions), ruff check
  and format clean.
- G1 status: manual hourly run 52806042757 passed; scheduled runs at `:17` UTC — first post-fix
  tick due 2026-12-30T18:17Z, second 19:17Z. Anon write denial already proven by bootstrap run
  52805426887 (INSERT/PATCH/DELETE 401).

## Blockers, decisions, surprises
- Column-name mismatch between `validate.py` (`humidity`) and the archive/model contract (`rh`)
  cost one failed run and 8 partial shards; fixed with a validation alias rather than renaming the
  model columns.
- G1 needs two *scheduled* ticks; the streak clock remains tied to the scheduled cadence.

## Next
- Day 3: extended CAMS variables, world cities, OWID carbon, global FIRMS, snapshot v2 and
  `world-countries.geojson`.
- Confirm the 18:17Z and 19:17Z scheduled runs in the morning check.
