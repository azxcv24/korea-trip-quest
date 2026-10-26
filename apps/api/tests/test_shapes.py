import httpx
import pytest
import respx
from fastapi.testclient import TestClient
from support import offline_settings

from ktq.cache import Cache
from ktq.domain.models import Mode
from ktq.main import create_app
from ktq.providers.registry import build_services
from ktq.shapes import MAX_WAYPOINTS, OsrmRouter, Shaper, simplify

CAR = "https://osrm.test/car"
FOOT = "https://osrm.test/foot"
SEOUL = (37.5547, 126.9707)
CITY_HALL = (37.5663, 126.9779)


def osrm_ok(*lnglat: tuple[float, float]) -> dict:
    return {
        "code": "Ok",
        "routes": [{"geometry": {"type": "LineString", "coordinates": [list(p) for p in lnglat]}}],
    }


@pytest.fixture
async def shaper():
    async with httpx.AsyncClient() as client:
        yield Shaper(OsrmRouter(client, Cache(), CAR, FOOT))


@respx.mock
async def test_walk_follows_footpaths_and_is_cached(shaper: Shaper) -> None:
    route = respx.get(url__startswith=f"{FOOT}/route/v1/foot/").mock(
        return_value=httpx.Response(
            200, json=osrm_ok((126.9707, 37.5547), (126.9700, 37.5620), (126.9779, 37.5663))
        )
    )
    path = await shaper.shape(Mode.WALK, [SEOUL, CITY_HALL])
    assert path == [(37.5547, 126.9707), (37.562, 126.97), (37.5663, 126.9779)]
    assert route.calls.last.request.url.params["geometries"] == "geojson"
    assert await shaper.shape(Mode.WALK, [SEOUL, CITY_HALL]) == path
    assert route.call_count == 1


@respx.mock
async def test_bus_routes_through_its_stops_on_roads(shaper: Shaper) -> None:
    route = respx.get(url__startswith=f"{CAR}/route/v1/driving/").mock(
        return_value=httpx.Response(200, json=osrm_ok((126.97, 37.55), (127.0, 37.6)))
    )
    stops = [(37.5 + i * 0.001, 127.0) for i in range(60)]
    assert await shaper.shape(Mode.INTERCITY_BUS, stops)
    coords = route.calls.last.request.url.path.rsplit("/", 1)[-1]
    assert len(coords.split(";")) == MAX_WAYPOINTS


@respx.mock
async def test_rail_short_walks_and_missing_routes_keep_their_lines(shaper: Shaper) -> None:
    route = respx.get(url__startswith="https://osrm.test").mock(
        return_value=httpx.Response(200, json={"code": "NoRoute", "routes": []})
    )
    assert await shaper.shape(Mode.TRAIN_HIGH_SPEED, [SEOUL, CITY_HALL]) is None
    assert await shaper.shape(Mode.WALK, [SEOUL, (37.5549, 126.9708)]) is None  # 약 25m
    assert route.call_count == 0
    assert await shaper.shape(Mode.CITY_BUS, [SEOUL, CITY_HALL]) is None
    assert await shaper.shape(Mode.CITY_BUS, [SEOUL, CITY_HALL]) is None
    assert route.call_count == 1  # NoRoute도 캐시해서 다시 묻지 않는다


@respx.mock
async def test_failing_server_is_paused(shaper: Shaper) -> None:
    route = respx.get(url__startswith="https://osrm.test").mock(
        return_value=httpx.Response(503, text="down")
    )
    for i in range(5):
        assert await shaper.shape(Mode.CITY_BUS, [SEOUL, (37.6 + i / 100, 127.0)]) is None
    assert route.call_count == 3 and not shaper.available


def test_simplify_drops_collinear_points() -> None:
    line = [(37.0, 127.0 + i * 0.001) for i in range(50)] + [(37.01, 127.05)]
    out = simplify(line)
    assert out[0] == line[0] and out[-1] == line[-1] and len(out) == 3


def test_shapes_endpoint_without_router_keeps_lines() -> None:
    client = TestClient(create_app(offline_settings()))
    res = client.post(
        "/api/shapes",
        json={"legs": [{"mode": "walk", "path": [list(SEOUL), list(CITY_HALL)]}]},
    )
    assert res.status_code == 200
    assert res.json() == {"available": False, "paths": [None]}


async def test_registry_lists_osrm_when_configured() -> None:
    services = build_services(offline_settings(osrm_car_url=CAR))
    assert services.shaper.available
    assert any(s.id == "osrm" and s.role == "shapes" for s in services.sources)
    await services.aclose()
