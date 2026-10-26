from datetime import date, datetime, timedelta
from itertools import pairwise

from ktq.domain.constraints import PRESETS_BY_ID, violations
from ktq.domain.models import (
    Constraints,
    Disruption,
    Mode,
    ReplanRequest,
    SegmentStatus,
    TripRequest,
)
from ktq.geo import distance_km
from ktq.planner.engine import Planner
from ktq.planner.ordering import order_waypoints
from ktq.planner.themes import PLACES
from ktq.providers.base import RouteQuery
from ktq.providers.mock import MockProvider
from ktq.timeutil import KST

DEPART = datetime(2026, 10, 3, 8, 0, tzinfo=KST)


def trip(start: str, end: str, preset: str, *waypoints: str, **kw) -> TripRequest:
    return TripRequest(
        start=PLACES[start],
        end=PLACES[end],
        waypoints=[PLACES[w] for w in waypoints],
        depart_at=kw.pop("depart_at", DEPART),
        constraints=PRESETS_BY_ID[preset].constraints,
        **kw,
    )


async def test_mock_is_deterministic_and_chronological() -> None:
    q = RouteQuery(
        origin=PLACES["서울"],
        destination=PLACES["부산"],
        depart_at=DEPART,
        constraints=Constraints(),
    )
    a, b = await MockProvider().search(q), await MockProvider().search(q)
    assert a and [it.signature() for it in a] == [it.signature() for it in b]
    for it in a:
        for prev, nxt in pairwise(it.legs):
            assert prev.arrive_at <= nxt.depart_at


async def test_train_only_uses_only_trains(planner: Planner) -> None:
    req = trip("서울", "부산", "train_only")
    plan = await planner.build(req)
    seg = plan.segments[0]
    assert seg.primary is not None and seg.backups
    for it in [seg.primary, *seg.backups]:
        assert set(it.modes) <= {Mode.TRAIN_HIGH_SPEED, Mode.TRAIN_NORMAL}
        assert violations(it, req.constraints) == []


async def test_city_bus_only_relays_between_cities(planner: Planner) -> None:
    plan = await planner.build(trip("서울", "춘천", "city_bus_only"))
    it = plan.segments[0].primary
    assert it is not None
    assert it.transfers >= 2
    assert set(it.modes) <= {Mode.CITY_BUS, Mode.VILLAGE_BUS}


async def test_island_needs_ferry_and_bus_only_is_unreachable(planner: Planner) -> None:
    plan = await planner.build(trip("목포", "제주시", "all_transit"))
    assert plan.segments[0].primary is not None
    assert plan.segments[0].primary.modes == [Mode.FERRY]

    plan = await planner.build(trip("목포", "제주시", "city_bus_only"))
    assert plan.segments[0].status is SegmentStatus.UNREACHABLE
    assert plan.warnings


async def test_late_start_waits_until_next_morning(planner: Planner) -> None:
    plan = await planner.build(
        trip("서울", "대전", "all_transit", depart_at=DEPART.replace(hour=23, minute=30))
    )
    seg = plan.segments[0]
    assert seg.primary is not None
    assert seg.overnight_before
    assert seg.primary.depart_at.date() == date(2026, 10, 4)


async def test_replan_excludes_cancelled_train(planner: Planner) -> None:
    plan = await planner.build(trip("서울", "부산", "train_only", "대전"))
    first = plan.segments[0].primary
    assert first is not None
    cancelled = first.transit_legs[0].trip_ref
    assert cancelled

    replanned = await planner.replan(
        plan,
        ReplanRequest(
            current=PLACES["서울"],
            now=DEPART + timedelta(minutes=10),
            next_segment_index=0,
            disruption=Disruption.CANCELLED,
            exclude_lines=[cancelled],
        ),
    )
    assert replanned.version == 2
    assert len(replanned.segments) == 2
    new_first = replanned.segments[0].primary
    assert new_first is not None
    assert cancelled not in {leg.trip_ref for leg in new_first.transit_legs}
    assert replanned.history[-1].disruption is Disruption.CANCELLED


async def test_select_backup_retimes_later_segments(planner: Planner) -> None:
    plan = await planner.build(trip("서울", "부산", "all_transit", "대전"))
    seg0 = plan.segments[0]
    assert seg0.primary is not None and seg0.backups
    backup = seg0.backups[0]

    updated = await planner.select_backup(plan, 0, backup.id)
    assert updated.segments[0].primary is not None
    assert updated.segments[0].primary.id == backup.id
    assert seg0.primary.id in {b.id for b in updated.segments[0].backups}
    later = updated.segments[1].primary
    assert later is not None and later.depart_at >= backup.arrive_at


def test_order_waypoints_is_a_shorter_permutation() -> None:
    start = PLACES["서울"]
    wps = [PLACES[n] for n in ["부산", "춘천", "광주", "강릉", "대전"]]
    ordered = order_waypoints(start, wps, None, round_trip=True)
    assert sorted(p.name for p in ordered) == sorted(p.name for p in wps)

    def length(seq: list) -> float:
        route = [start, *seq, start]
        return sum(distance_km(a, b) for a, b in pairwise(route))

    assert length(ordered) <= length(wps)


def test_backup_for_cancellation_avoids_the_primarys_train() -> None:
    from ktq.domain.models import Itinerary, Leg, Place
    from ktq.planner.engine import pick_backups

    a, b, x = (Place(name=n, lat=37.0 + i, lng=127.0) for i, n in enumerate("ABX"))

    def ride(line: str, trip: str, start: int, end: int, o: Place = a, d: Place = b) -> Leg:
        return Leg(
            mode=Mode.TRAIN_NORMAL,
            line=line,
            trip_ref=trip,
            origin=o,
            destination=d,
            depart_at=DEPART + timedelta(minutes=start),
            arrive_at=DEPART + timedelta(minutes=end),
        )

    primary = Itinerary(provider="t", legs=[ride("무궁화호", "무궁화 1633", 0, 300)])
    # 다른 노선 조합이지만 뒷구간이 주 경로와 같은 열차(1633)라 결행되면 같이 못 탄다
    shares = Itinerary(
        provider="t",
        legs=[
            ride("ITX", "ITX 1001", 0, 100, a, x),
            ride("무궁화호", "무궁화 1633", 120, 300, x, b),
        ],
    )
    independent = Itinerary(provider="t", legs=[ride("ITX-마음", "ITX 1801", 30, 360)])
    later = Itinerary(provider="t", legs=[ride("무궁화호", "무궁화 1635", 180, 480)])

    chosen = pick_backups(primary, [shares, independent, later], 2)
    assert [it.id for it in chosen] == [independent.id, later.id]
