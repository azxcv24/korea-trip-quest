"""Plan construction, backup selection and replanning."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Collection
from datetime import datetime, timedelta
from itertools import pairwise

from ktq.domain.constraints import violations
from ktq.domain.models import (
    Constraints,
    Itinerary,
    Leg,
    Place,
    Plan,
    ReplanRecord,
    ReplanRequest,
    Segment,
    SegmentStatus,
    Timing,
    TripRequest,
)
from ktq.planner.ordering import order_waypoints
from ktq.providers.base import RouteProvider, RouteQuery
from ktq.timeutil import KST, as_kst, next_window_start

log = logging.getLogger(__name__)


class PlanningError(ValueError):
    pass


def run_keys(leg: Leg) -> set[str]:
    """Ways to mark a leg unusable: the whole line (운휴), a trip number, or one run ("750번@08:26")."""
    keys = {k for k in (leg.line, leg.trip_ref) if k}
    if leg.line:
        keys.add(f"{leg.line}@{as_kst(leg.depart_at):%H:%M}")
    return keys


# 같은 조건이면 실제 시간표를 고른다 (모의 시각은 실제와 다를 수 있다)
TIMING_PENALTY_MIN = {Timing.SCHEDULED: 0.0, Timing.ESTIMATED: 5.0, Timing.SYNTHETIC: 15.0}


def score(it: Itinerary, earliest: datetime) -> float:
    """Lower is better: minutes until arrival plus penalties approximating traveller effort."""
    minutes = (it.arrive_at - earliest).total_seconds() / 60
    effort = 12 * it.transfers + it.walk_m / 80 + (it.fare_krw or 0) / 1500
    return minutes + effort + TIMING_PENALTY_MIN[it.timing]


def trip_keys(it: Itinerary) -> set[str]:
    """The physical runs an itinerary rides: train numbers, or "노선@출발시각" for buses."""
    return {
        leg.trip_ref or f"{leg.line}@{as_kst(leg.depart_at):%H:%M}"
        for leg in it.transit_legs
        if leg.trip_ref or leg.line
    }


def pick_backups(primary: Itinerary, ranked: list[Itinerary], n: int) -> list[Itinerary]:
    """Choose backups that cover different failure modes rather than just the next-best scores.

    First a different line/mode combination that shares no run with the primary (the primary's
    train is cancelled or full), then the same combination's next departure (the primary was
    missed), then whatever scores best.
    """
    if n <= 0:
        return []
    sig = primary.signature()
    runs = trip_keys(primary)
    others = [it for it in ranked if it.signature() != sig]
    different = next((it for it in others if not trip_keys(it) & runs), None) or next(
        iter(others), None
    )
    later = next(
        (it for it in ranked if it.signature() == sig and it.depart_at > primary.depart_at), None
    )
    chosen: list[Itinerary] = []
    for it in (different, later, *ranked):
        if it is not None and all(it.id != c.id for c in chosen):
            chosen.append(it)
        if len(chosen) == n:
            break
    return chosen


class Planner:
    def __init__(self, providers: list[RouteProvider]) -> None:
        if not providers:
            raise ValueError("at least one route provider is required")
        self.providers = providers

    async def build(self, req: TripRequest) -> Plan:
        stops = await self._resolve_stops(req)
        segments = await self._plan_route(stops, as_kst(req.depart_at), req, 0, frozenset())
        return Plan(created_at=datetime.now(KST), request=req, segments=segments)

    async def replan(self, plan: Plan, r: ReplanRequest) -> Plan:
        """Rebuild everything from the traveller's current position after a disruption."""
        if r.next_segment_index > len(plan.segments):
            raise PlanningError("next_segment_index가 구간 수를 넘습니다")
        done = [
            s.model_copy(update={"status": SegmentStatus.DONE})
            for s in plan.segments[: r.next_segment_index]
        ]
        skip = set(r.skip_waypoints)
        remaining = [
            s.destination
            for s in plan.segments[r.next_segment_index :]
            if s.destination.name not in skip
        ]
        req = plan.request.model_copy(
            update={"constraints": r.constraints or plan.request.constraints}
        )
        excluded = list(dict.fromkeys([*plan.excluded, *r.exclude_lines]))
        rebuilt = await self._plan_route(
            [r.current, *remaining], as_kst(r.now), req, len(done), frozenset(excluded)
        )
        record = ReplanRecord(
            version=plan.version + 1,
            at=as_kst(r.now),
            disruption=r.disruption,
            from_segment=r.next_segment_index,
            note=r.note,
        )
        return plan.model_copy(
            update={
                "version": plan.version + 1,
                "request": req,
                "segments": done + rebuilt,
                "history": [*plan.history, record],
                "excluded": excluded,
            }
        )

    async def select_backup(self, plan: Plan, index: int, itinerary_id: str) -> Plan:
        """Promote a backup to primary and re-time every later segment around it."""
        if not 0 <= index < len(plan.segments):
            raise PlanningError("구간 번호가 올바르지 않습니다")
        seg = plan.segments[index]
        chosen = next((b for b in seg.backups if b.id == itinerary_id), None)
        if chosen is None:
            raise PlanningError("해당 백업 경로가 없습니다")
        backups = [b for b in seg.backups if b.id != itinerary_id]
        if seg.primary is not None:
            backups.insert(0, seg.primary)
        overnight = as_kst(chosen.depart_at).date() > as_kst(seg.earliest_depart_at).date()
        promoted = seg.model_copy(
            update={
                "primary": chosen,
                "backups": backups,
                "status": SegmentStatus.PLANNED,
                "overnight_before": overnight,
                "notes": _segment_notes(seg.origin, chosen, overnight),
            }
        )
        ready = chosen.arrive_at + timedelta(minutes=plan.request.stay_minutes)
        later_stops = [seg.destination, *(s.destination for s in plan.segments[index + 1 :])]
        tail = await self._plan_route(
            later_stops, ready, plan.request, index + 1, frozenset(plan.excluded)
        )
        return plan.model_copy(
            update={
                "version": plan.version + 1,
                "segments": [*plan.segments[:index], promoted, *tail],
            }
        )

    async def search(
        self,
        origin: Place,
        destination: Place,
        depart_at: datetime,
        c: Constraints,
        exclude: Collection[str] = (),
    ) -> list[Itinerary]:
        """Query every provider, keep only constraint-satisfying itineraries, best first."""
        query = RouteQuery(
            origin=origin, destination=destination, depart_at=depart_at, constraints=c
        )
        results = await asyncio.gather(
            *(p.search(query) for p in self.providers), return_exceptions=True
        )
        candidates: list[Itinerary] = []
        for provider, result in zip(self.providers, results, strict=True):
            if isinstance(result, BaseException):
                log.warning("provider %s failed: %r", provider.name, result)
                continue
            candidates.extend(result)

        seen: set[tuple[object, ...]] = set()
        valid: list[Itinerary] = []
        for it in candidates:
            if it.depart_at < depart_at - timedelta(minutes=1):
                continue
            if exclude and any(key in exclude for leg in it.transit_legs for key in run_keys(leg)):
                continue
            if violations(it, c):
                continue
            key = (it.signature(), it.depart_at.replace(second=0, microsecond=0))
            if key in seen:
                continue
            seen.add(key)
            valid.append(it)
        valid.sort(key=lambda it: score(it, depart_at))
        return valid

    async def _resolve_stops(self, req: TripRequest) -> list[Place]:
        end = req.start if req.round_trip else req.end
        waypoints = list(req.waypoints)
        if req.optimize_order and len(waypoints) > 1:
            waypoints = await asyncio.to_thread(
                order_waypoints, req.start, waypoints, end, req.round_trip
            )
        stops = [req.start, *waypoints, *([end] if end is not None else [])]
        if len(stops) < 2:
            raise PlanningError("출발지 외에 경유지나 도착지가 하나 이상 필요합니다")
        return stops

    async def _plan_route(
        self,
        stops: list[Place],
        ready_at: datetime,
        req: TripRequest,
        first_index: int,
        exclude: Collection[str],
    ) -> list[Segment]:
        segments: list[Segment] = []
        for offset, (origin, destination) in enumerate(pairwise(stops)):
            seg = await self._plan_segment(
                first_index + offset, origin, destination, ready_at, req, exclude
            )
            segments.append(seg)
            if seg.primary is not None:
                ready_at = seg.primary.arrive_at + timedelta(minutes=req.stay_minutes)
        return segments

    async def _plan_segment(
        self,
        index: int,
        origin: Place,
        destination: Place,
        ready_at: datetime,
        req: TripRequest,
        exclude: Collection[str],
    ) -> Segment:
        c = req.constraints
        earliest = next_window_start(ready_at, c.day_start, c.day_end)
        options = await self.search(origin, destination, earliest, c, exclude)
        if not options:
            # 오늘 남은 편이 없거나 모두 제약에 걸리면 다음 날 이동 시작 시각으로 한 번 더
            tomorrow = datetime.combine(earliest.date() + timedelta(days=1), c.day_start, KST)
            options = await self.search(origin, destination, tomorrow, c, exclude)

        seg = Segment(
            index=index, origin=origin, destination=destination, earliest_depart_at=earliest
        )
        if not options:
            seg.status = SegmentStatus.UNREACHABLE
            seg.notes.append(
                "허용된 이동수단으로는 경로를 찾지 못했습니다. 제약을 완화하거나 경유지를 바꿔 보세요."
            )
            return seg

        seg.primary = options[0]
        seg.backups = pick_backups(seg.primary, options[1:], req.backups_per_segment)
        seg.overnight_before = as_kst(seg.primary.depart_at).date() > as_kst(ready_at).date()
        seg.notes = _segment_notes(origin, seg.primary, seg.overnight_before)
        return seg


def _segment_notes(origin: Place, primary: Itinerary, overnight_before: bool) -> list[str]:
    notes = []
    if overnight_before:
        notes.append(f"{origin.name}에서 숙박 후 다음 날 출발")
    if primary.overnights:
        notes.append(f"이동 중 {primary.overnights}박 필요 (환승지 숙박)")
    return notes
