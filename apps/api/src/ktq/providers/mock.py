"""Deterministic synthetic transit network for developing without API keys.

Every number here is invented; it only needs to look plausible enough to exercise the planner,
backup selection and the UI. Real provider adapters replace it once API keys are configured.
"""

from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass, replace
from datetime import datetime, time, timedelta
from itertools import pairwise

from ktq.domain.models import Constraints, Itinerary, Leg, Mode, Place
from ktq.geo import distance_km, lerp
from ktq.providers.base import RouteQuery
from ktq.timeutil import KST, as_kst

WALK_M_PER_MIN = 75
BOARDING_BUFFER_MIN = 5
SEARCH_DAYS = 3
RELAY_VARIANTS = 2

STOP_SPACING_KM = {
    Mode.VILLAGE_BUS: 0.4,
    Mode.CITY_BUS: 0.6,
    Mode.SUBWAY: 1.4,
    Mode.TRAIN_NORMAL: 12.0,
    Mode.TRAIN_HIGH_SPEED: 60.0,
}


@dataclass(frozen=True)
class Service:
    mode: Mode
    stop_label: str
    min_km: float
    max_km: float
    speed_kmh: float
    detour: float  # 실제 운행 거리 / 직선 거리
    headway_min: int
    base_fare: int
    fare_per_km: float
    access_walk_m: int
    first: time
    last: time
    hop_km: float | None = None  # 이 거리마다 노선을 갈아타는 릴레이 (시내버스)


# fmt: off
SERVICES: tuple[Service, ...] = (
    Service(Mode.VILLAGE_BUS, "마을버스 정류장", 0.8, 4, 15, 1.4, 12, 1200, 0, 150, time(6, 0), time(22, 30)),
    Service(Mode.SUBWAY, "역", 2, 40, 33, 1.3, 6, 1400, 20, 500, time(5, 30), time(23, 30)),
    Service(Mode.CITY_BUS, "버스정류장", 1, 700, 22, 1.35, 15, 1500, 0, 250, time(5, 30), time(23, 0), hop_km=30),
    Service(Mode.INTERCITY_BUS, "시외버스터미널", 25, 350, 65, 1.25, 50, 3000, 95, 700, time(6, 0), time(21, 0)),
    Service(Mode.EXPRESS_BUS, "고속버스터미널", 90, 450, 80, 1.2, 40, 4000, 85, 900, time(6, 0), time(23, 0)),
    Service(Mode.TRAIN_HIGH_SPEED, "역", 110, 500, 160, 1.2, 50, 8000, 150, 1000, time(5, 15), time(22, 30)),
    Service(Mode.TRAIN_NORMAL, "역", 30, 500, 70, 1.25, 110, 2600, 50, 1000, time(5, 40), time(22, 0)),
    Service(Mode.FERRY, "여객선터미널", 5, 300, 30, 1.1, 180, 8000, 300, 600, time(7, 0), time(18, 0)),
)
# fmt: on


def _seed(*parts: object) -> int:
    return int(hashlib.sha1("|".join(map(str, parts)).encode()).hexdigest()[:8], 16)


def _key(p: Place) -> str:
    return f"{p.lat:.4f},{p.lng:.4f}"


def _minutes(m: float) -> timedelta:
    return timedelta(minutes=math.ceil(m))


def _walk(a: Place, b: Place, start: datetime, meters: int) -> Leg:
    return Leg(
        mode=Mode.WALK,
        origin=a,
        destination=b,
        depart_at=start,
        arrive_at=start + _minutes(meters / WALK_M_PER_MIN),
        distance_m=meters,
        path=[(a.lat, a.lng), (b.lat, b.lng)],
    )


def _stop(p: Place, toward: Place, svc: Service) -> Place:
    km = distance_km(p, toward)
    f = min(0.3, svc.access_walk_m / 1000 / km) if km else 0.0
    lat, lng = lerp(p, toward, f)
    return Place(name=f"{p.name} {svc.stop_label}", lat=lat, lng=lng, region=p.region)


def _line(svc: Service, a: Place, b: Place, route: int) -> str:
    match svc.mode:
        case Mode.CITY_BUS:
            return f"{100 + route % 900}번"
        case Mode.VILLAGE_BUS:
            return f"마을 {1 + route % 30}"
        case Mode.SUBWAY:
            return f"{1 + route % 9}호선"
        case Mode.TRAIN_HIGH_SPEED:
            return "KTX"
        case Mode.TRAIN_NORMAL:
            return "무궁화호"
        case Mode.EXPRESS_BUS:
            return f"{a.name}→{b.name} 고속"
        case Mode.INTERCITY_BUS:
            return f"{a.name}→{b.name} 시외"
        case _:
            return f"{a.name}→{b.name} 여객선"


def _trip_ref(svc: Service, route: int, dep: datetime) -> str | None:
    if svc.mode not in (Mode.TRAIN_HIGH_SPEED, Mode.TRAIN_NORMAL):
        return None
    slot = (dep.hour * 60 + dep.minute) // svc.headway_min
    prefix = "KTX" if svc.mode is Mode.TRAIN_HIGH_SPEED else "무궁화"
    return f"{prefix} {101 + route % 400 + slot * 2}"


def _fare(svc: Service, ride_km: float) -> int:
    return int(round((svc.base_fare + svc.fare_per_km * ride_km) / 100) * 100)


def _stop_count(mode: Mode, ride_km: float) -> int | None:
    spacing = STOP_SPACING_KM.get(mode)
    return max(1, round(ride_km / spacing)) if spacing else None


def _departures(
    svc: Service, route: int, after: datetime, c: Constraints, count: int
) -> list[datetime]:
    """Next `count` timetable departures at or after `after`, inside service hours and the travel window."""
    headway = timedelta(minutes=svc.headway_min)
    offset = timedelta(minutes=route % svc.headway_min)
    out: list[datetime] = []
    day = after.date()
    for _ in range(SEARCH_DAYS):
        t = datetime.combine(day, svc.first, KST) + offset
        lower = max(after, datetime.combine(day, max(svc.first, c.day_start), KST))
        closes = datetime.combine(day, min(svc.last, c.day_end), KST)
        if t < lower:
            t += headway * math.ceil((lower - t) / headway)
        while t <= closes and len(out) < count:
            out.append(t)
            t += headway
        if len(out) == count:
            break
        day += timedelta(days=1)
    return out


class MockProvider:
    name = "mock"

    def __init__(self, departures_per_service: int = 3) -> None:
        self.departures = departures_per_service

    async def search(self, query: RouteQuery) -> list[Itinerary]:
        o, d, c = query.origin, query.destination, query.constraints
        after = as_kst(query.depart_at)
        km = distance_km(o, d)
        results: list[Itinerary] = []

        walk_m = round(km * 1000 * 1.2)
        if walk_m <= c.max_walk_m:
            results.append(Itinerary(provider=self.name, legs=[_walk(o, d, after, walk_m)]))

        crosses_sea = ("island" in o.tags) != ("island" in d.tags)
        for svc in SERVICES:
            if svc.mode not in c.allowed_modes or not svc.min_km <= km <= svc.max_km:
                continue
            if crosses_sea != (svc.mode is Mode.FERRY):
                continue
            if svc.hop_km and km * svc.detour > svc.hop_km * 1.2:
                results.extend(self._relay(svc, o, d, after, c))
            else:
                results.extend(self._direct(svc, o, d, after, c))
        return results

    def _direct(
        self, svc: Service, o: Place, d: Place, after: datetime, c: Constraints
    ) -> list[Itinerary]:
        board, alight = _stop(o, d, svc), _stop(d, o, svc)
        ride_km = distance_km(board, alight) * svc.detour
        ride = _minutes(ride_km / svc.speed_kmh * 60 + 2)
        walk = _minutes(svc.access_walk_m / WALK_M_PER_MIN)
        buffer = timedelta(minutes=BOARDING_BUFFER_MIN)
        route = _seed(svc.mode, _key(o), _key(d))
        out: list[Itinerary] = []
        for dep in _departures(svc, route, after + walk + buffer, c, self.departures):
            ride_leg = Leg(
                mode=svc.mode,
                line=_line(svc, o, d, route),
                trip_ref=_trip_ref(svc, route, dep),
                origin=board,
                destination=alight,
                depart_at=dep,
                arrive_at=dep + ride,
                distance_m=round(ride_km * 1000),
                fare_krw=_fare(svc, ride_km),
                stop_count=_stop_count(svc.mode, ride_km),
                path=[(board.lat, board.lng), (alight.lat, alight.lng)],
            )
            legs = [
                _walk(o, board, dep - walk - buffer, svc.access_walk_m),
                ride_leg,
                _walk(alight, d, ride_leg.arrive_at + timedelta(minutes=2), svc.access_walk_m),
            ]
            out.append(Itinerary(provider=self.name, legs=legs))
        return out

    def _relay(
        self, svc: Service, o: Place, d: Place, after: datetime, c: Constraints
    ) -> list[Itinerary]:
        """Chain short city-bus hops across municipal borders (시내버스 릴레이)."""
        assert svc.hop_km is not None
        hops = math.ceil(distance_km(o, d) * svc.detour / svc.hop_km)
        stops = [_stop(o, d, svc)]
        for k in range(1, hops):
            lat, lng = lerp(o, d, k / hops)
            stops.append(Place(name=f"{o.name}~{d.name} 환승정류장 {k}", lat=lat, lng=lng))
        stops.append(_stop(d, o, svc))

        gap = timedelta(minutes=max(BOARDING_BUFFER_MIN, c.min_transfer_minutes))
        walk = _minutes(svc.access_walk_m / WALK_M_PER_MIN)
        out: list[Itinerary] = []
        start = after
        for _ in range(RELAY_VARIANTS):
            it = self._relay_once(svc, o, d, stops, start, c, gap)
            if it is None:
                break
            out.append(it)
            # 첫 버스 바로 다음 차를 타는 변형
            start = it.transit_legs[0].depart_at - walk - gap + timedelta(minutes=1)
        return out

    def _relay_once(
        self,
        svc: Service,
        o: Place,
        d: Place,
        stops: list[Place],
        after: datetime,
        c: Constraints,
        gap: timedelta,
    ) -> Itinerary | None:
        walk = _minutes(svc.access_walk_m / WALK_M_PER_MIN)
        ready = after + walk + gap
        deadline = after + timedelta(days=SEARCH_DAYS)
        rides: list[Leg] = []
        for a, b in pairwise(stops):
            route = _seed(svc.mode, _key(a), _key(b))
            hop = replace(svc, headway_min=svc.headway_min + route % 30)
            ride_km = distance_km(a, b) * svc.detour
            ride = _minutes(ride_km / svc.speed_kmh * 60 + 1)
            for _attempt in range(2):
                deps = _departures(hop, route, ready, c, 1)
                if not deps or deps[0] > deadline:
                    return None
                dep = deps[0]
                if dep + ride <= datetime.combine(dep.date(), c.day_end, KST):
                    break
                # 막차가 이동 가능 시간 안에 도착하지 못하면 환승지에서 자고 다음 날 첫차
                ready = datetime.combine(dep.date() + timedelta(days=1), c.day_start, KST)
            else:
                return None
            rides.append(
                Leg(
                    mode=svc.mode,
                    line=_line(hop, a, b, route),
                    origin=a,
                    destination=b,
                    depart_at=dep,
                    arrive_at=dep + ride,
                    distance_m=round(ride_km * 1000),
                    fare_krw=svc.base_fare,
                    stop_count=_stop_count(svc.mode, ride_km),
                    path=[(a.lat, a.lng), (b.lat, b.lng)],
                )
            )
            ready = rides[-1].arrive_at + gap
        legs = [
            _walk(o, stops[0], rides[0].depart_at - walk - gap, svc.access_walk_m),
            *rides,
            _walk(stops[-1], d, rides[-1].arrive_at + timedelta(minutes=2), svc.access_walk_m),
        ]
        return Itinerary(provider=self.name, legs=legs)
