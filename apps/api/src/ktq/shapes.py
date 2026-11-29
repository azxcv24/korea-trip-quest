"""Real street geometry for walking and road legs (OSRM HTTP API over OpenStreetMap).

Route search gives stop-to-stop lines; this turns walking legs into footpaths and bus legs into
the roads between their stops so the map shows where people actually go. Rail, subway and ferry
legs keep their station-to-station lines.

Default servers are FOSSGIS's public OSRM instances (routing.openstreetmap.de, fair use only).
For heavy use, self-host OSRM or any OSRM-compatible router with a Korea extract and point
KTQ_OSRM_CAR_URL / KTQ_OSRM_FOOT_URL at it. Results are OpenStreetMap data (ODbL) and cached.
"""

from __future__ import annotations

import asyncio
import logging
import math
import time
from collections.abc import Sequence

import httpx

from ktq.cache import Cache
from ktq.domain.models import Mode
from ktq.providers.http import UpstreamError, request_json

log = logging.getLogger(__name__)

LatLng = tuple[float, float]

ROAD_MODES = frozenset(
    {Mode.CITY_BUS, Mode.VILLAGE_BUS, Mode.INTERCITY_BUS, Mode.EXPRESS_BUS, Mode.TAXI}
)
SHAPE_TTL_S = 30 * 24 * 3600
MAX_WAYPOINTS = 25
MIN_WALK_M = 60  # 이보다 짧은 도보는 직선으로 충분
SIMPLIFY_DEG = 0.00008  # 약 8m
MAX_POINTS = 1500
FAILURES_BEFORE_PAUSE = 3
# 한국 밖 좌표는 외부 경로 서버에 묻지 않는다 (공개 API가 남의 서버를 대신 호출하는 통로가 되지 않도록)
KOREA_BOUNDS = (32.5, 124.0, 39.5, 132.0)  # 남, 서, 북, 동
PAUSE_S = 600


def _haversine_m(a: LatLng, b: LatLng) -> float:
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6_371_008.8 * math.asin(math.sqrt(h))


def simplify(points: Sequence[LatLng], tolerance: float = SIMPLIFY_DEG) -> list[LatLng]:
    """Ramer–Douglas–Peucker in degrees (iterative, so long routes do not hit recursion limits)."""
    if len(points) < 3:
        return list(points)
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        (ay, ax), (by, bx) = points[first], points[last]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy) or 1e-12
        worst, index = 0.0, -1
        for i in range(first + 1, last):
            py, px = points[i]
            d = abs(dy * px - dx * py + bx * ay - by * ax) / norm
            if d > worst:
                worst, index = d, i
        if worst > tolerance and index > 0:
            keep[index] = True
            stack += [(first, index), (index, last)]
    return [p for p, k in zip(points, keep, strict=True) if k]


def _waypoints(path: Sequence[LatLng]) -> list[LatLng]:
    if len(path) <= MAX_WAYPOINTS:
        return list(path)
    step = (len(path) - 1) / (MAX_WAYPOINTS - 1)
    return [path[round(i * step)] for i in range(MAX_WAYPOINTS)]


class OsrmRouter:
    """Minimal OSRM `route` client with a cache, a concurrency cap and a circuit breaker."""

    def __init__(
        self,
        client: httpx.AsyncClient,
        cache: Cache,
        car_url: str | None,
        foot_url: str | None,
        concurrency: int = 2,
    ) -> None:
        self.client = client
        self.cache = cache
        self.urls = {"car": car_url, "foot": foot_url}
        self._gate = asyncio.Semaphore(concurrency)
        self._failures = 0
        self._paused_until = 0.0

    @property
    def available(self) -> bool:
        return any(self.urls.values()) and time.monotonic() >= self._paused_until

    async def route(self, profile: str, points: Sequence[LatLng]) -> list[LatLng] | None:
        base = self.urls.get(profile)
        if not base or len(points) < 2 or not self.available:
            return None
        south, west, north, east = KOREA_BOUNDS
        if not all(south <= lat <= north and west <= lng <= east for lat, lng in points):
            return None
        coords = ";".join(f"{lng:.5f},{lat:.5f}" for lat, lng in points)
        key = f"osrm:{profile}:{coords}"
        cached = self.cache.get(key)
        if cached is not None:
            return [tuple(p) for p in cached] or None  # type: ignore[misc]
        async with self._gate:
            try:
                data = await request_json(
                    self.client,
                    "osrm",
                    "GET",
                    f"{base.rstrip('/')}/route/v1/{'foot' if profile == 'foot' else 'driving'}/{coords}",
                    params={"overview": "full", "geometries": "geojson", "steps": "false"},
                    json_errors=True,
                )
            except UpstreamError as e:
                self._failures += 1
                if self._failures >= FAILURES_BEFORE_PAUSE:
                    self._paused_until = time.monotonic() + PAUSE_S
                    log.warning("osrm paused for %ss after repeated failures: %s", PAUSE_S, e)
                return None
        self._failures = 0
        if not isinstance(data, dict) or data.get("code") != "Ok" or not data.get("routes"):
            self.cache.set(key, [], SHAPE_TTL_S)  # NoRoute 등: 다시 묻지 않는다
            return None
        line = [
            (float(lat), float(lng)) for lng, lat in data["routes"][0]["geometry"]["coordinates"]
        ]
        shape = simplify(line)
        if len(shape) > MAX_POINTS:
            shape = simplify(line, SIMPLIFY_DEG * 4)
        self.cache.set(key, shape, SHAPE_TTL_S)
        return shape


class Shaper:
    def __init__(self, router: OsrmRouter | None) -> None:
        self.router = router

    @property
    def available(self) -> bool:
        return self.router is not None and self.router.available

    async def shape(self, mode: Mode, path: Sequence[LatLng]) -> list[LatLng] | None:
        """Street geometry for a leg, or None to keep the line it already has."""
        if self.router is None or len(path) < 2:
            return None
        if mode is Mode.WALK:
            if _haversine_m(path[0], path[-1]) < MIN_WALK_M:
                return None
            return await self.router.route("foot", [path[0], path[-1]])
        if mode in ROAD_MODES:
            return await self.router.route("car", _waypoints(path))
        return None

    async def shape_many(
        self, legs: Sequence[tuple[Mode, Sequence[LatLng]]]
    ) -> list[list[LatLng] | None]:
        return list(await asyncio.gather(*(self.shape(mode, path) for mode, path in legs)))
