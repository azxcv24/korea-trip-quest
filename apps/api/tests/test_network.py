from datetime import datetime
from itertools import pairwise

import pytest

from ktq.domain.constraints import PRESETS_BY_ID, violations
from ktq.domain.models import Constraints, Mode, Place, SegmentStatus, Timing, TripRequest
from ktq.gazetteer import PLACES
from ktq.network.graph import Network, build_network
from ktq.network.model import Ride
from ktq.network.regions import same_metro_area
from ktq.network.timetable import SyntheticTimetable, TimetableRouter
from ktq.planner.engine import Planner
from ktq.planner.themes import THEMES
from ktq.providers.base import RouteQuery
from ktq.providers.mock import MockProvider
from ktq.providers.network import NetworkProvider
from ktq.timeutil import KST

DEPART = datetime(2026, 11, 2, 8, 0, tzinfo=KST)


@pytest.fixture(scope="module")
def net() -> Network:
    return build_network()


@pytest.fixture
def provider(net: Network) -> NetworkProvider:
    return NetworkProvider(net, TimetableRouter(SyntheticTimetable(net)))


def query(a: str, b: str, preset: str) -> RouteQuery:
    return RouteQuery(
        origin=PLACES[a],
        destination=PLACES[b],
        depart_at=DEPART,
        constraints=PRESETS_BY_ID[preset].constraints,
    )


def test_every_mainland_city_has_a_terminal_or_station(net: Network) -> None:
    for name, place in PLACES.items():
        assert net.by_city.get(name), f"{name} has no station, terminal or stop"
        if "island" not in place.tags:
            assert any(n.kind == "bus" for n in net.by_city[name]), name


async def test_train_routes_follow_real_lines(provider: NetworkProvider) -> None:
    # 강릉→안동은 영동선(무궁화)으로 직통: KTX 강릉선으로 서울까지 돌아가지 않는다
    its = await provider.search(query("강릉", "안동", "slow_train"))
    assert its
    best = min(its, key=lambda it: it.arrive_at)
    assert set(best.modes) == {Mode.TRAIN_NORMAL}
    names = [leg.origin.name for leg in best.transit_legs]
    assert names[0] == "강릉역"
    assert best.transit_legs[-1].destination.name == "안동역"
    assert all(it.timing is Timing.SYNTHETIC for it in its)


async def test_seoul_to_jeju_takes_train_then_ferry(provider: NetworkProvider) -> None:
    its = await provider.search(query("서울", "제주시", "all_transit"))
    assert its
    for it in its:
        assert it.modes[-1] is Mode.FERRY
        assert it.transit_legs[-1].destination.name.startswith("제주항")
        for prev, nxt in pairwise(it.legs):
            assert prev.arrive_at <= nxt.depart_at


async def test_jeju_city_bus_uses_trunk_lines(provider: NetworkProvider) -> None:
    its = await provider.search(query("제주시", "애월", "city_bus_only"))
    assert its and {leg.line for it in its for leg in it.transit_legs} == {"202번"}


async def test_rides_never_double_back_or_overshoot(net: Network) -> None:
    c = PRESETS_BY_ID["slow_train"].constraints
    starts, ends = net.links(PLACES["안동"], c), net.links(PLACES["경주"], c)
    for cand in net.candidates(starts, ends, c):
        seen: set[str] = {cand.start.node.id}
        for ride in cand.rides:
            passed = ride.service.stops[ride.i + 1 : ride.j + 1]
            assert not seen & set(passed), cand
            seen |= set(passed)


def test_city_trips_board_near_the_centre_once_per_train(net: Network) -> None:
    c = PRESETS_BY_ID["train_only"].constraints
    cands = net.candidates(net.links(PLACES["서울"], c), net.links(PLACES["춘천"], c), c)
    itx = [cand for cand in cands if cand.rides[0].service.line_id == "itx-gyeongchun"]
    assert len(itx) == 1  # 용산·청량리·상봉에서 각각 타는 같은 열차는 하나로 친다
    assert itx[0].rides[0].board in {"rail:용산", "rail:청량리"}


async def test_itineraries_satisfy_constraints(provider: NetworkProvider) -> None:
    for a, b, preset in [("서울", "부산", "train_only"), ("강릉", "삼척", "bus_only")]:
        q = query(a, b, preset)
        its = await provider.search(q)
        assert its, (a, b)
        assert any(not violations(it, q.constraints) for it in its)


async def test_place_off_the_network_walks_or_rides_to_a_station(
    provider: NetworkProvider,
) -> None:
    market = Place(name="남대문시장", lat=37.5591, lng=126.9776)  # 서울역에서 약 0.8km
    q = RouteQuery(
        origin=market,
        destination=PLACES["대전"],
        depart_at=DEPART,
        constraints=PRESETS_BY_ID["train_only"].constraints,  # 도보 3km까지
    )
    its = await provider.search(q)
    assert its
    first = its[0].legs[0]
    assert first.mode is Mode.WALK and first.origin.name == "남대문시장"
    assert first.arrive_at <= its[0].transit_legs[0].depart_at


async def test_late_arrival_rolls_to_next_morning(provider: NetworkProvider) -> None:
    q = query("서울", "대전", "train_only").model_copy(
        update={"depart_at": DEPART.replace(hour=21, minute=55)}
    )
    its = await provider.search(q)
    assert its and its[0].depart_at.date() > DEPART.date()


async def test_synthetic_timetable_is_deterministic(net: Network) -> None:
    ride = Ride(next(s for s in net.services if s.id == "ktx-gyeongbu:down"), 0, 9)
    tt = SyntheticTimetable(net)
    a, b = await tt.runs(ride, DEPART.date()), await tt.runs(ride, DEPART.date())
    assert a == b and len(a) > 20
    assert all(r.arrive_at > r.depart_at for r in a)
    assert [r.depart_at for r in a] == sorted(r.depart_at for r in a)


def test_mock_subways_only_where_urban_rail_exists() -> None:
    assert same_metro_area((37.55, 126.97), (37.26, 127.03))  # 서울–수원
    assert not same_metro_area((38.38, 128.47), (38.21, 128.59))  # 고성–속초


async def test_mock_skips_jeju_buses_covered_by_the_network(net: Network) -> None:
    mock = MockProvider(covered=net.covers)
    q = query("제주시", "애월", "city_bus_only")
    assert not [it for it in await mock.search(q) if it.transit_legs]


@pytest.mark.parametrize("theme", THEMES, ids=lambda t: t.id)
async def test_every_theme_is_plannable(planner: Planner, theme) -> None:
    first, *rest = theme.places
    req = TripRequest(
        start=first,
        end=None if theme.round_trip else rest[-1],
        round_trip=theme.round_trip,
        waypoints=rest if theme.round_trip else rest[:-1],
        optimize_order=False,
        depart_at=DEPART,
        constraints=PRESETS_BY_ID[theme.preset_id].constraints,
    )
    plan = await planner.build(req)
    assert all(s.status is SegmentStatus.PLANNED for s in plan.segments), plan.warnings
    for seg in plan.segments:
        assert seg.primary is not None
        assert not violations(seg.primary, req.constraints)


async def test_no_subway_outside_metro_areas(planner: Planner) -> None:
    plan = await planner.build(
        TripRequest(
            start=PLACES["고성"],
            end=PLACES["속초"],
            depart_at=DEPART,
            constraints=Constraints(),
        )
    )
    for seg in plan.segments:
        for it in [seg.primary, *seg.backups]:
            assert it is not None and Mode.SUBWAY not in it.modes
