"""Small, shared HTTP behaviour: timeouts, bounded retries and Retry-After awareness."""

from __future__ import annotations

import random
import time
from typing import Any

import httpx

RETRYABLE_STATUS = {408, 425, 429, 500, 502, 503, 504}


class UpstreamError(RuntimeError):
    """Raised when a source keeps failing after the retry budget is spent."""

    def __init__(self, message: str, *, status: int | None = None, body: str | None = None):
        super().__init__(message)
        self.status = status
        self.body = body


def request_with_retry(
    client: httpx.Client,
    method: str,
    url: str,
    *,
    params: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    attempts: int = 5,
    base_delay: float = 1.5,
    max_delay: float = 30.0,
    timeout: float = 30.0,
    sleep=time.sleep,
) -> httpx.Response:
    """Retry idempotent upstream reads with exponential backoff and jitter.

    A 429 honours ``Retry-After`` when present. Every exhausted failure carries the last status
    and a truncated body so the job's ``runs.error`` is actionable.
    """
    last_error: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            response = client.request(method, url, params=params, headers=headers, timeout=timeout)
        except httpx.HTTPError as exc:  # connect/read/timeout
            last_error = exc
            if attempt == attempts:
                break
            sleep(min(max_delay, base_delay * 2 ** (attempt - 1)) * (0.7 + random.random() * 0.6))
            continue

        if response.status_code < 400:
            return response

        body = response.text[:500]
        if response.status_code not in RETRYABLE_STATUS:
            raise UpstreamError(
                f"{method} {url} failed with {response.status_code}",
                status=response.status_code,
                body=body,
            )
        last_error = UpstreamError(
            f"{method} {url} failed with {response.status_code}",
            status=response.status_code,
            body=body,
        )
        if attempt == attempts:
            break
        retry_after = response.headers.get("Retry-After")
        if retry_after and retry_after.isdigit():
            delay = min(float(retry_after), max_delay)
        else:
            delay = min(max_delay, base_delay * 2 ** (attempt - 1)) * (0.7 + random.random() * 0.6)
        sleep(delay)

    raise UpstreamError(
        f"{method} {url} failed after {attempts} attempts: {last_error}",
        status=getattr(last_error, "status", None),
        body=getattr(last_error, "body", None),
    )
