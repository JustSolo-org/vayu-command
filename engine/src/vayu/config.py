"""Runtime configuration. Everything is environment driven; no secrets live in the repo."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[3]


def _supabase_url(raw: str) -> str:
    """Bare project origin: tolerate a trailing slash or a pasted `/rest/v1`."""
    url = raw.strip().rstrip("/")
    if url.endswith("/rest/v1"):
        url = url[: -len("/rest/v1")].rstrip("/")
    return url


def _bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    supabase_url: str | None
    supabase_service_role_key: str | None
    openaq_api_key: str | None
    firms_map_key: str | None
    dry_run: bool
    data_dir: Path
    model_dir: Path
    archive_dir: Path

    @classmethod
    def from_env(cls, *, dry_run: bool | None = None) -> Settings:
        root = PROJECT_ROOT
        data_dir = Path(os.getenv("VAYU_DATA_DIR", root / "data"))
        return cls(
            supabase_url=_supabase_url(os.getenv("SUPABASE_URL") or "") or None,
            supabase_service_role_key=os.getenv("SUPABASE_SERVICE_ROLE_KEY") or None,
            openaq_api_key=os.getenv("OPENAQ_API_KEY") or None,
            firms_map_key=os.getenv("FIRMS_MAP_KEY") or None,
            dry_run=_bool("VAYU_DRY_RUN", False) if dry_run is None else dry_run,
            data_dir=data_dir,
            model_dir=Path(os.getenv("VAYU_MODEL_DIR", root / "models")),
            archive_dir=Path(os.getenv("VAYU_ARCHIVE_DIR", data_dir / "archive")),
        )

    def require_supabase(self) -> tuple[str, str]:
        if not self.supabase_url or not self.supabase_service_role_key:
            raise RuntimeError(
                "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for live writes. "
                "Pass --dry-run for a local rehearsal."
            )
        return self.supabase_url, self.supabase_service_role_key
