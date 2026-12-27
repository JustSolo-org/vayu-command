# VAYU engine

The Python data plane for the VAYU command center. See the repository-level
[`ARCHITECTURE.md`](../../ARCHITECTURE.md) for the full design and operating model.

## Jobs

```bash
uv sync --extra dev
uv run vayu ingest-hourly --dry-run      # fetch, validate, print row counts
uv run vayu snapshot                      # build the offline web snapshot
uv run vayu build-geo                     # rebuild simplified India boundary files
uv run vayu backfill --months 12          # 12 months of history -> DuckDB + Parquet
uv run vayu train                         # train LightGBM quantile models
uv run vayu predict --dry-run             # latest forecasts from committed models
uv run vayu retention                     # apply retention windows (writes only)
uv run pytest                             # test suite
```

Live writes require `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. The service-role key is
only ever read from the environment and is never shipped to the browser.
