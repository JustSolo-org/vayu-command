# VAYU — daily work report template (internship)

One report per working day, copied from this file into `docs/internship/daily/YYYY-MM-DD.md` (or the
internship portal). Keep it under one page. Numbers and links first, adjectives last.

---

## Template

```markdown
# Daily report — Day N · YYYY-MM-DD

**Baseline note:** pre-existing at Day 1 = engine, MapLibre atlas, demo snapshot, schema/workflows
(written), assistant code. Work below is what was done today.

## Morning check (60 s)
- Latest observation age: ___ h (at __:__ IST) · Streak: ___ consecutive successful runs
- DB size: ___ MB · Failed runs yesterday: ___

## Goal for today
One sentence. The gate or deliverable it should move: G_ / D_.

## Did
- (3–6 bullets, each a concrete change: what, where, commit hash or file path)

## Evidence
- Command / test output: `...` → ___ passed / ___ rows / ___ ms
- Link or screenshot: (commit, run URL, QA screenshot name)
- Number: before ___ → after ___

## Blockers, decisions, surprises
- What slowed it down, what was decided instead, what will be done differently.

## Next
- Tomorrow's single objective (and anything left over from today).
```

---

## Rules for filling it in

1. **One goal, one gate.** The goal line names the gate (G1–G6) or the day's deliverable from
   [`15-DAY-PLAN.md`](15-DAY-PLAN.md). If the day went somewhere else, say so in "Blockers".
2. **Evidence means an artefact, not an adjective.** A commit hash, a workflow run timestamp, a row
   count, a pytest total, a QA screenshot filename, a build size, a URL. "Worked on the globe" is
   not evidence; "globe chunk loads, screenshot `desktop-globe.png`, console clean, chunk 612 kB
   gzip" is.
3. **Report the baseline honestly.** The first line says what existed before Day 1. Never claim
   pre-built code as work of the day; claim what was changed, run, fixed, measured or written.
4. **Failures are content.** A gate that slips, a test that failed, a rate limit hit — write it,
   with the next action. The plan has a buffer day (D14) for exactly this.
5. **Before/after numbers for data work.** Row counts, validation issues, country counts, file
   sizes, test totals, timings.
6. **Privacy.** No secrets, keys, tokens or personal data in the report. Quote env variable names
   only (`SUPABASE_URL`), never values.
7. **End of day, not end of week.** Two minutes at the end of the day, while the evidence is open.

---

## Example — Day 2 (illustrative format only, numbers are placeholders)

```markdown
# Daily report — Day 2 · YYYY-MM-DD

**Baseline note:** pre-existing at Day 1 = engine, MapLibre atlas, demo snapshot, schema/workflows
(written), assistant code. Work below is what was done today.

## Morning check (60 s)
- Latest observation age: 0.6 h (at 09:10 IST) · Streak: 2 consecutive successful runs
- DB size: 14 MB · Failed runs yesterday: 0

## Goal for today
Close G1 (two consecutive scheduled ingests) and start the 12-month backfill. → G1, D2.

## Did
- Verified scheduled runs at 00:17 and 01:17 UTC wrote `runs.status = 'success'` (run ids ...).
- Re-ran the RLS curls: anon SELECT 200, anon INSERT 403.
- Started `vayu backfill --workers 4`; 11 of 40 city shards written by end of day (resumable).
- Fixed a schema typo found during G1: `cities.region` added in the migration and re-applied.

## Evidence
- `select job, started_at, status, rows_written from runs order by started_at desc limit 2;`
  → 2 rows, `rows_written` 1,284 and 1,296.
- `atlas_freshness.latest_observation_at` = __:__ UTC (≤ 2 h old).
- Backfill: `data/archive/city_*.parquet` → 11 files, 212 MB.
- Commit: `<hash>` — "schema: add gas columns and cities.region".

## Blockers, decisions, surprises
- Open-Meteo archive was slow at 14:00 IST; backfill kept running in the background overnight.
- Decision: world cities to be added to the same `cities` array with `scope: 'world'` in snapshot v2
  (to be confirmed in Day 3 data work).

## Next
- Day 3: data expansion — extended CAMS variables, world cities, OWID carbon, global FIRMS,
  snapshot v2, tests.
```

---

## End-of-window roll-up (for the final report)

At Day 15, one table is assembled from the 15 logs:

| Day | Goal | Gate / deliverable | Evidence (one line) | Status |
| --- | --- | --- | --- | --- |
| 1 | … | … | … | Done / Slipped → D14 |
| … | | | | |

This table plus the gate table in `15-DAY-PLAN.md` is the internship's result summary.
