"""ODsay LAB 대중교통 길찾기 (searchPubTransPathT) — 도시 내 경로.

https://lab.odsay.com/guide/releaseReference#searchPubTransPathT
ODsay는 소요 시간만 주고 출발 시각(시간표)은 주지 않는다. 그래서 탑승마다 배차 대기를 추정해
넣고 시각을 ESTIMATED로 표시한다. 약관상 결과 저장 금지 → 캐시하지 않는다.

응답 형식은 공식 문서 기준이며 실제 키로 확인이 필요하다: `uv run python -m ktq.probe odsay`.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

import httpx

from ktq.domain.models import Constraints, Itinerary, Leg, Mode, Place, Timing
from ktq.geo import distance_km
from ktq.providers.base import RouteQuery
from ktq.providers.http import UpstreamError, request_json
from ktq.timeutil import as_kst

SEARCH_URL = "https://api.odsay.com/v1/api/searchPubTransPathT"

# trafficType: 1 지하철, 2 버스, 3 도보 (도시 간 결과는 4 열차, 5 고속, 6 시외)
_TRAFFIC: dict[int, Mode] = {
    1: Mode.SUBWAY,
    2: Mode.CITY_BUS,
    4: Mode.TRAIN_NORMAL,
    5: Mode.EXPRESS_BUS,
    6: Mode.INTERCITY_BUS,
}
VILLAGE_BUS_TYPES = {3}  # lane.type 3 = 마을버스
NO_RESULT_CODES = {"-98", "-99", "3", "4", "5", "6"}  # 700m 이내, 결과 없음, 정류장 없음 …
WAIT_MIN = {Mode.SUBWAY: 3, Mode.CITY_BUS: 6, Mode.VILLAGE_BUS: 8}
ESTIMATE_NOTE = "ODsay는 시간표를 주지 않아 대기 시간을 배차 간격 평균으로 추정했습니다"


def _error(data: dict[str, Any]) -> tuple[str, str] | None:
    err = data.get("error")
    if err is None:
        return None
    if isinstance(err, list):
        err = err[0] if err else {}
    if not isinstance(err, dict):
        return "", str(err)
    return str(err.get("code", "")), str(err.get("message") or err.get("msg") or "")


def search_path_type(c: Constraints) -> int | None:
    """0 = 모두, 1 = 지하철만, 2 = 버스만; None = no city transit allowed at all."""
    subway = Mode.SUBWAY in c.allowed_modes
    bus = bool({Mode.CITY_BUS, Mode.VILLAGE_BUS} & c.allowed_modes)
    if subway and bus:
        return 0
    if subway:
        return 1
    if bus:
        return 2
    return None


class OdsayProvider:
    name = "odsay"

    def __init__(self, client: httpx.AsyncClient, api_key: str, max_km: float = 60.0) -> None:
        self.client = client
        self.key = api_key
        self.max_km = max_km

    async def search(self, query: RouteQuery) -> list[Itinerary]:
        o, d, c = query.origin, query.destination, query.constraints
        path_type = search_path_type(c)
        if path_type is None or distance_km(o, d) > self.max_km:
            return []
        data = await request_json(
            self.client,
            "odsay",
            "GET",
            SEARCH_URL,
            params={
                "apiKey": self.key,
                "SX": f"{o.lng:.6f}",
                "SY": f"{o.lat:.6f}",
                "EX": f"{d.lng:.6f}",
                "EY": f"{d.lat:.6f}",
                "OPT": 0,
                "SearchType": 0,
                "SearchPathType": path_type,
            },
        )
        if not isinstance(data, dict):
            raise UpstreamError("odsay", f"예상하지 못한 응답: {str(data)[:200]}")
        if err := _error(data):
            code, message = err
            if code in NO_RESULT_CODES:
                return []
            raise UpstreamError("odsay", f"{code} {message}".strip())
        paths = (data.get("result") or {}).get("path") or []
        out = []
        for path in paths:
            it = to_itinerary(path, query, self.name)
            if it is not None:
                out.append(it)
        return out


def _point(name: Any, x: Any, y: Any) -> Place | None:
    try:
        return Place(name=str(name or "정류장"), lat=float(y), lng=float(x))
    except (TypeError, ValueError):
        return None


def to_itinerary(path: dict[str, Any], q: RouteQuery, provider: str) -> Itinerary | None:
    """Turn one ODsay path into an itinerary starting at the query time."""
    subs = [s for s in path.get("subPath") or [] if isinstance(s, dict)]
    c = q.constraints
    # 도보 구간에는 좌표가 없어서 앞뒤 탑승 구간의 정류장으로 채운다
    stops: list[tuple[Place, Place] | None] = []
    for sp in subs:
        if int(sp.get("trafficType", 3)) == 3:
            stops.append(None)
            continue
        a = _point(sp.get("startName"), sp.get("startX"), sp.get("startY"))
        b = _point(sp.get("endName"), sp.get("endX"), sp.get("endY"))
        if a is None or b is None:
            return None
        stops.append((a, b))

    t: datetime = as_kst(q.depart_at)
    legs: list[Leg] = []
    rides = 0
    for idx, sp in enumerate(subs):
        traffic = int(sp.get("trafficType", 3))
        minutes = int(sp.get("sectionTime") or 0)
        meters = int(sp.get("distance") or 0)
        if traffic == 3:
            prev = next((s[1] for s in reversed(stops[:idx]) if s), q.origin)
            nxt = next((s[0] for s in stops[idx + 1 :] if s), q.destination)
            if minutes <= 0 and meters <= 0:
                continue
            legs.append(
                Leg(
                    mode=Mode.WALK,
                    origin=prev,
                    destination=nxt,
                    depart_at=t,
                    arrive_at=t + timedelta(minutes=minutes),
                    distance_m=meters,
                    path=[(prev.lat, prev.lng), (nxt.lat, nxt.lng)],
                    timing=Timing.ESTIMATED,
                )
            )
            t = legs[-1].arrive_at
            continue

        mode = _TRAFFIC.get(traffic)
        if mode is None:
            return None
        lanes = [lane for lane in sp.get("lane") or [] if isinstance(lane, dict)]
        lane = lanes[0] if lanes else {}
        if mode is Mode.CITY_BUS and int(lane.get("type") or 0) in VILLAGE_BUS_TYPES:
            mode = Mode.VILLAGE_BUS
        if mode is Mode.TRAIN_NORMAL and "KTX" in str(lane.get("name") or ""):
            mode = Mode.TRAIN_HIGH_SPEED
        line = lane.get("busNo") or lane.get("name")
        if mode in (Mode.CITY_BUS, Mode.VILLAGE_BUS) and line and len(lanes) > 1:
            line = f"{line} 외 {len(lanes) - 1}개"
        a, b = stops[idx] or (q.origin, q.destination)
        stations = ((sp.get("passStopList") or {}).get("stations")) or []
        shape = [
            (float(s["y"]), float(s["x"]))
            for s in stations
            if isinstance(s, dict) and s.get("x") and s.get("y")
        ]
        wait = WAIT_MIN.get(mode, 10)
        if rides:
            wait = max(wait, c.min_transfer_minutes)
        depart = t + timedelta(minutes=wait)
        legs.append(
            Leg(
                mode=mode,
                line=str(line) if line else None,
                origin=a,
                destination=b,
                depart_at=depart,
                arrive_at=depart + timedelta(minutes=minutes),
                distance_m=meters,
                stop_count=sp.get("stationCount"),
                path=shape or [(a.lat, a.lng), (b.lat, b.lng)],
                timing=Timing.ESTIMATED,
            )
        )
        t = legs[-1].arrive_at
        rides += 1

    if not legs:
        return None
    payment = (path.get("info") or {}).get("payment")
    return Itinerary(
        provider=provider,
        legs=legs,
        quoted_fare_krw=int(payment) if payment not in (None, "") else None,
        notes=[ESTIMATE_NOTE],
    )
