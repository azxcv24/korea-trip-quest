"""Curated nationwide network (2026 기준 주요 노선).

- 철도: 경부·호남·전라·경전·강릉·중앙·동해·영동·태백·장항·충북·경춘선의 주요 정차역과 대표 정차 패턴.
  좌표는 역 위치 근사치(수백 m 오차), 정차 패턴은 대표 열차 기준이라 모든 편이 모든 역에 서지는 않는다.
  TAGO 키가 있으면 시각·정차 여부는 실제 시간표가 결정하고, 여기 정보는 "어느 역끼리 직통이 있나"만 정한다.
- 고속·시외버스: 지명 사전 도시마다 터미널 하나(대도시는 실제 주요 터미널). 노선은 거리·거점 규칙으로 만든다.
- 여객선: 제주행 주요 연안 항로.
- 제주 버스: 간선 201·202번(일주도로)과 급행 181·182번.
"""

from __future__ import annotations

from datetime import time
from itertools import combinations

from ktq.domain.models import Mode
from ktq.geo import haversine_km
from ktq.network.model import Node, NodeKind, Service

# ---------------------------------------------------------------------------------------------
# 철도역: (이름, 위도, 경도, 도착으로 치는 도시들, TAGO 역명)
# fmt: off
_RAIL: list[tuple[str, float, float, tuple[str, ...], str | None]] = [
    ("서울", 37.5547, 126.9707, ("서울",), None),
    ("용산", 37.5299, 126.9648, ("서울",), None),
    ("영등포", 37.5157, 126.9074, ("서울",), None),
    ("청량리", 37.5803, 127.0469, ("서울",), None),
    ("상봉", 37.5963, 127.0857, ("서울",), None),
    ("수서", 37.4873, 127.1013, ("서울",), None),
    ("광명", 37.4163, 126.8848, (), None),
    ("수원", 37.2659, 127.0001, ("수원",), None),
    ("동탄", 37.2001, 127.0957, (), None),
    ("평택지제", 37.0186, 127.0705, (), None),
    ("평택", 36.9909, 127.0858, (), None),
    ("천안", 36.8100, 127.1464, ("천안",), None),
    ("천안아산", 36.7946, 127.1045, ("천안",), None),
    ("온양온천", 36.7804, 127.0028, (), None),
    ("예산", 36.6871, 126.8285, (), None),
    ("홍성", 36.5993, 126.6812, (), None),
    ("대천", 36.3417, 126.5864, ("보령",), None),
    ("서천", 36.0822, 126.7085, (), None),
    ("군산", 35.9994, 126.7603, ("군산",), None),
    ("오송", 36.6203, 127.3275, ("청주", "세종"), None),
    ("조치원", 36.6017, 127.2955, ("세종",), None),
    ("청주", 36.6471, 127.3924, ("청주",), None),
    ("충주", 36.9753, 127.9081, (), None),
    ("대전", 36.3326, 127.4343, ("대전",), None),
    ("서대전", 36.3226, 127.4038, ("대전",), None),
    ("계룡", 36.2724, 127.2665, (), None),
    ("논산", 36.2069, 127.0928, (), None),
    ("공주", 36.3322, 127.0966, ("공주",), None),
    ("익산", 35.9405, 126.9465, (), None),
    ("김제", 35.7932, 126.9042, (), None),
    ("정읍", 35.5758, 126.8419, (), None),
    ("장성", 35.3001, 126.7797, (), None),
    ("광주송정", 35.1378, 126.7911, ("광주",), None),
    ("광주", 35.1652, 126.9093, ("광주",), None),
    ("나주", 35.0139, 126.7178, (), None),
    ("목포", 34.7911, 126.3866, ("목포",), None),
    ("전주", 35.8497, 127.1618, ("전주",), None),
    ("남원", 35.4108, 127.3610, ("남원",), None),
    ("곡성", 35.2835, 127.3045, (), None),
    ("구례구", 35.1634, 127.4527, (), None),
    ("순천", 34.9452, 127.5035, ("순천",), None),
    ("여천", 34.7795, 127.6645, ("여수",), None),
    ("여수엑스포", 34.7555, 127.7492, ("여수",), "여수EXPO"),
    ("보성", 34.7690, 127.0830, (), None),
    ("김천구미", 36.1138, 128.1820, (), "김천(구미)"),
    ("김천", 36.1237, 128.1144, (), None),
    ("구미", 36.1282, 128.3311, (), None),
    ("왜관", 35.9915, 128.3975, (), None),
    ("대구", 35.8758, 128.5964, ("대구",), None),
    ("동대구", 35.8794, 128.6286, ("대구",), None),
    ("경산", 35.8182, 128.7383, (), None),
    ("청도", 35.6399, 128.7462, (), None),
    ("밀양", 35.4745, 128.7700, (), None),
    ("삼랑진", 35.3990, 128.8439, (), None),
    ("진영", 35.2987, 128.7736, (), None),
    ("창원중앙", 35.2426, 128.7016, ("창원",), None),
    ("창원", 35.2581, 128.6070, ("창원",), None),
    ("마산", 35.2364, 128.5767, ("창원",), None),
    ("진주", 35.1525, 128.1180, ("진주",), None),
    ("하동", 35.0639, 127.7616, (), None),
    ("구포", 35.2058, 128.9971, ("부산",), None),
    ("부산", 35.1152, 129.0422, ("부산",), None),
    ("부전", 35.1640, 129.0599, ("부산",), None),
    ("센텀", 35.1795, 129.1245, ("부산",), None),
    ("기장", 35.2442, 129.2183, (), None),
    ("울산", 35.5515, 129.1387, ("울산",), "울산(통도사)"),
    ("태화강", 35.5389, 129.3528, ("울산",), None),
    ("경주", 35.7983, 129.1390, ("경주",), None),
    ("영천", 35.9581, 128.9405, (), None),
    ("포항", 36.0715, 129.3417, ("포항",), None),
    ("영덕", 36.4103, 129.3783, ("영덕",), None),
    ("울진", 36.9817, 129.3955, ("울진",), None),
    ("삼척", 37.4299, 129.1786, ("삼척",), None),
    ("동해", 37.4985, 129.1239, ("동해",), None),
    ("묵호", 37.5462, 129.1082, ("동해",), None),
    ("정동진", 37.6910, 129.0340, (), None),
    ("강릉", 37.7640, 128.8990, ("강릉",), None),
    ("진부", 37.6426, 128.5748, ("평창",), "진부(오대산)"),
    ("평창", 37.5620, 128.4300, ("평창",), None),
    ("만종", 37.3539, 127.8931, ("원주",), None),
    ("서원주", 37.3485, 127.8394, ("원주",), None),
    ("원주", 37.3164, 127.9228, ("원주",), None),
    ("양평", 37.4927, 127.4918, (), None),
    ("제천", 37.1271, 128.2060, ("제천",), None),
    ("단양", 36.9731, 128.3440, ("단양",), None),
    ("풍기", 36.8741, 128.5235, (), None),
    ("영주", 36.8115, 128.6250, (), None),
    ("안동", 36.5741, 128.6749, ("안동",), None),
    ("의성", 36.3534, 128.6931, (), None),
    ("봉화", 36.8915, 128.7254, (), None),
    ("철암", 37.1110, 129.0380, (), None),
    ("태백", 37.1759, 128.9840, (), None),
    ("영월", 37.1822, 128.4809, (), None),
    ("가평", 37.8150, 127.5100, (), None),
    ("남춘천", 37.8640, 127.7240, ("춘천",), None),
    ("춘천", 37.8853, 127.7168, ("춘천",), None),
]
# fmt: on

RAIL_NODES: list[Node] = [
    Node(
        id=f"rail:{name}",
        name=f"{name}역",
        kind=NodeKind.RAIL,
        lat=lat,
        lng=lng,
        cities=cities,
        tago_names=(tago or name,),
    )
    for name, lat, lng, cities, tago in _RAIL
]

_HS = dict(mode=Mode.TRAIN_HIGH_SPEED, detour=1.2, dwell_min=2, first=time(5, 15), last=time(22, 0))
_NR = dict(mode=Mode.TRAIN_NORMAL, detour=1.25, dwell_min=2, first=time(5, 40), last=time(21, 30))
_KTX_FARE = dict(fare_base=4800, fare_per_km=135.0)
_SRT_FARE = dict(fare_base=4300, fare_per_km=122.0)
_NR_FARE = dict(fare_base=2600, fare_per_km=66.0)


def _rail(line_id: str, line: str, names: str, number_base: int, **kw: object) -> list[Service]:
    stops = tuple(f"rail:{n}" for n in names.split())
    prefix = line.removesuffix("호")
    out = []
    for suffix, seq, base in (("down", stops, number_base), ("up", stops[::-1], number_base + 1)):
        out.append(
            Service(
                id=f"{line_id}:{suffix}",
                line=line,
                stops=seq,
                trip_prefix=prefix,
                number_base=base,
                **kw,  # type: ignore[arg-type]
            )
        )
    return out


# fmt: off
RAIL_SERVICES: list[Service] = [
    # 고속열차
    *_rail("ktx-gyeongbu", "KTX", "서울 광명 천안아산 오송 대전 김천구미 동대구 경주 울산 부산",
           1, speed_kmh=170, headway_min=30, **_HS, **_KTX_FARE),
    *_rail("srt-gyeongbu", "SRT", "수서 동탄 평택지제 천안아산 오송 대전 김천구미 동대구 경주 울산 부산",
           301, speed_kmh=170, headway_min=40, **_HS, **_SRT_FARE),
    *_rail("ktx-honam", "KTX", "용산 광명 천안아산 오송 공주 익산 정읍 광주송정 나주 목포",
           401, speed_kmh=165, headway_min=60, **_HS, **_KTX_FARE),
    *_rail("srt-honam", "SRT", "수서 동탄 평택지제 천안아산 오송 공주 익산 정읍 광주송정 나주 목포",
           601, speed_kmh=165, headway_min=80, **_HS, **_SRT_FARE),
    *_rail("ktx-jeolla", "KTX", "용산 광명 천안아산 오송 익산 전주 남원 곡성 구례구 순천 여천 여수엑스포",
           501, speed_kmh=150, headway_min=90, **_HS, **_KTX_FARE),
    *_rail("ktx-gyeongjeon", "KTX", "서울 광명 천안아산 오송 대전 동대구 밀양 진영 창원중앙 창원 마산 진주",
           201, speed_kmh=135, headway_min=90, **_HS, **_KTX_FARE),
    *_rail("ktx-pohang", "KTX", "서울 광명 천안아산 대전 동대구 경주 포항",
           251, speed_kmh=165, headway_min=120, **_HS, **_KTX_FARE),
    *_rail("ktx-gangneung", "KTX-이음", "서울 청량리 상봉 양평 만종 평창 진부 강릉",
           801, speed_kmh=125, headway_min=60, **_HS, **_KTX_FARE),
    *_rail("ktx-donghae", "KTX-이음", "청량리 상봉 양평 만종 평창 진부 강릉 정동진 묵호 동해",
           861, speed_kmh=120, headway_min=180, **_HS, **_KTX_FARE),
    *_rail("ktx-jungang", "KTX-이음", "청량리 양평 서원주 원주 제천 단양 풍기 영주 안동 의성 영천 경주 태화강 부전",
           701, speed_kmh=140, headway_min=90, **_HS, **_KTX_FARE),
    # 일반열차
    *_rail("mugunghwa-gyeongbu", "무궁화호",
           "서울 영등포 수원 평택 천안 조치원 대전 김천 구미 왜관 대구 동대구 경산 청도 밀양 삼랑진 구포 부산",
           1201, speed_kmh=85, headway_min=60, **_NR, **_NR_FARE),
    *_rail("itx-gyeongbu", "ITX-새마을", "서울 영등포 수원 천안 대전 김천 구미 대구 동대구 밀양 구포 부산",
           1001, speed_kmh=95, headway_min=120, **_NR, fare_base=3000, fare_per_km=80.0),
    *_rail("mugunghwa-honam", "무궁화호",
           "용산 영등포 수원 천안 조치원 서대전 계룡 논산 익산 김제 정읍 장성 광주송정 나주 목포",
           1401, speed_kmh=85, headway_min=120, **_NR, **_NR_FARE),
    *_rail("mugunghwa-jeolla", "무궁화호",
           "용산 영등포 수원 천안 서대전 논산 익산 전주 남원 곡성 구례구 순천 여천 여수엑스포",
           1501, speed_kmh=80, headway_min=150, **_NR, **_NR_FARE),
    *_rail("mugunghwa-janghang", "무궁화호", "용산 영등포 수원 천안 온양온천 예산 홍성 대천 서천 군산 익산",
           1551, speed_kmh=80, headway_min=90, **_NR, **_NR_FARE),
    *_rail("mugunghwa-gyeongjeon", "무궁화호", "부전 구포 삼랑진 진영 창원중앙 창원 마산 진주 하동 순천",
           1901, speed_kmh=70, headway_min=180, **_NR, **_NR_FARE),
    *_rail("mugunghwa-gyeongjeon-west", "무궁화호", "순천 보성 광주송정",
           1951, speed_kmh=60, headway_min=360, **_NR, **_NR_FARE),
    *_rail("mugunghwa-jungang", "무궁화호", "청량리 양평 원주 제천 단양 풍기 영주 안동",
           1601, speed_kmh=75, headway_min=180, **_NR, **_NR_FARE),
    *_rail("mugunghwa-yeongdong", "무궁화호", "동대구 영천 의성 안동 영주 봉화 철암 동해 묵호 정동진 강릉",
           1651, speed_kmh=60, headway_min=240, **_NR, **_NR_FARE),
    *_rail("mugunghwa-taebaek", "무궁화호", "청량리 양평 원주 제천 영월 태백 동해 묵호 정동진 강릉",
           1631, speed_kmh=70, headway_min=180, **_NR, **_NR_FARE),
    *_rail("mugunghwa-daegu", "무궁화호", "동대구 영천 경주 태화강 부전",
           1751, speed_kmh=70, headway_min=120, **_NR, **_NR_FARE),
    *_rail("itx-donghae", "ITX-마음", "부전 센텀 기장 태화강 경주 포항 영덕 울진 삼척 동해 묵호 정동진 강릉",
           1801, speed_kmh=85, headway_min=180, **_NR, fare_base=3000, fare_per_km=75.0),
    *_rail("mugunghwa-chungbuk", "무궁화호", "대전 조치원 오송 청주 충주 제천",
           1701, speed_kmh=75, headway_min=180, **_NR, **_NR_FARE),
    *_rail("itx-gyeongchun", "ITX-청춘", "용산 청량리 상봉 가평 남춘천 춘천",
           2001, speed_kmh=90, headway_min=60, **_NR, fare_base=3000, fare_per_km=70.0),
]
# fmt: on

# ---------------------------------------------------------------------------------------------
# 고속·시외버스터미널. 대도시는 실제 주요 터미널, 나머지는 도시 중심 좌표의 대표 터미널.
# (id 접미어, 표시 이름, 위도, 경도, 도시, 고속, 시외, 거점, TAGO 이름들)
# fmt: off
_METRO_TERMINALS: list[tuple[str, str, float, float, str, bool, bool, bool, tuple[str, ...]]] = [
    ("서울고속", "서울고속버스터미널", 37.5049, 127.0049, "서울", True, False, True, ("서울경부", "센트럴시티(서울)")),
    ("동서울", "동서울터미널", 37.5345, 127.0943, "서울", True, True, True, ("동서울",)),
    ("서울남부", "서울남부터미널", 37.4846, 127.0158, "서울", False, True, True, ("서울남부",)),
    ("인천", "인천종합터미널", 37.4423, 126.7010, "인천", True, True, True, ("인천",)),
    ("대전복합", "대전복합터미널", 36.3500, 127.4374, "대전", True, True, True, ("대전복합", "대전")),
    ("동대구", "동대구복합환승센터", 35.8769, 128.6290, "대구", True, True, True, ("동대구",)),
    ("광주", "광주종합버스터미널", 35.1603, 126.8793, "광주", True, True, True, ("광주(유·스퀘어)", "광주")),
    ("부산종합", "부산종합버스터미널(노포)", 35.2834, 129.0950, "부산", True, True, True, ("부산",)),
    ("부산서부", "부산서부터미널(사상)", 35.1636, 128.9842, "부산", True, True, True, ("부산사상", "서부산")),
]
# fmt: on

# 고속버스가 서는 그 밖의 도시 (나머지는 시외버스만)
# fmt: off
_EXPRESS_CITIES = {
    "수원", "춘천", "원주", "강릉", "속초", "양양", "동해", "삼척", "제천", "청주", "천안", "공주", "세종",
    "보령", "경주", "포항", "울산", "창원", "진주", "통영", "거제", "여수", "순천", "고흥", "완도", "해남",
    "목포", "남원", "전주", "부안", "군산", "안동", "영덕", "울진", "영광",
}
# fmt: on
# 지명 사전 도시의 대표 터미널 실제 위치 (OpenStreetMap, Overture Maps 경유)
_TERMINAL_COORDS: dict[str, tuple[float, float]] = {
    "강릉": (37.7546, 128.8787),  # 강릉시외버스터미널
    "경주": (35.8398, 129.2024),  # 경주시외버스터미널
    "공주": (36.4687, 127.1345),  # 공주종합버스터미널
    "군산": (35.9775, 126.7244),  # 군산시외버스터미널
    "남원": (35.4217, 127.3943),  # 남원고속버스터미널
    "남해": (34.8417, 127.8985),  # 남해시외버스터미널
    "단양": (36.9858, 128.3708),  # 단양시외버스공용터미널
    "동해": (37.5277, 129.1041),  # 동해시종합버스터미널
    "목포": (34.8128, 126.4175),  # 목포종합버스터미널
    "보령": (36.3425, 126.5897),  # 보령종합터미널
    "부안": (35.7268, 126.7370),  # 부안터미널
    "삼척": (37.4403, 129.1680),  # 삼척고속버스터미널
    "세종": (36.4694, 127.2735),  # 세종고속시외버스터미널
    "속초": (38.2110, 128.5909),  # 속초시외버스터미널
    "수원": (37.2510, 127.0203),  # 수원종합버스터미널
    "순천": (34.9476, 127.4914),  # 순천종합버스터미널
    "안동": (36.5744, 128.6760),  # 안동터미널
    "양양": (38.0853, 128.6299),  # 양양종합여객터미널
    "여수": (34.7581, 127.7170),  # 여수종합버스터미널
    "영광": (35.2756, 126.5021),  # 영광종합버스터미널
    "영덕": (36.4145, 129.3726),  # 영덕버스터미널
    "완도": (34.3185, 126.7450),  # 완도공용버스터미널
    "울산": (35.5365, 129.3397),  # 울산시외버스터미널
    "울진": (36.9837, 129.3972),  # 울진종합버스터미널
    "원주": (37.3446, 127.9308),  # 원주종합버스터미널
    "전주": (35.8344, 127.1326),  # 전주시외버스터미널
    "정선": (37.3789, 128.6505),  # 정선공영버스터미널
    "제천": (37.1422, 128.2110),  # 제천시외버스터미널
    "진주": (35.1911, 128.0894),  # 진주시외버스터미널
    "창원": (35.2366, 128.6397),  # 창원종합버스터미널
    "천안": (36.8195, 127.1560),  # 천안종합버스터미널
    "청주": (36.6253, 127.4317),  # 청주시외버스터미널
    "춘천": (37.8631, 127.7186),  # 춘천시외버스터미널
    "태안": (36.7477, 126.3030),  # 태안공영버스터미널
    "통영": (34.8846, 128.4168),  # 통영종합버스터미널
    "평창": (37.3665, 128.3934),  # 평창버스터미널
    "포항": (36.0134, 129.3496),  # 포항시외버스터미널
    "해남": (34.5706, 126.6080),  # 해남종합버스터미널
}
_TERMINAL_TAGO_NAMES = {
    "거제": ("고현", "거제"),
    "창원": ("창원", "마산"),
    "고성": ("간성", "고성"),
}


def _bus_terminals(cities: dict[str, tuple[float, float, bool]]) -> list[Node]:
    """`cities`: gazetteer name → (lat, lng, on_island)."""
    nodes = [
        Node(
            id=f"bus:{key}",
            name=name,
            kind=NodeKind.BUS,
            lat=lat,
            lng=lng,
            cities=(city,),
            tago_names=tago,
            express=express,
            intercity=intercity,
            hub=hub,
        )
        for key, name, lat, lng, city, express, intercity, hub, tago in _METRO_TERMINALS
    ]
    covered = {n.cities[0] for n in nodes}
    for city, (lat, lng, island) in cities.items():
        if city in covered or island:
            continue
        lat, lng = _TERMINAL_COORDS.get(city, (lat, lng))
        nodes.append(
            Node(
                id=f"bus:{city}",
                name=f"{city}터미널",
                kind=NodeKind.BUS,
                lat=lat,
                lng=lng,
                cities=(city,),
                tago_names=_TERMINAL_TAGO_NAMES.get(city, (city,)),
                express=city in _EXPRESS_CITIES,
            )
        )
    return nodes


def _bus_services(terminals: list[Node]) -> list[Service]:
    """Rule-based coach network: 시외버스 between nearby cities, 고속버스 from the hubs."""
    out: list[Service] = []
    for a, b in combinations(terminals, 2):
        if set(a.cities) & set(b.cities):
            continue
        km = haversine_km(a.lat, a.lng, b.lat, b.lng)
        hub = a.hub or b.hub
        if a.express and b.express and hub and 70 <= km <= 450:
            busy = a.hub and b.hub
            for x, y, d in ((a, b, "down"), (b, a, "up")):
                out.append(
                    Service(
                        id=f"exp-{a.id}-{b.id}:{d}",
                        mode=Mode.EXPRESS_BUS,
                        line=f"{x.cities[0]}→{y.cities[0]} 고속",
                        stops=(x.id, y.id),
                        speed_kmh=80,
                        detour=1.2,
                        dwell_min=0,
                        headway_min=30 if busy else 60,
                        first=time(6, 0),
                        last=time(23, 0) if busy else time(20, 30),
                        fare_base=4000,
                        fare_per_km=85.0,
                    )
                )
        if a.intercity and b.intercity and (15 <= km <= 220 or (hub and km <= 330)):
            for x, y, d in ((a, b, "down"), (b, a, "up")):
                out.append(
                    Service(
                        id=f"sub-{a.id}-{b.id}:{d}",
                        mode=Mode.INTERCITY_BUS,
                        line=f"{x.cities[0]}→{y.cities[0]} 시외",
                        stops=(x.id, y.id),
                        speed_kmh=62 if km > 40 else 45,
                        detour=1.25,
                        dwell_min=0,
                        headway_min=40 if km < 60 else 70 if km < 150 else 120,
                        first=time(6, 20),
                        last=time(20, 0),
                        fare_base=2500,
                        fare_per_km=95.0,
                    )
                )
    return out


# ---------------------------------------------------------------------------------------------
# 여객선 (제주행 주요 항로). 출발 시각은 대표값 — 계절·선박 정비로 자주 바뀐다.
# fmt: off
PORT_NODES: list[Node] = [
    Node("port:목포", "목포항 여객선터미널", NodeKind.PORT, 34.7820, 126.3842, ("목포",)),
    Node("port:완도", "완도항 여객선터미널", NodeKind.PORT, 34.3160, 126.7610, ("완도",)),
    Node("port:여수", "여수항 여객선터미널", NodeKind.PORT, 34.7400, 127.7350, ("여수",)),
    Node("port:녹동", "녹동항 여객선터미널", NodeKind.PORT, 34.5229, 127.1446, ("고흥",)),
    Node("port:부산", "부산항 연안여객터미널", NodeKind.PORT, 35.1030, 129.0390, ("부산",)),
    Node("port:인천", "인천항 연안여객터미널", NodeKind.PORT, 37.4540, 126.5986, ("인천",)),
    Node("port:제주", "제주항 연안여객터미널", NodeKind.PORT, 33.5190, 126.5440, ("제주시",)),
]
# fmt: on


def _ferry(
    a: str, b: str, out_times: tuple[time, ...], back_times: tuple[time, ...], speed_kmh: float
) -> list[Service]:
    services = []
    for x, y, times, d in ((a, b, out_times, "down"), (b, a, back_times, "up")):
        services.append(
            Service(
                id=f"ferry-{a}-{b}:{d}",
                mode=Mode.FERRY,
                line=f"{x}→{y} 여객선",
                stops=(f"port:{x}", f"port:{y}"),
                speed_kmh=speed_kmh,
                detour=1.1,
                dwell_min=0,
                departures=times,
                fare_base=9000,
                fare_per_km=200.0,
            )
        )
    return services


# fmt: off
FERRY_SERVICES: list[Service] = [
    *_ferry("목포", "제주", (time(9, 0), time(13, 30)), (time(9, 30), time(16, 40)), 32),
    *_ferry("완도", "제주", (time(8, 0), time(15, 30)), (time(11, 30), time(17, 0)), 34),
    *_ferry("녹동", "제주", (time(9, 0),), (time(16, 30),), 32),
    *_ferry("여수", "제주", (time(1, 40),), (time(13, 40),), 30),
    *_ferry("부산", "제주", (time(19, 0),), (time(19, 0),), 26),
    *_ferry("인천", "제주", (time(19, 0),), (time(19, 0),), 30),
]
# fmt: on

# ---------------------------------------------------------------------------------------------
# 제주 버스: 간선 201(일주동로)·202(일주서로), 급행 181(5·16도로)·182(평화로).
# fmt: off
JEJU_STOPS: list[Node] = [
    Node("stop:제주버스터미널", "제주버스터미널", NodeKind.STOP, 33.5000, 126.5150, ("제주시",)),
    Node("stop:제주공항", "제주국제공항", NodeKind.STOP, 33.5070, 126.4930, ("제주시",)),
    Node("stop:함덕", "함덕환승정류장", NodeKind.STOP, 33.5430, 126.6690, ("함덕",)),
    Node("stop:세화", "세화환승정류장", NodeKind.STOP, 33.5250, 126.8570, ("세화",)),
    Node("stop:성산", "성산환승정류장", NodeKind.STOP, 33.4580, 126.9280, ("성산",)),
    Node("stop:표선", "표선환승정류장", NodeKind.STOP, 33.3260, 126.8340, ("표선",)),
    Node("stop:남원", "남원환승정류장", NodeKind.STOP, 33.2790, 126.7180),
    Node("stop:서귀포", "서귀포버스터미널", NodeKind.STOP, 33.2490, 126.5650, ("서귀포",)),
    Node("stop:중문", "중문환승정류장", NodeKind.STOP, 33.2500, 126.4120, ("중문",)),
    Node("stop:모슬포", "모슬포(대정)환승정류장", NodeKind.STOP, 33.2190, 126.2510, ("모슬포",)),
    Node("stop:고산", "고산환승정류장", NodeKind.STOP, 33.3000, 126.1800),
    Node("stop:한림", "한림환승정류장", NodeKind.STOP, 33.4140, 126.2690, ("한림",)),
    Node("stop:애월", "애월환승정류장", NodeKind.STOP, 33.4630, 126.3310, ("애월",)),
]
# fmt: on


def _jeju(
    line_id: str, line: str, names: str, headway: int, speed: float, fare: int
) -> list[Service]:
    stops = tuple(f"stop:{n}" for n in names.split())
    return [
        Service(
            id=f"{line_id}:{d}",
            mode=Mode.CITY_BUS,
            line=line,
            stops=seq,
            speed_kmh=speed,
            detour=1.3,
            dwell_min=1,
            headway_min=headway,
            first=time(5, 50),
            last=time(21, 0),
            flat_fare=fare,
            tags=frozenset({"jeju"}),
        )
        for d, seq in (("down", stops), ("up", stops[::-1]))
    ]


# fmt: off
JEJU_SERVICES: list[Service] = [
    *_jeju("jeju-201", "201번", "제주버스터미널 함덕 세화 성산 표선 남원 서귀포", 20, 30, 1150),
    *_jeju("jeju-202", "202번", "제주버스터미널 애월 한림 고산 모슬포 중문 서귀포", 20, 30, 1150),
    *_jeju("jeju-181", "181번", "제주공항 제주버스터미널 서귀포", 30, 45, 3000),
    *_jeju("jeju-182", "182번", "제주공항 중문 서귀포", 30, 45, 3000),
]
# fmt: on


def build_nodes_and_services(
    cities: dict[str, tuple[float, float, bool]],
) -> tuple[list[Node], list[Service]]:
    terminals = _bus_terminals(cities)
    nodes = [*RAIL_NODES, *terminals, *PORT_NODES, *JEJU_STOPS]
    services = [*RAIL_SERVICES, *_bus_services(terminals), *FERRY_SERVICES, *JEJU_SERVICES]
    return nodes, services
