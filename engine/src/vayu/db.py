"""Thin PostgREST repository for the write path.

Only GitHub Actions holds ``SUPABASE_SERVICE_ROLE_KEY``. The browser never imports this module
and never sees a write-capable key. Using plain HTTP keeps the dependency surface small and makes
upserts easy to unit test.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import datetime
from typing import Any

import httpx

from vayu.validate import iso_z

DEFAULT_BATCH_SIZE = 500


class SupabaseError(RuntimeError):
    pass


class SupabaseRepository:
    def __init__(
        self,
        url: str,
        service_role_key: str,
        *,
        client: httpx.Client | None = None,
        batch_size: int = DEFAULT_BATCH_SIZE,
    ):
        self.url = url.rstrip("/")
        self._owns_client = client is None
        self.client = client or httpx.Client(timeout=45.0)
        self.batch_size = batch_size
        self._headers = {
            "apikey": service_role_key,
            "Authorization": f"Bearer {service_role_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    def close(self) -> None:
        if self._owns_client:
            self.client.close()

    def __enter__(self) -> SupabaseRepository:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    def upsert(
        self,
        table: str,
        rows: Sequence[dict[str, Any]],
        *,
        on_conflict: str | None = None,
    ) -> int:
        """Idempotent batch upsert. Returns the number of rows sent."""
        if not rows:
            return 0
        params: dict[str, str] = {"on_conflict": on_conflict} if on_conflict else {}
        headers = {**self._headers, "Prefer": "resolution=merge-duplicates,return=minimal"}
        written = 0
        for start in range(0, len(rows), self.batch_size):
            chunk = list(rows[start : start + self.batch_size])
            response = self.client.post(
                f"{self.url}/rest/v1/{table}", params=params, headers=headers, json=chunk
            )
            if response.status_code >= 400:
                raise SupabaseError(
                    f"upsert {table} failed ({response.status_code}): {response.text[:500]}"
                )
            written += len(chunk)
        return written

    def rpc(self, function: str, payload: dict[str, Any] | None = None) -> Any:
        response = self.client.post(
            f"{self.url}/rest/v1/rpc/{function}",
            headers=self._headers,
            json=payload or {},
        )
        if response.status_code >= 400:
            raise SupabaseError(
                f"rpc {function} failed ({response.status_code}): {response.text[:300]}"
            )
        return response.json() if response.content else None

    def invoke_function(self, function: str, payload: dict[str, Any] | None = None) -> Any:
        """Call an Edge Function with the service-role bearer token."""
        response = self.client.post(
            f"{self.url}/functions/v1/{function}",
            headers=self._headers,
            json=payload or {},
            timeout=60.0,
        )
        if response.status_code >= 400:
            raise SupabaseError(
                f"edge function {function} failed ({response.status_code}): {response.text[:300]}"
            )
        return response.json() if response.content else None

    def delete_older_than(self, table: str, column: str, cutoff: datetime) -> None:
        response = self.client.delete(
            f"{self.url}/rest/v1/{table}",
            params={"and": f"({column}.lt.{iso_z(cutoff)})"},
            headers={**self._headers, "Prefer": "return=minimal"},
        )
        if response.status_code >= 400:
            raise SupabaseError(
                f"retention delete {table} failed ({response.status_code}): {response.text[:300]}"
            )


def upsert_tables(
    repo: SupabaseRepository,
    tables: Iterable[tuple[str, Sequence[dict[str, Any]], str | None]],
) -> dict[str, int]:
    """Upsert tables in caller-supplied order; returns rows written per table."""
    counts: dict[str, int] = {}
    for table, rows, on_conflict in tables:
        counts[table] = repo.upsert(table, rows, on_conflict=on_conflict)
    return counts
