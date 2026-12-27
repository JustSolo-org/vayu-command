"""Rolling retention for the Supabase hot store.

History lives in Parquet on the laptop (and optionally Supabase Storage); Postgres keeps only the
serving windows from the roadmap so the free 500 MB database stays comfortably small.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from vayu.config import Settings
from vayu.db import SupabaseRepository
from vayu.validate import iso_z, utc_now_hour

# table -> (timestamp column, days kept)
RETENTION_POLICY: dict[str, tuple[str, int]] = {
    "observations": ("ts", 90),
    "station_readings": ("measured_at", 90),
    "forecasts": ("issued_at", 14),
    "fires": ("acquired_at", 30),
    "runs": ("started_at", 30),
}


@dataclass(frozen=True)
class RetentionResult:
    dry_run: bool
    cutoffs: dict[str, dict[str, Any]]


def run_retention(
    settings: Settings,
    *,
    now: datetime | None = None,
    repo: SupabaseRepository | None = None,
    policy: Mapping[str, tuple[str, int]] | None = None,
) -> RetentionResult:
    """Delete rows older than each table's window. Safe to run after every ingest."""
    now = utc_now_hour(now)
    policy = policy or RETENTION_POLICY
    cutoffs: dict[str, dict[str, Any]] = {}
    for table, (column, days) in policy.items():
        cutoff = now - timedelta(days=days)
        cutoffs[table] = {"column": column, "cutoff": iso_z(cutoff), "keep_days": days}
    if settings.dry_run:
        return RetentionResult(dry_run=True, cutoffs=cutoffs)
    owned = repo is None
    if owned:
        url, key = settings.require_supabase()
        repo = SupabaseRepository(url, key)
    try:
        for table, (column, days) in policy.items():
            repo.delete_older_than(table, column, now - timedelta(days=days))
    finally:
        if owned:
            repo.close()
    return RetentionResult(dry_run=False, cutoffs=cutoffs)
