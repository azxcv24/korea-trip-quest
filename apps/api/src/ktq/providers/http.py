"""Shared HTTP plumbing for upstream adapters."""

from __future__ import annotations

import logging
from typing import Any

import httpx

log = logging.getLogger(__name__)


class UpstreamError(RuntimeError):
    """An upstream API answered with an error (bad key, quota, malformed response…)."""

    def __init__(self, provider: str, message: str) -> None:
        super().__init__(f"{provider}: {message}")
        self.provider = provider


def build_client(timeout_s: float = 10.0) -> httpx.AsyncClient:
    # No custom transport: httpx then honours HTTPS_PROXY / system proxy settings.
    return httpx.AsyncClient(
        timeout=httpx.Timeout(timeout_s, connect=5.0),
        headers={"User-Agent": "korea-trip-quest/0.1"},
        # 키가 쿼리·헤더에 실리므로 다른 호스트로의 리다이렉트를 따라가지 않는다
        follow_redirects=False,
    )


async def request_json(
    client: httpx.AsyncClient,
    provider: str,
    method: str,
    url: str,
    *,
    json_errors: bool = False,
    **kwargs: Any,
) -> Any:
    """Send a request (one retry on network errors) and decode JSON, raising UpstreamError.

    With `json_errors`, a 4xx answer whose body is JSON is returned as data instead of raised
    (OSRM reports "no route" as HTTP 400 with a JSON `code`)."""
    for attempt in (1, 2):
        try:
            res = await client.request(method, url, **kwargs)
            break
        except httpx.TransportError as e:
            if attempt == 2:
                raise UpstreamError(provider, f"연결 실패: {e!r}") from e
            log.info("%s: retrying after %r", provider, e)
    if res.status_code in (401, 403):
        raise UpstreamError(provider, f"인증 실패 (HTTP {res.status_code}) — API 키를 확인하세요")
    if res.status_code == 429:
        raise UpstreamError(provider, "호출 한도 초과 (HTTP 429)")
    try:
        data = res.json()
    except ValueError as e:
        snippet = res.text[:200].replace("\n", " ")
        raise UpstreamError(
            provider, f"JSON이 아닌 응답 (HTTP {res.status_code}): {snippet}"
        ) from e
    if res.status_code >= 400 and not (json_errors and res.status_code < 500):
        raise UpstreamError(provider, f"HTTP {res.status_code}: {str(data)[:200]}")
    return data
