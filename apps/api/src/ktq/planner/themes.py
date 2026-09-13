"""Curated trip themes and a small offline gazetteer.

Coordinates are approximate city-centre / main-station points — good enough for ordering and the
mock network. Once a Kakao key is configured, place search goes through Kakao Local instead.
"""

from pydantic import BaseModel

from ktq.domain.models import Place


def _p(name: str, lat: float, lng: float, region: str, *tags: str) -> Place:
    return Place(name=name, lat=lat, lng=lng, region=region, tags=list(tags))


PLACES: dict[str, Place] = {
    p.name: p
    for p in (
        _p("서울", 37.5547, 126.9707, "서울"),
        _p("인천", 37.4563, 126.7052, "인천", "coast"),
        _p("수원", 37.2636, 127.0286, "경기"),
        _p("춘천", 37.8850, 127.7170, "강원"),
        _p("원주", 37.3422, 127.9202, "강원"),
        _p("평창", 37.3705, 128.3903, "강원"),
        _p("정선", 37.3807, 128.6608, "강원"),
        _p("고성", 38.3806, 128.4678, "강원", "coast"),
        _p("속초", 38.2070, 128.5918, "강원", "coast"),
        _p("양양", 38.0754, 128.6190, "강원", "coast"),
        _p("강릉", 37.7640, 128.8990, "강원", "coast"),
        _p("동해", 37.5247, 129.1143, "강원", "coast"),
        _p("삼척", 37.4499, 129.1652, "강원", "coast"),
        _p("제천", 37.1326, 128.1910, "충북"),
        _p("단양", 36.9846, 128.3655, "충북"),
        _p("청주", 36.6424, 127.4890, "충북"),
        _p("천안", 36.8151, 127.1139, "충남"),
        _p("공주", 36.4466, 127.1190, "충남"),
        _p("태안", 36.7456, 126.2980, "충남", "coast"),
        _p("보령", 36.3334, 126.6128, "충남", "coast"),
        _p("세종", 36.4800, 127.2890, "세종"),
        _p("대전", 36.3326, 127.4343, "대전"),
        _p("울진", 36.9930, 129.4004, "경북", "coast"),
        _p("영덕", 36.4150, 129.3653, "경북", "coast"),
        _p("안동", 36.5680, 128.7290, "경북"),
        _p("포항", 36.0190, 129.3435, "경북", "coast"),
        _p("경주", 35.8390, 129.2110, "경북"),
        _p("대구", 35.8714, 128.6014, "대구"),
        _p("울산", 35.5384, 129.3114, "울산", "coast"),
        _p("부산", 35.1152, 129.0422, "부산", "coast"),
        _p("창원", 35.2280, 128.6811, "경남"),
        _p("진주", 35.1800, 128.1076, "경남"),
        _p("거제", 34.8806, 128.6211, "경남", "coast"),
        _p("통영", 34.8544, 128.4331, "경남", "coast"),
        _p("남해", 34.8376, 127.8924, "경남", "coast"),
        _p("여수", 34.7604, 127.6622, "전남", "coast"),
        _p("순천", 34.9507, 127.4872, "전남"),
        _p("고흥", 34.6112, 127.2850, "전남", "coast"),
        _p("완도", 34.3110, 126.7550, "전남", "coast"),
        _p("해남", 34.5733, 126.5992, "전남", "coast"),
        _p("목포", 34.8118, 126.3922, "전남", "coast"),
        _p("영광", 35.2772, 126.5120, "전남", "coast"),
        _p("광주", 35.1595, 126.8526, "광주"),
        _p("남원", 35.4164, 127.3903, "전북"),
        _p("전주", 35.8242, 127.1480, "전북"),
        _p("부안", 35.7317, 126.7335, "전북", "coast"),
        _p("군산", 35.9676, 126.7366, "전북", "coast"),
        _p("제주시", 33.4996, 126.5312, "제주", "island", "coast"),
        _p("애월", 33.4630, 126.3310, "제주", "island", "coast"),
        _p("한림", 33.4140, 126.2690, "제주", "island", "coast"),
        _p("모슬포", 33.2190, 126.2510, "제주", "island", "coast"),
        _p("중문", 33.2500, 126.4120, "제주", "island", "coast"),
        _p("서귀포", 33.2541, 126.5601, "제주", "island", "coast"),
        _p("표선", 33.3260, 126.8340, "제주", "island", "coast"),
        _p("성산", 33.4580, 126.9280, "제주", "island", "coast"),
        _p("세화", 33.5250, 126.8570, "제주", "island", "coast"),
        _p("함덕", 33.5430, 126.6690, "제주", "island", "coast"),
    )
}


class Theme(BaseModel):
    id: str
    title: str
    description: str
    preset_id: str
    round_trip: bool = False
    places: list[Place]


def _theme(
    id: str,
    title: str,
    description: str,
    preset_id: str,
    names: list[str],
    round_trip: bool = False,
) -> Theme:
    return Theme(
        id=id,
        title=title,
        description=description,
        preset_id=preset_id,
        round_trip=round_trip,
        places=[PLACES[n] for n in names],
    )


THEMES: list[Theme] = [
    _theme(
        "nationwide",
        "전국일주",
        "서울에서 출발해 강원·경북·부산·남해안·호남·충청을 돌아 서울로",
        "all_transit",
        [
            "서울",
            "춘천",
            "강릉",
            "안동",
            "경주",
            "부산",
            "통영",
            "여수",
            "목포",
            "광주",
            "전주",
            "대전",
        ],
        round_trip=True,
    ),
    _theme(
        "coastline",
        "해안선 일주",
        "동해안 고성에서 남해안을 거쳐 서해안 인천까지",
        "all_transit",
        [
            "고성",
            "속초",
            "양양",
            "강릉",
            "동해",
            "삼척",
            "울진",
            "영덕",
            "포항",
            "울산",
            "부산",
            "거제",
            "통영",
            "남해",
            "여수",
            "고흥",
            "완도",
            "해남",
            "목포",
            "영광",
            "부안",
            "군산",
            "보령",
            "태안",
            "인천",
        ],
    ),
    _theme(
        "east_coast",
        "동해안 7번 국도",
        "고성에서 부산까지 동해안을 따라 버스로",
        "bus_only",
        ["고성", "속초", "양양", "강릉", "동해", "삼척", "울진", "영덕", "포항", "울산", "부산"],
    ),
    _theme(
        "jeju_bus",
        "제주 시내버스 일주",
        "제주시에서 출발해 해안 마을을 시내버스로 한 바퀴",
        "city_bus_only",
        ["제주시", "애월", "한림", "모슬포", "중문", "서귀포", "표선", "성산", "세화", "함덕"],
        round_trip=True,
    ),
    _theme(
        "slow_train",
        "일반열차 전국 여행",
        "KTX 없이 무궁화·ITX로 도는 내일로 스타일",
        "slow_train",
        ["서울", "강릉", "안동", "경주", "부산", "순천", "여수", "전주", "대전"],
        round_trip=True,
    ),
]


def search_places(q: str, limit: int = 10) -> list[Place]:
    q = q.strip()
    hits = [p for p in PLACES.values() if q in p.name or (p.region and q in p.region)]
    hits.sort(key=lambda p: (not p.name.startswith(q), len(p.name)))
    return hits[:limit]
