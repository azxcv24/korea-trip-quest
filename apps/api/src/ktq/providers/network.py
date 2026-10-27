"""Route provider over the curated network (철도·고속/시외버스·여객선·제주 간선버스).

Candidate ride chains come from the time-independent graph; each chain is then fitted to a
timetable (TAGO when configured, synthetic otherwise) to produce concrete itineraries.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta

from ktq.domain.models import Constraints, Itinerary, Leg, Mode, Place, Timing
from ktq.network.graph import Candidate, Link, Network, Transfer
from ktq.network.model import Ride
from ktq.network.timetable import Run, TimetableRouter
from ktq.providers.base import RouteQuery
from ktq.timeutil import KST, as_kst

HOP_LINES = {Mode.CITY_BUS: "시내버스 (노선 미정)", Mode.SUBWAY: "지하철 (노선 미정)"}
HOP_FARE = 1500
RAIL_MODES = {Mode.TRAIN_HIGH_SPEED, Mode.TRAIN_NORMAL}
BOARDING_MIN = {Mode.TRAIN_HIGH_SPEED: 10, Mode.TRAIN_NORMAL: 10, Mode.FERRY: 30}


def _minutes(m: float) -> timedelta:
    return timedelta(minutes=math.ceil(m))


def _in_window(run: Run, c: Constraints) -> bool:
    dep = as_kst(run.depart_at)
    opens = datetime.combine(dep.date(), c.day_start, KST)
    closes = datetime.combine(dep.date(), c.day_end, KST)
    return opens <= dep and as_kst(run.arrive_at) <= closes


def _hop_leg(
    mode: Mode,
    origin: Place,
    destination: Place,
    depart: datetime,
    minutes: float,
    meters: int,
    path: tuple[tuple[float, float], ...] = (),
) -> Leg:
    return Leg(
        mode=mode,
        line=HOP_LINES.get(mode),
        origin=origin,
        destination=destination,
        depart_at=depart,
        arrive_at=depart + _minutes(minutes),
        distance_m=meters,
        fare_krw=None if mode is Mode.WALK else HOP_FARE,
        path=list(path) or [(origin.lat, origin.lng), (destination.lat, destination.lng)],
        timing=Timing.ESTIMATED,
        shaped=bool(path),
    )


class NetworkProvider:
    name = "network"

    def __init__(
        self, network: Network, timetables: TimetableRouter, departures: int = 3, chains: int = 6
    ) -> None:
        self.net = network
        self.timetables = timetables
        self.departures = departures
        self.chains = chains

    async def search(self, query: RouteQuery) -> list[Itinerary]:
        c = query.constraints
        if not c.allowed_modes & self.net.modes:
            return []
        starts = self.net.links(query.origin, c)
        ends = self.net.links(query.destination, c)
        if not starts or not ends:
            return []
        max_rides = 3 if c.max_transfers is None else max(1, min(3, c.max_transfers + 1))
        out: list[Itinerary] = []
        seen: set[tuple[object, ...]] = set()
        for cand in self.net.candidates(starts, ends, c, max_rides, self.chains):
            for variant in range(self.departures):
                it = await self._fit(cand, query, variant)
                if it is None:
                    break
                key = (it.signature(), it.depart_at)
                if key not in seen:
                    seen.add(key)
                    out.append(it)
        return out

    async def _next_run(self, ride: Ride, ready: datetime, c: Constraints, skip: int) -> Run | None:
        """The `skip`-th usable run at or after `ready`, rolling over to tomorrow's first runs
        (overnight at the boarding point) when today has too few left."""
        usable: list[Run] = []
        for offset in (0, 1):
            day = ready.date() + timedelta(days=offset)
            lower = ready if offset == 0 else datetime.combine(day, c.day_start, KST)
            runs = await self.timetables.runs(ride, day)
            usable += [r for r in runs if r.depart_at >= lower and _in_window(r, c)]
            if len(usable) > skip:
                return usable[skip]
        return None

    async def _fit(self, cand: Candidate, q: RouteQuery, variant: int) -> Itinerary | None:
        c = q.constraints
        t = as_kst(q.depart_at)
        legs: list[Leg] = []
        notes: list[str] = []
        access: Link | None = cand.start if cand.start.mode is not None else None
        here = cand.start.node.place()
        prev_transit = access is not None and access.mode is not Mode.WALK
        ready = t + _minutes(access.minutes if access else 0)
        first_ride = True

        for step in cand.steps:
            if isinstance(step, Transfer):
                leg = _hop_leg(
                    step.mode,
                    here,
                    step.destination.place(),
                    ready,
                    step.minutes,
                    step.distance_m,
                    step.path,
                )
                legs.append(leg)
                if step.mode is not Mode.WALK:
                    notes.append(
                        f"{step.origin.name}→{step.destination.name} 시내 이동은 추정입니다"
                    )
                here, ready = leg.destination, leg.arrive_at
                prev_transit = step.mode is not Mode.WALK
                continue

            svc = step.service
            buffer = BOARDING_MIN.get(svc.mode, 5)
            gap = max(buffer, c.min_transfer_minutes) if prev_transit else buffer
            run = await self._next_run(
                step, ready + timedelta(minutes=gap), c, variant if first_ride else 0
            )
            if run is None:
                return None
            if first_ride and access is not None:
                # 첫 차 시각에 맞춰 집을 나선다: 접근 이동은 탑승 여유를 두고 도착하도록 역산
                start = run.depart_at - timedelta(minutes=gap) - _minutes(access.minutes)
                legs.append(
                    _hop_leg(
                        access.mode or Mode.WALK,
                        q.origin,
                        here,
                        start,
                        access.minutes,
                        access.distance_m,
                    )
                )
                if access.mode is not Mode.WALK:
                    notes.append(f"{here.name}까지 시내 이동은 추정입니다")
            board, alight = self.net.nodes[step.board], self.net.nodes[step.alight]
            legs.append(
                Leg(
                    mode=run.mode or svc.mode,
                    line=run.line,
                    trip_ref=run.trip_ref,
                    origin=board.place(),
                    destination=alight.place(),
                    depart_at=run.depart_at,
                    arrive_at=run.arrive_at,
                    distance_m=round(self.net.ride_km(step) * 1000),
                    fare_krw=run.fare_krw,
                    # 철도는 정차역 목록이 실제 정차 패턴이지만 버스는 주요 정류장만 알고 있다
                    stop_count=step.j - step.i if svc.mode in RAIL_MODES else None,
                    path=self.net.ride_path(step),
                    shaped=self.net.ride_shaped(step),
                    timing=run.timing,
                )
            )
            if run.note and run.note not in notes:
                notes.append(run.note)
            here, ready, prev_transit, first_ride = alight.place(), run.arrive_at, True, False

        end = cand.end
        if end.mode is not None:
            legs.append(
                _hop_leg(
                    end.mode,
                    here,
                    q.destination,
                    ready + timedelta(minutes=2),
                    end.minutes,
                    end.distance_m,
                )
            )
            if end.mode is not Mode.WALK:
                notes.append(f"{here.name}에서 목적지까지 시내 이동은 추정입니다")
        return Itinerary(provider=self.name, legs=legs, notes=notes)
