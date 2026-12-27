# VAYU — Operations runbook

Everything here assumes the repository root as the working directory unless a step says otherwise.
The sections are ordered as you would use them: first deploy, then routine checks, then incidents.

---

## 1. One-time deployment

### 1.1 Engine (local verification)

```powershell
cd engine
uv sync --extra dev --python 3.10
uv run pytest -q                # expect 31 passed
uv run ruff check .             # expect: All checks passed!
uv run vayu ingest-hourly --dry-run   # fetches live feeds, writes nothing
```

### 1.2 Supabase

1. Create a free project; note the project URL, the **anon** key and the **service_role** key.
2. Apply the schema — either `supabase db push` after `supabase link`, or paste
   `supabase/migrations/0001_init.sql` into the SQL editor once.
3. Verify RLS from the SQL editor or a REST client:

   ```bash
   # anon read must work
   curl "$SUPABASE_URL/rest/v1/cities?select=id&limit=1" -H "apikey: $ANON" -H "Authorization: Bearer $ANON"
   # anon write must fail (401/403 from RLS)
   curl -X POST "$SUPABASE_URL/rest/v1/runs" -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
        -H "Content-Type: application/json" -d '{"job":"x","started_at":"2026-01-01T00:00:00Z","status":"failed"}'
   # freshness view via anon
   curl "$SUPABASE_URL/rest/v1/atlas_freshness?select=*" -H "apikey: $ANON" -H "Authorization: Bearer $ANON"
   ```

4. Seed the tables with one local run (uses the service-role key; never commit it):

   ```powershell
   $env:SUPABASE_URL = "https://<project>.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY = "<service_role key>"
   $env:OPENAQ_API_KEY = "<optional>"
   $env:FIRMS_MAP_KEY = "<optional>"
   uv run vayu ingest-hourly
   uv run vayu retention
   ```

### 1.3 GitHub Actions

Add repository secrets (Settings → Secrets and variables → Actions):

| Secret | Required | Used by |
| --- | --- | --- |
| `SUPABASE_URL` | yes | `hourly.yml` ingest + freshness step |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | `hourly.yml` ingest + retention |
| `SUPABASE_ANON_KEY` | yes | `hourly.yml` freshness step |
| `OPENAQ_API_KEY` | no (stations enabled when present) | engine |
| `FIRMS_MAP_KEY` | no (public 24h CSV used when absent) | engine |

Then open **Actions → Hourly ingest → Run workflow** with `dry_run` checked, inspect the job summary,
and run it again unchecked. Confirm a fresh `runs` row and that `atlas_freshness.latest_observation_at`
is within the last 2 hours. The schedule (`17 * * * *`) takes over from there.

### 1.4 Vercel

- Import the repository with root directory = repository root (`vercel.json` sets install, build and
  output paths: `npm ci`, `npm run build`, `apps/web/dist`).
- Environment variables (Production + Preview):
  - `VITE_SUPABASE_URL` = project URL
  - `VITE_SUPABASE_ANON_KEY` = anon key
  - Leave both **unset** to serve the committed demo snapshot only.
- Deploy, then open the URL on desktop and a phone. The badge should read **Live** when env vars are
  set and the project is reachable; if it reads **Demo** or shows the fallback warning, see §3.5.

### 1.5 Model training and promotion (when ready)

```powershell
cd engine
uv run vayu backfill --workers 4          # ~320 Open-Meteo archive calls, resumable
uv run vayu build-panel                   # writes data/archive/training_panel.parquet
uv run vayu train --version vayu-2027-01  # prints MAE, baselines, coverage per horizon
uv run vayu predict --out ..\data\cache\predict-preview.json   # dry inference, no DB write
```

Before committing `models/manifest.json` and boosters, check the gates in `ARCHITECTURE.md` §7:
`vs_persistence_mae_pct < 0` at 24/48/72 h, coverage reported, version tagged. After committing,
run the hourly workflow manually; new `forecasts` rows will carry the version, and the field card
switches from "illustrative" to the model label.

### 1.6 Local assistant

```powershell
ollama pull qwen2.5:7b-instruct
$env:SUPABASE_URL = "https://<project>.supabase.co"
$env:SUPABASE_ANON_KEY = "<anon key>"
python assistant/vayu_assistant.py --selftest
python assistant/vayu_assistant.py --question "How is India breathing right now?"
python assistant/eval/run_eval.py
```

### 1.7 Planned phase — globe and carbon data (not available yet)

These steps become runnable only after Days 3–8 of the [`15-day plan`](internship/15-DAY-PLAN.md)
land. They are written now so the Day-3 work has an acceptance checklist. The flags described below
are planned extensions of existing CLI commands; they do not exist in the current engine.

1. **Regenerate the expanded snapshot and carbon assets.**
   - `uv run vayu snapshot` (extended): fetches the extra CAMS variables (`carbon_dioxide`, `methane`,
     `aerosol_optical_depth`, `dust`) and the world-city batch, reads the cached OWID CSVs, and
     writes `demo.json` at `schemaVersion: 2` plus `apps/web/public/data/carbon.json`.
   - `uv run vayu build-geo` (extended): writes `apps/web/public/geo/world-countries.geojson` from
     the cached Natural Earth 110m file.
   - Check: `carbon.json` `meta` carries the OWID attribution and CC BY 4.0 licence; `national`
     still reports 40 Indian cities; `worldCities > 0`; the latest carbon year and per-country year
     appear in the build log.
2. **Migration extension is part of the first apply.** `observations.co2_ppm, ch4, aod, dust` and
   `cities.country, region` are added to `0001_init.sql` before the project is first seeded (Day 1),
   so no live `ALTER` is needed. If a project was already seeded without them, add the columns with
   a small additive `ALTER TABLE … ADD COLUMN IF NOT EXISTS` before the next ingest.
3. **Globe smoke test** (preview server running):
   - `node scripts/qa.mjs http://localhost:4173 "$env:TEMP\vayu-shots"` (extended) saves
     `desktop-globe-*.png` and `mobile-globe-*.png` and asserts `window.__VAYU_DEBUG__.view`,
     `globeReady`, `lens`, `pollutant`, `carbonLoaded`.
   - Manual check: Globe view loads, Globe ↔ Map switch works both ways; each pollutant re-encodes
     the rail, legend and card; Forecast hides embers and the trajectory; selecting a country opens
     the carbon card with its year; blocking the globe chunk falls back to the Map view.
4. **Notices.** `THIRD_PARTY_NOTICES.md` "Where used" lists every adapted/vendored file, each file
   carries its header, and the vendored cobe folder contains its `LICENSE`.

---

## 2. Routine checks

| When | Check | Healthy looks like |
| --- | --- | --- |
| After each hourly run | Workflow conclusion + step summary | Green; `rows_written` > 0; freshness step prints observation age ≤ 4 h |
| Daily (or before any demo) | `select * from atlas_freshness;` | `latest_observation_at` ≤ 2 h old; `successful_ingest_runs` increasing |
| Weekly | `select job, started_at, status, rows_written, error from runs order by started_at desc limit 20;` | Only isolated failures with readable upstream errors |
| Week 2 (Day 14) | Database size in Supabase dashboard | Well under 500 MB; watch `station_readings` row count |
| Before a demo | Trigger `hourly.yml` manually; open the site in incognito on phone + laptop | Badge shows Live (or Demo deliberately); no console errors |
| After a snapshot regeneration (planned, from Day 3) | `carbon.json` `meta.retrievedAt` / latest year and `demo.json` `meta.provenance`; QA globe screenshots | Carbon year and OWID credit present; globe screenshots clean; `worldCities > 0` |

Web QA (preview server required):

```powershell
npm run build
npm run preview -w @vayu/web          # background, port 4173
node scripts/qa.mjs http://localhost:4173 "$env:TEMP\vayu-shots"
```

The script drives desktop (1440×900) and mobile (390×844) sessions with headless Chromium +
SwiftShader, saves screenshots and prints `__VAYU_DEBUG__` snapshots plus any console errors or
warnings. `QA_ONLY=desktop` or `QA_ONLY=mobile` restricts the run.

---

## 3. Incident playbooks

### 3.1 Badge says Live but the timestamp is old

1. Open **Actions → Hourly ingest** and look at the latest runs.
2. Read the error in the failed step or in `runs.error`.
3. Typical causes:
   - **Open-Meteo / FIRMS 5xx or 429** — wait for the next slot; the 48 h lookback heals the gap. If it persists, run the workflow manually with `dry_run` off and watch the step log for the failing source.
   - **Supabase paused** (free project after 7 idle days) — the first write fails with a connection error. Open the Supabase dashboard and restore the project, then run the workflow manually.
   - **Expired/rotated key** — update the GitHub secret, re-run.
4. If the next scheduled run succeeds, nothing else is required; the lookback rewrites the missed hours.

### 3.2 Freshness assertion fails (observations older than 4 h)

The ingest wrote what it could, but the newest observation is stale — usually an upstream outage or a
clock/timezone issue, not a code bug. Check `select max(ts) from observations;` and compare with the
`runs` row. If the upstream is down, wait; the UI keeps showing the last good hour with its timestamp.
If the timestamp is moving but the view is stale, re-check the view definition and the ingest log.

### 3.3 Database size approaching the 500 MB limit

1. Run `select relname, pg_size_pretty(pg_total_relation_size(relid)) from pg_catalog.pg_statio_user_tables order by pg_total_relation_size(relid) desc;` in the Supabase SQL editor.
2. If `station_readings` dominates, lower its window in `engine/src/vayu/retention.py`
   (`RETENTION_POLICY["station_readings"] = ("measured_at", 30)`), commit, and run `vayu retention`
   (or wait for the next hourly run).
3. If `fires` dominates, lower its window to 14 days. Do not shorten `observations` below 30 days
   without also capping the browser's past window.

### 3.4 The web app shows the demo snapshot instead of live data

- Check `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set for the deployed environment in
  Vercel. Vite inlines them at build time, so changing them requires a redeploy.
- Check the browser console for `[VAYU] Live Supabase load failed` and the HTTP status:
  401/403 → key or RLS problem; 404 → wrong URL; timeout → project paused or network blocked.
- The fallback is intentional: the visitor still sees the 27 Dec 2026 snapshot, labelled
  `Demo fallback` with a warning banner. Never patch the fallback to hide the warning.

### 3.5 A model version produces bad forecasts

Rollback is an artefact swap: restore the previous `models/manifest.json` + boosters in git (or
delete them to stop forecasting), re-run the hourly workflow. New rows are written under the new
`issued_at` with the restored `model_version`; the UI automatically keeps the latest `issued_at` per
city. Old forecasts age out after 14 days by retention; if needed,
`delete from forecasts where model_version = '<bad>';` with the service role.

### 3.6 GitHub disabled the hourly schedule

After 60 days without repository activity GitHub disables scheduled workflows and notifies the
owner. Push any commit or re-enable the workflow from the Actions tab, then check `runs`. Calendar
reminder: if the repository goes quiet, Supabase will pause seven days after the last scheduled
run — restore the project before any demo.

### 3.7 Static site works but Supabase reads are slow

1. Check the Network panel: the heaviest call is usually `fires` (3–4k rows) and `observations`
   (40 cities × 121 hours).
2. Confirm the indexes from `0001_init.sql` exist (`\di` in the SQL editor).
3. If egress or latency is still a concern, restrict the browser window (past 24 h + future 72 h on
   first load) or serve a pre-built snapshot via the same `demo.json` contract from the CDN.

### 3.8 Assistant gives a wrong or unsafe answer

1. Re-run the question with `--json` to inspect the tool trace.
2. If the wrong tool or arguments were chosen, add or tighten wording in the tool descriptions in
   `assistant/vayu_assistant.py` and record the question in `assistant/eval/questions.jsonl`.
3. If the tool returned wrong data, fix the SQL function, not the prompt.
4. If it ran an unexpected tool, that is a security defect: the allow-list should have blocked it.
   Stop using the assistant until the trace is understood.

---

## 4. Rollback and recovery

| Component | Rollback |
| --- | --- |
| Web | Redeploy the previous Vercel deployment (instant, static) |
| Database schema | Additive migration only; to undo locally use `drop table ... cascade` in a scratch project. Never run destructive SQL on the live project without a backup |
| Engine | Revert the commit and re-run `hourly.yml`; writes are idempotent upserts so re-running the previous version is safe |
| Model | Restore the previous `models/` files, or delete `manifest.json` to disable forecasting |
| Demo snapshot | `uv run vayu snapshot` regenerates `apps/web/public/data/demo.json`; commit when the UI copies need a refresh |
| Carbon dataset (planned, from Day 3) | Revert `apps/web/public/data/carbon.json` to its previous committed version; it is a plain static file, so a bad build needs no schema change |
| Globe (planned, from Day 4) | The globe is a lazy chunk behind an error boundary that falls back to the Map view; to disable it deliberately, force the default view to Map and redeploy — the map never imports the globe chunk |

Backups: Supabase free tier includes daily backups with a short window; the Parquet archive in
`data/archive/` is the durable copy of training history and should be backed up outside the repo if
the laptop is the only copy.

---

## 5. Release checklist

- [ ] `npm run build` passes; `node scripts/qa.mjs` reports `(clean)` and screenshots were reviewed.
- [ ] `cd engine && uv run ruff check . && uv run ruff format --check . && uv run pytest -q` passes.
- [ ] `python assistant/vayu_assistant.py --selftest` and `python assistant/eval/run_eval.py --selftest` pass.
- [ ] `git status` has no secrets, no `data/archive`, no `.venv`, no `dist`.
- [ ] Migrations apply cleanly on a fresh Supabase project (release candidates).
- [ ] `hourly.yml` dry run passes; live run writes a `runs` row.
- [ ] Vercel env vars set (or intentionally omitted for a demo-only deploy).
- [ ] (From Day 4) Globe and lens checks: QA `(clean)` with `desktop-globe-*` / `mobile-globe-*`;
      `THIRD_PARTY_NOTICES.md` up to date with every reused file; carbon year and OWID credit visible
      in the Carbon lens.
- [ ] Tag the release (`v0.x.y`); record the model version, if any, in the release notes.
