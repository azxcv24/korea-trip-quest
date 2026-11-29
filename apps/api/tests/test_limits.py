"""Input limits and robustness of the public API."""

from datetime import datetime, timedelta

import httpx
import respx
from fastapi.testclient import TestClient
from support import offline_settings

from ktq.cache import Cache
from ktq.domain.constraints import PRESETS_BY_ID
from ktq.domain.models import MAX_WAYPOINTS, Disruption, Mode, ReplanRequest, TripRequest
from ktq.gazetteer import PLACES
from ktq.main import create_app
from ktq.planner.engine import Planner
from ktq.shapes import OsrmRouter, Shaper
from ktq.timeutil import KST

DEPART = datetime(2026, 11, 2, 8, 0, tzinfo=KST)


def client() -> TestClient:
    return TestClient(create_app(offline_settings()))


def trip_json(**overrides: object) -> dict:
    seoul = PLACES["서울"].model_dump()
    body = {
        "start": seoul,
        "end": PLACES["대전"].model_dump(),
        "depart_at": "2026-11-02T08:00:00+09:00",
    }
    return {**body, **overrides}


def test_bad_input_is_rejected_not_crashing() -> None:
    c = client()
    seoul = PLACES["서울"].model_dump()
    too_many = trip_json(waypoints=[seoul] * (MAX_WAYPOINTS + 1))
    assert c.post("/api/plans", json=too_many).status_code == 422
    assert c.post("/api/plans", json=trip_json(stay_minutes=10**10)).status_code == 422
    assert c.post("/api/plans", json=trip_json(depart_at="9999-12-31T23:30:00")).status_code == 422
    raw = '{"legs": [{"mode": "walk", "path": [[Infinity, 0], [37.5, 127.0]]}]}'
    res = c.post("/api/shapes", content=raw, headers={"content-type": "application/json"})
    assert res.status_code == 422


async def test_cancelled_lines_stay_out_after_switching_to_a_backup() -> None:
    from ktq.providers.registry import build_services

    planner = Planner(build_services(offline_settings()).providers)
    req = TripRequest(
        start=PLACES["서울"],
        waypoints=[PLACES["대전"]],
        end=PLACES["부산"],
        optimize_order=False,
        depart_at=DEPART,
        constraints=PRESETS_BY_ID["train_only"].constraints.model_copy(
            update={"allowed_modes": {Mode.TRAIN_HIGH_SPEED}}
        ),
    )
    plan = await planner.build(req)
    replanned = await planner.replan(
        plan,
        ReplanRequest(
            current=PLACES["서울"],
            now=DEPART + timedelta(minutes=5),
            next_segment_index=0,
            disruption=Disruption.CANCELLED,
            exclude_lines=["SRT"],
        ),
    )
    assert replanned.excluded == ["SRT"]
    seg = replanned.segments[0]
    assert seg.backups
    switched = await planner.select_backup(replanned, 0, seg.backups[0].id)
    for s in switched.segments[1:]:
        for it in [s.primary, *s.backups]:
            assert it is not None and "SRT" not in {leg.line for leg in it.transit_legs}


@respx.mock
async def test_osrm_no_route_is_an_answer_not_an_outage() -> None:
    route = respx.get(url__startswith="https://osrm.test").mock(
        return_value=httpx.Response(400, json={"code": "NoRoute", "message": "Impossible route"})
    )
    async with httpx.AsyncClient() as http:
        shaper = Shaper(OsrmRouter(http, Cache(), "https://osrm.test/car", None))
        for i in range(5):
            assert (
                await shaper.shape(Mode.CITY_BUS, [(37.5, 127.0), (37.6 + i / 100, 127.1)]) is None
            )
        assert shaper.available  # 여러 번 "길 없음"이어도 서버를 끄지 않는다
        assert route.call_count == 5
        # 한국 밖 좌표는 외부 서버에 묻지 않는다
        assert await shaper.shape(Mode.CITY_BUS, [(0.0, 0.0), (0.1, 0.1)]) is None
        assert route.call_count == 5
