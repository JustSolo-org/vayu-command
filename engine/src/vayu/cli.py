"""Command-line entry point for the VAYU data engine."""

from __future__ import annotations

import argparse
import json
import logging
import sys
from collections.abc import Sequence
from datetime import date, datetime
from pathlib import Path

from vayu.backfill import backfill_archive, build_training_panel, default_backfill_range
from vayu.carbon import build_carbon, write_carbon
from vayu.cities import CITIES
from vayu.config import PROJECT_ROOT, Settings
from vayu.geo import build_geo
from vayu.ingest import ingest_hourly
from vayu.predict import forecast_rows_from_environments
from vayu.retention import run_retention
from vayu.snapshot import build_snapshot, write_snapshot
from vayu.train import TrainConfig, train_all
from vayu.validate import iso_z, utc_now_hour

log = logging.getLogger("vayu")


def _cmd_ingest(args: argparse.Namespace) -> int:
    settings = Settings.from_env(dry_run=True if args.dry_run else None)
    summary = ingest_hourly(settings)
    print(
        json.dumps(
            {
                "started_at": summary.started_at,
                "rows": summary.rows,
                "rows_written": summary.rows_written,
                "fires_seen": summary.fires_seen,
                "stations_seen": summary.stations_seen,
                "validation_issues": summary.issues,
                "dry_run": settings.dry_run,
            },
            indent=2,
        )
    )
    return 0


def _cmd_snapshot(args: argparse.Namespace) -> int:
    settings = Settings.from_env()
    default_out = PROJECT_ROOT / "apps" / "web" / "public" / "data" / "demo.json"
    out = Path(args.out) if args.out else default_out
    carbon_out = Path(args.carbon_out) if args.carbon_out else out.parent / "carbon.json"
    now = utc_now_hour()
    log.info("Fetching live public feeds for the 96-city atlas at %s ...", iso_z(now))
    carbon = build_carbon(settings.data_dir / "cache" / "carbon")
    payload = build_snapshot(now=now, cache_dir=settings.data_dir / "cache", carbon=carbon)
    path = write_snapshot(payload, out)
    carbon_path = write_carbon(carbon, carbon_out)
    meta = payload["meta"]
    india_cities = sum(1 for c in payload["cities"] if c.get("scope") == "india")
    world_cities = len(payload["cities"]) - india_cities
    latest_country_year = max((c["year"] for c in carbon["countries"]), default=None)
    print(
        json.dumps(
            {
                "out": str(path),
                "bytes": path.stat().st_size,
                "carbonOut": str(carbon_path),
                "carbonBytes": carbon_path.stat().st_size,
                "now": meta["now"],
                "schemaVersion": payload["schemaVersion"],
                "cities": len(payload["cities"]),
                "indiaCities": india_cities,
                "worldCities": world_cities,
                "fires": len(payload["fires"]),
                "windSeeds": len(payload["windSeeds"]),
                "nationalMedianPm25": payload["national"]["medianPm25"],
                "carbonCountries": len(carbon["countries"]),
                "carbonYear": carbon["world"]["year"],
                "carbonLatestYear": latest_country_year,
                "carbonSectorYear": carbon["meta"]["sectorYear"],
            },
            indent=2,
        )
    )
    return 0


def _cmd_build_geo(args: argparse.Namespace) -> int:
    settings = Settings.from_env()
    out = Path(args.out) if args.out else PROJECT_ROOT / "apps" / "web" / "public" / "geo"
    cache = Path(args.cache_dir) if args.cache_dir else settings.data_dir / "cache"
    summary = build_geo(cache, out)
    print(json.dumps(summary, indent=2))
    return 0


def _parse_date(value: str | None, fallback: date) -> date:
    return date.fromisoformat(value) if value else fallback


def _cmd_backfill(args: argparse.Namespace) -> int:
    settings = Settings.from_env()
    default_start, default_end = default_backfill_range()
    start = _parse_date(args.start, default_start)
    end = _parse_date(args.end, default_end)
    summary = backfill_archive(
        archive_dir=settings.archive_dir,
        start=start,
        end=end,
        max_workers=args.workers,
        force=args.force,
    )
    print(json.dumps(summary.__dict__, indent=2))
    return 0 if summary.failed == 0 else 1


def _cmd_build_panel(args: argparse.Namespace) -> int:
    settings = Settings.from_env()
    archive_dir = Path(args.archive_dir) if args.archive_dir else settings.archive_dir
    rows = build_training_panel(archive_dir)
    print(json.dumps({"archive_dir": str(archive_dir), "panel_rows": rows}, indent=2))
    return 0


def _cmd_train(args: argparse.Namespace) -> int:
    settings = Settings.from_env()
    import pandas as pd

    panel = Path(args.data) if args.data else settings.archive_dir / "training_panel.parquet"
    if not panel.exists():
        print(
            f"Training panel not found at {panel}. "
            "Run `vayu backfill` then `vayu build-panel` first.",
            file=sys.stderr,
        )
        return 2
    frame = pd.read_parquet(panel)
    config = TrainConfig(
        n_estimators=args.estimators,
        learning_rate=args.learning_rate,
        num_leaves=args.leaves,
        valid_days=args.valid_days,
        test_days=args.test_days,
        seed=args.seed,
    )
    manifest = train_all(frame, settings.model_dir, version=args.version, config=config)
    summary = {
        "version": manifest["version"],
        "model_dir": str(settings.model_dir),
        "horizons": {
            horizon: {
                "rows": metrics["rows"],
                "median_mae": metrics["median"]["mae"],
                "persistence_mae": metrics["baselines"].get("persistence", {}).get("mae"),
                "vs_persistence_mae_pct": metrics.get("vs_persistence_mae_pct"),
                "coverage": metrics["interval"]["empirical_coverage"],
            }
            for horizon, metrics in manifest["metrics"].items()
        },
    }
    print(json.dumps(summary, indent=2))
    return 0


def _cmd_predict(args: argparse.Namespace) -> int:
    settings = Settings.from_env()
    from vayu.clients.open_meteo import fetch_environment_for_cities

    now = utc_now_hour()
    envs = fetch_environment_for_cities(CITIES, past_days=3, forecast_days=4)
    rows = forecast_rows_from_environments(
        envs=envs,
        observation_rows=[],
        now=now,
        model_dir=settings.model_dir,
        horizons=[int(h) for h in args.horizons.split(",")] if args.horizons else None,
    )
    if args.out:
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(rows, indent=2), encoding="utf-8")
        print(json.dumps({"out": str(out), "rows": len(rows), "issued_at": iso_z(now)}, indent=2))
    else:
        preview = rows[:6]
        print(
            json.dumps({"rows": len(rows), "issued_at": iso_z(now), "preview": preview}, indent=2)
        )
    return 0


def _cmd_retention(args: argparse.Namespace) -> int:
    settings = Settings.from_env(dry_run=True if args.dry_run else None)
    result = run_retention(settings, now=datetime.now().astimezone())
    print(json.dumps({"dry_run": result.dry_run, "cutoffs": result.cutoffs}, indent=2))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="vayu",
        description=(
            "VAYU engine: hourly ingest, demo snapshot, geo prep, backfill, training, retention."
        ),
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("ingest-hourly", help="Fetch, validate, predict and upsert one hourly slice")
    p.add_argument("--dry-run", action="store_true", help="Fetch and build rows without writing")
    p.set_defaults(func=_cmd_ingest)

    p = sub.add_parser(
        "snapshot", help="Build the real-data demo JSON and national carbon file for the web app"
    )
    p.add_argument("--out", help="Output path (default apps/web/public/data/demo.json)")
    p.add_argument(
        "--carbon-out",
        help="Carbon JSON output (default carbon.json next to the snapshot output)",
    )
    p.set_defaults(func=_cmd_snapshot)

    p = sub.add_parser(
        "build-geo", help="Build simplified India/states/neighbours/world GeoJSON layers"
    )
    p.add_argument("--cache-dir", help="Source cache directory")
    p.add_argument("--out", help="Output directory (default apps/web/public/geo)")
    p.set_defaults(func=_cmd_build_geo)

    p = sub.add_parser("backfill", help="Backfill 12 months of hourly history to Parquet")
    p.add_argument("--start", help="YYYY-MM-DD (default: 365 days back)")
    p.add_argument("--end", help="YYYY-MM-DD (default: 5 days ago)")
    p.add_argument("--workers", type=int, default=4)
    p.add_argument("--force", action="store_true", help="Re-download existing city shards")
    p.set_defaults(func=_cmd_backfill)

    p = sub.add_parser("build-panel", help="Assemble the DuckDB/Parquet training panel from shards")
    p.add_argument("--archive-dir", help="Archive directory (default data/archive)")
    p.set_defaults(func=_cmd_build_panel)

    p = sub.add_parser("train", help="Train 24/48/72h quantile LightGBM models")
    p.add_argument("--data", help="Training panel Parquet path")
    p.add_argument("--version", help="Model version string (default timestamped)")
    p.add_argument("--estimators", type=int, default=500)
    p.add_argument("--learning-rate", type=float, default=0.04)
    p.add_argument("--leaves", type=int, default=31)
    p.add_argument("--valid-days", type=int, default=14)
    p.add_argument("--test-days", type=int, default=14)
    p.add_argument("--seed", type=int, default=42)
    p.set_defaults(func=_cmd_train)

    p = sub.add_parser("predict", help="Run a dry inference with committed models (no DB write)")
    p.add_argument("--horizons", help="Comma-separated horizons, e.g. 24,48,72")
    p.add_argument("--out", help="Optional JSON output path")
    p.set_defaults(func=_cmd_predict)

    p = sub.add_parser("retention", help="Apply rolling retention windows to Supabase")
    p.add_argument("--dry-run", action="store_true")
    p.set_defaults(func=_cmd_retention)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
