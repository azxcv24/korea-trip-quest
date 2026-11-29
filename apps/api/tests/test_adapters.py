"""Upstream adapters against recorded-shape fixtures (공식 문서 형식). No network access."""

from datetime import date, datetime, timedelta

import httpx
import pytest
import respx
from support import offline_settings

from ktq.cache import Cache
from ktq.domain.constraints import PRESETS_BY_ID
from ktq.domain.models import Mode, Place, Timing
from ktq.gazetteer import PLACES
from ktq.network.graph import Network, build_network
from ktq.network.model import Ride
from ktq.network.timetable import SyntheticTimetable, TimetableRouter
from ktq.places import PlaceSearch
from ktq.providers.base import RouteQuery
from ktq.providers.http import UpstreamError
from ktq.providers.kakao import KEYWORD_URL, KakaoLocal, region_of
from ktq.providers.network import NetworkProvider
from ktq.providers.odsay import SEARCH_URL, OdsayProvider
from ktq.providers.registry import build_services
from ktq.providers.tago import BASE_URL, TagoClient, TagoTimetable, normalize, parse_tago_time
from ktq.providers.tmap import ROUTES_URL, TmapProvider
from ktq.timeutil import KST

DEPART = datetime(2026, 11, 2, 8, 0, tzinfo=KST)


@pytest.fixture(scope="module")
def net() -> Network:
    return build_network()


@pytest.fixture
async def client():
    async with httpx.AsyncClient() as c:
        yield c


def tago_ok(items: object, total: int | None = None) -> dict:
    count = total if total is not None else (len(items) if isinstance(items, list) else 1)
    return {
        "response": {
            "header": {"resultCode": "00", "resultMsg": "NORMAL SERVICE."},
            "body": {
                "items": {"item": items} if items else "",
                "numOfRows": 500,
                "pageNo": 1,
                "totalCount": count if items else 0,
            },
        }
    }


# --- Kakao Local --------------------------------------------------------------------------------
KAKAO_DOCS = {
    "documents": [
        {
            "address_name": "강원특별자치도 강릉시 교동 117",
            "category_group_code": "",
            "place_name": "강릉역",
            "road_address_name": "강원특별자치도 강릉시 용지로 176",
            "x": "128.8999",
            "y": "37.7643",
        },
        {
            "address_name": "제주특별자치도 제주시 한림읍 협재리 2497-1",
            "category_group_code": "AT4",
            "place_name": "협재해수욕장",
            "x": "126.2394",
            "y": "33.3940",
        },
        {"place_name": "좌표 없음"},
    ],
    "meta": {"total_count": 3, "is_end": True},
}


@respx.mock
async def test_kakao_keyword_search_maps_documents(client: httpx.AsyncClient) -> None:
    route = respx.get(KEYWORD_URL).mock(return_value=httpx.Response(200, json=KAKAO_DOCS))
    places = await KakaoLocal(client, "rest-key").search("강릉", size=30)
    req = route.calls.last.request
    assert req.headers["Authorization"] == "KakaoAK rest-key"
    assert req.url.params["size"] == "15"
    assert [p.name for p in places] == ["강릉역", "협재해수욕장"]
    assert places[0].region == "강원 강릉시" and places[0].lat == pytest.approx(37.7643)
    assert "island" in places[1].tags and "AT4" in places[1].tags


@respx.mock
async def test_kakao_auth_error_falls_back_to_gazetteer(client: httpx.AsyncClient) -> None:
    respx.get(KEYWORD_URL).mock(
        return_value=httpx.Response(401, json={"errorType": "AccessDeniedError", "message": "x"})
    )
    with pytest.raises(UpstreamError, match="인증"):
        await KakaoLocal(client, "bad").search("강릉")
    places = await PlaceSearch(KakaoLocal(client, "bad")).search("강릉")
    assert [p.name for p in places] == ["강릉"]


@respx.mock
async def test_place_search_puts_gazetteer_cities_first(client: httpx.AsyncClient) -> None:
    respx.get(KEYWORD_URL).mock(return_value=httpx.Response(200, json=KAKAO_DOCS))
    places = await PlaceSearch(KakaoLocal(client, "k")).search("강릉")
    assert [p.name for p in places][:2] == ["강릉", "강릉역"]
    assert "city" in places[0].tags


def test_region_of_shortens_provinces() -> None:
    assert region_of("서울특별시 중구 세종대로 110") == "서울 중구"
    assert region_of("전북특별자치도 전주시 완산구") == "전북 전주시"
    assert region_of("") is None


# --- TAGO --------------------------------------------------------------------------------------
TRAINS_SEOUL_BUSAN = [
    {
        "adultcharge": 59800,
        "arrplacename": "부산",
        "arrplandtime": 20261102110800,
        "depplacename": "서울",
        "depplandtime": 20261102083000,
        "traingradename": "KTX",
        "trainno": 15,
    },
    {
        "adultcharge": 28600,
        "arrplacename": "부산",
        "arrplandtime": "20261102143500",
        "depplacename": "서울",
        "depplandtime": "20261102090200",
        "traingradename": "무궁화호",
        "trainno": 1203,
    },
]


def tago_handler(
    trains: dict[tuple[str, str, str], list] | None = None,
    suburbs: dict[tuple[str, str, str], list] | None = None,
):
    stations = {
        11: [
            {"nodeid": "NAT010000", "nodename": "서울"},
            {"nodeid": "NAT010032", "nodename": "용산"},
            {"nodeid": "NAT010415", "nodename": "영등포"},
        ],
        21: [
            {"nodeid": "NAT014445", "nodename": "부산"},
            {"nodeid": "NAT014281", "nodename": "구포"},
        ],
        25: {"nodeid": "NAT011668", "nodename": "대전"},  # 한 건이면 list가 아니라 객체로 온다
    }

    def handle(request: httpx.Request) -> httpx.Response:
        p = request.url.params
        op = request.url.path.rsplit("/", 1)[-1]
        if op == "getCtyCodeList":
            body = tago_ok([{"citycode": k, "cityname": str(k)} for k in stations])
        elif op == "getCtyAcctoTrainSttnList":
            body = tago_ok(stations.get(int(p["cityCode"]), []))
        elif op == "getStrtpntAlocFndTrainInfo":
            key = (p["depPlaceId"], p["arrPlaceId"], p["depPlandTime"])
            body = tago_ok((trains or {}).get(key, []))
        elif op == "getSuberbsBusTrminlList":
            body = tago_ok(
                [
                    {"terminalId": "NAI2510101", "terminalNm": "강릉시외버스터미널"},
                    {"terminalId": "NAI3714401", "terminalNm": "안동"},
                ]
            )
        elif op == "getStrtpntAlocFndSuberbsBusInfo":
            key = (p["depTerminalId"], p["arrTerminalId"], p["depPlandTime"])
            body = tago_ok((suburbs or {}).get(key, []))
        else:
            body = tago_ok([])
        return httpx.Response(200, json=body)

    return handle


@respx.mock
async def test_tago_trains_become_scheduled_itineraries(
    client: httpx.AsyncClient, net: Network
) -> None:
    respx.get(url__startswith=BASE_URL).mock(
        side_effect=tago_handler(
            {
                ("NAT010000", "NAT014445", "20261102"): TRAINS_SEOUL_BUSAN,
            }
        )
    )
    tago = TagoClient(client, "key", Cache())
    provider = NetworkProvider(
        net,
        TimetableRouter(SyntheticTimetable(net), [TagoTimetable(tago, net, today=DEPART.date())]),
    )
    q = RouteQuery(
        origin=PLACES["서울"],
        destination=PLACES["부산"],
        depart_at=DEPART,
        constraints=PRESETS_BY_ID["train_only"].constraints,
    )
    its = await provider.search(q)
    scheduled = [it for it in its if it.timing is Timing.SCHEDULED]
    ktx = next(it for it in scheduled if it.transit_legs[0].trip_ref == "KTX 15")
    leg = ktx.transit_legs[0]
    assert leg.mode is Mode.TRAIN_HIGH_SPEED and leg.fare_krw == 59800
    assert leg.depart_at == datetime(2026, 11, 2, 8, 30, tzinfo=KST)
    # SRT(수서)는 TAGO에 없어서 합성 시간표로 남고, 화면에 '모의'로 표시된다
    assert any(it.timing is Timing.SYNTHETIC for it in its)

    slow_q = q.model_copy(update={"constraints": PRESETS_BY_ID["slow_train"].constraints})
    slow = [it for it in await provider.search(slow_q) if it.timing is Timing.SCHEDULED]
    assert [it.transit_legs[0].trip_ref for it in slow] == ["무궁화호 1203"]
    assert slow[0].transit_legs[0].mode is Mode.TRAIN_NORMAL


@respx.mock
async def test_tago_bus_future_day_uses_todays_timetable(
    client: httpx.AsyncClient, net: Network
) -> None:
    today = date(2026, 10, 26)
    run = {
        "depPlandTime": 202610260830,
        "arrPlandTime": 202610261110,
        "charge": 18900,
        "gradeNm": "일반",
    }
    respx.get(url__startswith=BASE_URL).mock(
        side_effect=tago_handler(suburbs={("NAI2510101", "NAI3714401", "20261026"): [run]})
    )
    ride = next(
        r
        for r in net.rides_from["bus:강릉"]
        if r.alight == "bus:안동" and r.service.mode is Mode.INTERCITY_BUS
    )
    tt = TagoTimetable(TagoClient(client, "key", Cache()), net, today=today)
    runs = await tt.runs(ride, date(2026, 11, 2))
    assert runs is not None and len(runs) == 1
    assert runs[0].depart_at == datetime(2026, 11, 2, 8, 30, tzinfo=KST)
    assert runs[0].timing is Timing.ESTIMATED and runs[0].note
    assert runs[0].fare_krw == 18900 and runs[0].line.endswith("(일반)")


@respx.mock
async def test_tago_unknown_station_defers_to_synthetic(
    client: httpx.AsyncClient, net: Network
) -> None:
    respx.get(url__startswith=BASE_URL).mock(side_effect=tago_handler())
    ride = next(r for r in net.rides_from["rail:수서"] if r.alight == "rail:부산")
    assert (
        await TagoTimetable(TagoClient(client, "key", Cache()), net).runs(ride, DEPART.date())
        is None
    )


@respx.mock
async def test_tago_errors_and_key_handling(client: httpx.AsyncClient) -> None:
    route = respx.get(url__startswith=BASE_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "response": {
                    "header": {"resultCode": "30", "resultMsg": "SERVICE KEY IS NOT REGISTERED"}
                }
            },
        )
    )
    tago = TagoClient(client, "abc%2Bdef%3D%3D", Cache())  # 포털의 Encoding 키를 넣은 경우
    with pytest.raises(UpstreamError, match="30"):
        await tago.trains("A", "B", DEPART.date())
    assert route.calls.last.request.url.params["serviceKey"] == "abc+def=="

    respx.get(url__startswith=BASE_URL).mock(
        return_value=httpx.Response(
            200,
            text="<OpenAPI_ServiceResponse><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></OpenAPI_ServiceResponse>",
        )
    )
    with pytest.raises(UpstreamError, match="SERVICE_KEY"):
        await TagoClient(client, "k", Cache()).trains("A", "B", DEPART.date())


@respx.mock
async def test_tago_results_are_cached(client: httpx.AsyncClient) -> None:
    route = respx.get(url__startswith=BASE_URL).mock(
        return_value=httpx.Response(200, json=tago_ok(TRAINS_SEOUL_BUSAN))
    )
    tago = TagoClient(client, "k", Cache())
    a = await tago.trains("NAT010000", "NAT014445", DEPART.date())
    b = await tago.trains("NAT010000", "NAT014445", DEPART.date())
    assert a == b and route.call_count == 1


async def test_router_falls_back_to_synthetic_on_upstream_error(net: Network) -> None:
    class Broken:
        name = "broken"

        async def runs(self, ride: Ride, day: date):
            raise UpstreamError("broken", "quota")

    router = TimetableRouter(SyntheticTimetable(net), [Broken()])
    ride = Ride(next(s for s in net.services if s.id == "ktx-gyeongbu:down"), 0, 4)
    runs = await router.runs(ride, DEPART.date())
    assert runs and all(r.timing is Timing.SYNTHETIC for r in runs)


def test_tago_helpers() -> None:
    assert normalize("김천(구미)역") == "김천구미"
    assert normalize("광주(유·스퀘어)") == "광주유스퀘어"
    assert parse_tago_time(202611020830) == datetime(2026, 11, 2, 8, 30, tzinfo=KST)
    with pytest.raises(ValueError):
        parse_tago_time("0830")


# --- ODsay -------------------------------------------------------------------------------------
SEOUL_STATION = Place(name="서울역", lat=37.5547, lng=126.9707)
GANGNAM = Place(name="강남역", lat=37.4979, lng=127.0276)
ODSAY_PATHS = {
    "result": {
        "searchType": 0,
        "path": [
            {
                "pathType": 3,
                "info": {"totalTime": 38, "payment": 1500, "busTransitCount": 1},
                "subPath": [
                    {"trafficType": 3, "distance": 120, "sectionTime": 2},
                    {
                        "trafficType": 2,
                        "distance": 5200,
                        "sectionTime": 18,
                        "stationCount": 9,
                        "lane": [{"busNo": "402", "type": 11}],
                        "startName": "서울역버스환승센터",
                        "startX": 126.9726,
                        "startY": 37.5531,
                        "endName": "신사역",
                        "endX": 127.0201,
                        "endY": 37.5163,
                        "passStopList": {
                            "stations": [
                                {
                                    "stationName": "서울역버스환승센터",
                                    "x": "126.9726",
                                    "y": "37.5531",
                                },
                                {"stationName": "신사역", "x": "127.0201", "y": "37.5163"},
                            ]
                        },
                    },
                    {"trafficType": 3, "distance": 200, "sectionTime": 3},
                    {
                        "trafficType": 1,
                        "distance": 3100,
                        "sectionTime": 7,
                        "stationCount": 3,
                        "lane": [{"name": "수도권 3호선", "subwayCode": 3}],
                        "startName": "신사",
                        "startX": 127.0201,
                        "startY": 37.5163,
                        "endName": "강남",
                        "endX": 127.0276,
                        "endY": 37.4979,
                    },
                    {"trafficType": 3, "distance": 100, "sectionTime": 2},
                ],
            }
        ],
    }
}


def city_query(preset: str = "all_transit") -> RouteQuery:
    return RouteQuery(
        origin=SEOUL_STATION,
        destination=GANGNAM,
        depart_at=DEPART,
        constraints=PRESETS_BY_ID[preset].constraints,
    )


@respx.mock
async def test_odsay_path_becomes_estimated_itinerary(client: httpx.AsyncClient) -> None:
    route = respx.get(SEARCH_URL).mock(return_value=httpx.Response(200, json=ODSAY_PATHS))
    [it] = await OdsayProvider(client, "key").search(city_query())
    assert route.calls.last.request.url.params["SearchPathType"] == "0"
    assert [leg.mode for leg in it.legs] == [
        Mode.WALK,
        Mode.CITY_BUS,
        Mode.WALK,
        Mode.SUBWAY,
        Mode.WALK,
    ]
    walk, bus, transfer, subway, last = it.legs
    assert walk.origin == SEOUL_STATION and walk.destination.name == "서울역버스환승센터"
    assert transfer.origin.name == "신사역" and transfer.destination.name == "신사"
    assert last.destination == GANGNAM
    assert bus.line == "402" and subway.line == "수도권 3호선"
    assert bus.depart_at == DEPART + timedelta(minutes=2 + 6)
    assert subway.depart_at - bus.arrive_at >= timedelta(minutes=5)
    assert it.fare_krw == 1500 and it.timing is Timing.ESTIMATED and it.notes


@respx.mock
async def test_odsay_errors(client: httpx.AsyncClient) -> None:
    respx.get(SEARCH_URL).mock(
        return_value=httpx.Response(200, json={"error": [{"code": "-98", "message": "700m 이내"}]})
    )
    assert await OdsayProvider(client, "key").search(city_query()) == []
    respx.get(SEARCH_URL).mock(
        return_value=httpx.Response(
            200, json={"error": {"code": "500", "msg": "[ApiKeyAuthFailed]"}}
        )
    )
    with pytest.raises(UpstreamError, match="ApiKeyAuthFailed"):
        await OdsayProvider(client, "key").search(city_query())


@respx.mock
async def test_odsay_is_not_asked_when_city_transit_is_not_allowed(
    client: httpx.AsyncClient,
) -> None:
    route = respx.get(SEARCH_URL).mock(return_value=httpx.Response(200, json=ODSAY_PATHS))
    assert await OdsayProvider(client, "key").search(city_query("train_only")) == []
    q = city_query().model_copy(update={"destination": PLACES["부산"]})
    assert await OdsayProvider(client, "key").search(q) == []  # 도시 간 거리는 노선망 몫
    assert not route.called


# --- TMAP --------------------------------------------------------------------------------------
TMAP_PLAN = {
    "metaData": {
        "plan": {
            "itineraries": [
                {
                    "fare": {"regular": {"totalFare": 1450}},
                    "totalTime": 1500,
                    "legs": [
                        {
                            "mode": "WALK",
                            "sectionTime": 180,
                            "distance": 210,
                            "start": {"name": "출발지", "lon": 126.9707, "lat": 37.5547},
                            "end": {"name": "서울역", "lon": 126.9720, "lat": 37.5560},
                            "steps": [{"linestring": "126.9707,37.5547 126.9720,37.5560"}],
                        },
                        {
                            "mode": "SUBWAY",
                            "sectionTime": 900,
                            "distance": 6000,
                            "route": "수도권4호선",
                            "start": {"name": "서울역", "lon": "126.9720", "lat": "37.5560"},
                            "end": {"name": "사당", "lon": "126.9816", "lat": "37.4765"},
                            "passStopList": {"stationList": [{"index": i} for i in range(5)]},
                            "passShape": {"linestring": "126.9720,37.5560 126.9816,37.4765"},
                        },
                        {
                            "mode": "BUS",
                            "type": 3,
                            "route": "마을:서초09",
                            "sectionTime": 300,
                            "distance": 1500,
                            "start": {"name": "사당역", "lon": "126.9816", "lat": "37.4765"},
                            "end": {"name": "도착 정류장", "lon": "127.0200", "lat": "37.4900"},
                        },
                    ],
                }
            ]
        }
    }
}


@respx.mock
async def test_tmap_itinerary(client: httpx.AsyncClient) -> None:
    route = respx.post(ROUTES_URL).mock(return_value=httpx.Response(200, json=TMAP_PLAN))
    [it] = await TmapProvider(client, "app").search(city_query())
    req = route.calls.last.request
    assert req.headers["appKey"] == "app"
    assert b'"searchDttm":"202611020800"' in req.content.replace(b" ", b"")
    walk, subway, bus = it.legs
    assert walk.path == [(37.5547, 126.9707), (37.5560, 126.9720)]
    assert subway.line == "수도권4호선" and subway.stop_count == 4
    assert bus.mode is Mode.VILLAGE_BUS and bus.line == "서초09"
    assert bus.depart_at - subway.arrive_at >= timedelta(minutes=5)
    assert it.fare_krw == 1450


@respx.mock
async def test_tmap_no_result_status(client: httpx.AsyncClient) -> None:
    respx.post(ROUTES_URL).mock(
        return_value=httpx.Response(
            200, json={"result": {"status": 14, "message": "검색 결과 없음"}}
        )
    )
    assert await TmapProvider(client, "app").search(city_query()) == []


# --- registry ----------------------------------------------------------------------------------
async def test_registry_picks_providers_from_keys() -> None:
    bare = build_services(offline_settings())
    assert [p.name for p in bare.providers] == ["network", "mock"]
    assert not any(s.live for s in bare.sources)
    await bare.aclose()

    full = build_services(
        offline_settings(
            kakao_rest_api_key="k", tago_service_key="t", odsay_api_key="o", tmap_app_key="m"
        )
    )
    # TMAP(무료 하루 10건)은 ODsay가 없을 때만 쓴다
    assert [p.name for p in full.providers] == ["network", "odsay"]
    assert {s.id for s in full.sources if s.live} == {"tago", "odsay", "kakao-local"}
    assert full.places.kakao is not None
    await full.aclose()

    tmap_only = build_services(offline_settings(tmap_app_key="m"))
    assert [p.name for p in tmap_only.providers] == ["network", "tmap"]
    await tmap_only.aclose()

    forced = build_services(offline_settings(odsay_api_key="o", use_mock=True))
    assert [p.name for p in forced.providers] == ["network", "odsay", "mock"]
    await forced.aclose()
