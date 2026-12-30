# Daily report — Day 1 · 2026-12-30

**Baseline note:** pre-existing before Day 1 = engine (31 tests), MapLibre atlas, 27 Dec demo
snapshot, schema/workflows (written, never run), assistant code and docs. Work below is what was
done on the day.

## Morning check (60 s)
- Day 1 start: repository had no git history, no Supabase project, no secret configured.
- GitHub CLI authenticated as `JustSolo-org`; no Supabase CLI/psql/Docker locally.

## Goal for today
Stand up the live spine and start the 7-day streak clock: GitHub baseline + public repo, schema
with extended columns, Supabase migration + RLS checks, first green hourly run. → D1, G1/G6.

## Did
- Initialised git on `main`; kept the original roadmap `.docx`/`.zip` untracked via
  `.git/info/exclude`. Baseline commit `0fe12ff` (102 files); schema commit `fbb2e0f`.
- Created public repo `https://github.com/JustSolo-org/vayu-command` and pushed.
- Extended `supabase/migrations/0001_init.sql`: `observations` gains nullable `co2_ppm`, `ch4`,
  `aod`, `dust` with checks; `cities` gains `country` (ISO alpha-2, default `IN`) and `region`.
  SQL validated with pglast 7.25 (66 statements parse).
- Added one-time `.github/workflows/bootstrap-db.yml` (`workflow_dispatch`): presence check by
  secret *name*, `psql` migration apply, then a Python/PostgREST check of anon reads, denied anon
  writes, five assistant RPCs, service-role write and freshness view. Secrets stay in repository
  secrets; the agent cannot read values.
- Added `_supabase_url()` normalisation in `engine/src/vayu/config.py` (`02285b6`) after the
  `SUPABASE_URL` secret carried a pasted `/rest/v1` suffix; mirrored in both workflows.
- Fixed the `assistant_top_cities` check to parse the jsonb object shape (`b56bed5`) and the
  hourly freshness URL handling (`36e823d`).

## Evidence
- `bootstrap-db.yml` **run 52805426887 — success (48 s), 20/20 checks passed**: modification
  applied; anon SELECT 200 on observations (gas columns), cities (`country`,`region`), forecasts,
  fires, runs, stations, station_readings; anon INSERT/PATCH/DELETE 401; five assistant RPCs 200;
  service_role INSERT `runs` 201 and DELETE 204. Freshness at bootstrap: empty project
  (`cities: 0`, `successful_ingest_runs: 0`, `latest_observation_at: null`).
- `hourly.yml` dry run **run 52805630413 — success (27 s)**, no writes.
- First live manual run **run 52806042757 — success (44 s, dispatched 17:47:51Z)**: rows written
  **7,105**, cities **40**, fires seen **5,105**, stations 0, forecasts skipped (no model manifest).
  Freshness check: `latest_observation_at 2026-12-30T17:00:00+00:00`, `latest_fire_at
  2026-12-30T09:09:00+00:00`, `cities 40`, `successful_ingest_runs 2`, observation age **0.8 h**.
- Earlier failures kept as history: 52804895928 (0/20, URL suffix), 52805162459 (19/20, RPC
  shape), 52805790012 (live run failed only at freshness-check 404 after the ingest had written).
- CI on the fix push: success.

## Blockers, decisions, surprises
- `SUPABASE_URL` secret included `/rest/v1` from the dashboard copy; normalised in code instead of
  waiting for another secret edit. Secret values were never printed or read by the agent.
- The Supabase dashboard only offered new `sb_...` keys; the engine and RPC checks work with them.
- `SUPABASE_DB_URL` is only needed by bootstrap and can now be deleted.
- Two calendar days were missed; Day 2 and Day 3 are executed the same UTC day as catch-up
  (reported separately). The 7-day streak clock (G6) starts from this first green run; first
  scheduled tick after the fix is 18:17Z on 2026-12-30.

## Next
- Day 2: confirm two scheduled `:17` runs (G1) and start the 12-month archive backfill.
