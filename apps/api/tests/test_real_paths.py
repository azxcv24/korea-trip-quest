"""Rides, walking transfers and their distances follow real OpenStreetMap geometry."""

from datetime import datetime

import pytest

from ktq.domain.constraints import PRESETS_BY_ID
from ktq.domain.models import Mode
from ktq.gazetteer import PLACES
from ktq.network.graph import Network, build_network
from ktq.network.model import Ride
from ktq.network.paths import RealPaths
from ktq.network.timetable import SyntheticTimetable, TimetableRouter
from ktq.providers.base import RouteQuery
from ktq.providers.network import NetworkProvider
from ktq.timeutil import KST

DEPART = datetime(2026, 11, 2, 8, 0, tzinfo=KST)


@pytest.fixture(scope="module")
def net() -> Network:
    return build_network()


def ride(net: Network, service_id: str, board: str, alight: str) -> Ride:
    s = next(s for s in net.services if s.id == service_id)
    return Ride(s, s.stops.index(board), s.stops.index(alight))


def test_real_path_lookup_works_in_both_directions() -> None:
    paths = RealPaths({"walk": {"a|b": {"km": 1.2, "path": [[1, 2], [3, 4]]}}})
    assert paths.get("walk", "a", "b").path == ((1, 2), (3, 4))
    assert paths.get("walk", "b", "a").path == ((3, 4), (1, 2))
    assert paths.get("rail", "a", "b") is None


def test_ktx_follows_the_track(net: Network) -> None:
    r = ride(net, "ktx-gyeongbu:down", "rail:서울", "rail:부산")
    assert net.ride_shaped(r)
    assert 380 <= net.ride_km(r) <= 440  # 경부고속선 서울–부산 약 417km
    path = net.ride_path(r)
    assert len(path) > 100
    assert path[0] == pytest.approx(
        (net.nodes["rail:서울"].lat, net.nodes["rail:서울"].lng), abs=0.02
    )
    assert path[-1] == pytest.approx(
        (net.nodes["rail:부산"].lat, net.nodes["rail:부산"].lng), abs=0.02
    )


def test_buses_follow_roads(net: Network) -> None:
    r = ride(net, "jeju-202:down", "stop:제주버스터미널", "stop:서귀포")
    assert net.ride_shaped(r) and len(net.ride_path(r)) > 50


async def test_ferry_transfer_walks_the_real_streets(net: Network) -> None:
    provider = NetworkProvider(net, TimetableRouter(SyntheticTimetable(net)))
    its = await provider.search(
        RouteQuery(
            origin=PLACES["서울"],
            destination=PLACES["제주시"],
            depart_at=DEPART,
            constraints=PRESETS_BY_ID["all_transit"].constraints,
        )
    )
    walk = next(
        leg
        for it in its
        for leg in it.legs
        if leg.mode is Mode.WALK and leg.destination.name.startswith("목포항")
    )
    assert walk.shaped and len(walk.path) > 2
    assert 800 <= walk.distance_m <= 2500


def test_too_long_real_walk_is_not_offered_as_walking(net: Network) -> None:
    c = PRESETS_BY_ID["train_only"].constraints.model_copy(update={"max_walk_m": 500})
    for t in net.transfers("rail:목포", c):
        if t.destination.id == "port:목포":
            assert t.mode is not Mode.WALK
