"""TMAP 대중교통 경로 (SK open API) — 도시 내 경로.

https://transit.tmapmobility.com/docs/routes
`searchDttm`으로 출발 시각을 넘기지만 응답에는 구간별 출발 시각이 없어 대기 시간을 추정한다
(ESTIMATED). 무료량이 하루 10건이라 ODsay가 없을 때의 보조로 쓴다.

응답 형식은 공식 문서 기준이며 실제 키로 확인이 필요하다: `uv run python -m ktq.probe tmap`.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

import httpx

from ktq.domain.models import Itinerary, Leg, Mode, Place, Timing
from ktq.geo import distance_km
from ktq.providers.base import RouteQuery
from ktq.providers.http import UpstreamError, request_json
from ktq.providers.odsay import WAIT_MIN, search_path_type
from ktq.timeutil import as_kst

ROUTES_URL = "https://apis.openapi.sk.com/transit/routes"
NO_RESULT_STATUS = {11, 12, 13, 14}  # 너무 가까움, 출발/도착 정류장 없음, 결과 없음
ESTIMATE_NOTE = "TMAP 응답에 구간별 출발 시각이 없어 대기 시간을 추정했습니다"


def _mode(leg: dict[str, Any]) -> Mode | None:
    raw = str(leg.get("mode") or "").upper()
    route = str(leg.get("route") or "")
    match raw:
        case "WALK":
            return Mode.WALK
        case "BUS":
            return Mode.VILLAGE_BUS if int(leg.get("type") or 0) == 3 else Mode.CITY_BUS
        case "SUBWAY":
            return Mode.SUBWAY
        case "EXPRESSBUS":
            return Mode.EXPRESS_BUS
        case "TRAIN":
            return (
                Mode.TRAIN_HIGH_SPEED
                if any(k in route for k in ("KTX", "SRT"))
                else Mode.TRAIN_NORMAL
            )
        case "AIRPLANE":
            return Mode.FLIGHT
        case "FERRY":
            return Mode.FERRY
    return None


def _point(raw: Any, fallback: Place) -> Place:
    if not isinstance(raw, dict):
        return fallback
    try:
        return Place(
            name=str(raw.get("name") or fallback.name), lat=float(raw["lat"]), lng=float(raw["lon"])
        )
    except (KeyError, TypeError, ValueError):
        return fallback


def _linestring(text: Any) -> list[tuple[float, float]]:
    out = []
    for pair in str(text or "").split():
        try:
            lng, lat = pair.split(",")
            out.append((float(lat), float(lng)))
        except ValueError:
            continue
    return out


def _route_name(route: str) -> str | None:
    # "간선:461" → "461", "수도권2호선" 그대로
    return route.split(":", 1)[-1] if route else None


class TmapProvider:
    name = "tmap"

    def __init__(self, client: httpx.AsyncClient, app_key: str, max_km: float = 60.0) -> None:
        self.client = client
        self.key = app_key
        self.max_km = max_km

    async def search(self, query: RouteQuery) -> list[Itinerary]:
        o, d = query.origin, query.destination
        if search_path_type(query.constraints) is None or distance_km(o, d) > self.max_km:
            return []
        data = await request_json(
            self.client,
            "tmap",
            "POST",
            ROUTES_URL,
            headers={"appKey": self.key, "accept": "application/json"},
            json={
                "startX": f"{o.lng:.6f}",
                "startY": f"{o.lat:.6f}",
                "endX": f"{d.lng:.6f}",
                "endY": f"{d.lat:.6f}",
                "count": 10,
                "lang": 0,
                "format": "json",
                "searchDttm": f"{as_kst(query.depart_at):%Y%m%d%H%M}",
            },
        )
        if not isinstance(data, dict):
            raise UpstreamError("tmap", f"예상하지 못한 응답: {str(data)[:200]}")
        if isinstance(data.get("result"), dict):
            status = int(data["result"].get("status") or 0)
            if status in NO_RESULT_STATUS:
                return []
            raise UpstreamError("tmap", f"{status} {data['result'].get('message', '')}".strip())
        if isinstance(data.get("error"), dict):
            raise UpstreamError("tmap", str(data["error"].get("message") or data["error"]))
        plans = ((data.get("metaData") or {}).get("plan") or {}).get("itineraries") or []
        out = []
        for plan in plans:
            it = to_itinerary(plan, query, self.name)
            if it is not None:
                out.append(it)
        return out


def to_itinerary(plan: dict[str, Any], q: RouteQuery, provider: str) -> Itinerary | None:
    t: datetime = as_kst(q.depart_at)
    legs: list[Leg] = []
    here = q.origin
    rides = 0
    raw_legs = [leg for leg in plan.get("legs") or [] if isinstance(leg, dict)]
    for idx, raw in enumerate(raw_legs):
        mode = _mode(raw)
        if mode is None:
            return None
        seconds = int(raw.get("sectionTime") or 0)
        meters = int(raw.get("distance") or 0)
        last = idx == len(raw_legs) - 1
        a = _point(raw.get("start"), here)
        b = _point(raw.get("end"), q.destination if last else a)
        if mode is Mode.WALK:
            if seconds <= 0 and meters <= 0:
                continue
            shape = [
                p for step in raw.get("steps") or [] for p in _linestring(step.get("linestring"))
            ]
            depart = t
        else:
            shape = _linestring((raw.get("passShape") or {}).get("linestring"))
            wait = WAIT_MIN.get(mode, 10)
            if rides:
                wait = max(wait, q.constraints.min_transfer_minutes)
            depart = t + timedelta(minutes=wait)
            rides += 1
        stations = ((raw.get("passStopList") or {}).get("stationList")) or []
        legs.append(
            Leg(
                mode=mode,
                line=None if mode is Mode.WALK else _route_name(str(raw.get("route") or "")),
                origin=a,
                destination=b,
                depart_at=depart,
                arrive_at=depart + timedelta(seconds=seconds),
                distance_m=meters,
                stop_count=max(0, len(stations) - 1) or None if mode is not Mode.WALK else None,
                path=shape or [(a.lat, a.lng), (b.lat, b.lng)],
                shaped=len(shape) > 2,
                timing=Timing.ESTIMATED,
            )
        )
        t, here = legs[-1].arrive_at, b
    if not legs:
        return None
    fare = ((plan.get("fare") or {}).get("regular") or {}).get("totalFare")
    return Itinerary(
        provider=provider,
        legs=legs,
        quoted_fare_krw=int(fare) if fare not in (None, "") else None,
        notes=[ESTIMATE_NOTE],
    )
