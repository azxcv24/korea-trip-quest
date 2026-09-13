"""Hard constraints: itinerary validation and built-in presets."""

from datetime import datetime, time, timedelta
from itertools import pairwise

from pydantic import BaseModel

from ktq.domain.models import TRANSIT_MODES, Constraints, Itinerary, Mode
from ktq.timeutil import KST, as_kst

MODE_LABELS: dict[Mode, str] = {
    Mode.WALK: "도보",
    Mode.CITY_BUS: "시내버스",
    Mode.VILLAGE_BUS: "마을버스",
    Mode.INTERCITY_BUS: "시외버스",
    Mode.EXPRESS_BUS: "고속버스",
    Mode.SUBWAY: "지하철",
    Mode.TRAIN_HIGH_SPEED: "고속열차",
    Mode.TRAIN_NORMAL: "일반열차",
    Mode.FERRY: "여객선",
    Mode.FLIGHT: "항공",
    Mode.TAXI: "택시",
}


def violations(it: Itinerary, c: Constraints) -> list[str]:
    """Every reason the itinerary breaks the constraints; empty means it is allowed."""
    found: list[str] = []
    for leg in it.legs:
        if leg.mode is Mode.WALK:
            if leg.distance_m > c.max_walk_m:
                found.append(f"도보 {leg.distance_m}m가 허용치 {c.max_walk_m}m를 넘습니다")
        elif leg.mode not in c.allowed_modes:
            found.append(f"허용되지 않은 수단: {MODE_LABELS[leg.mode]}")

    transit = it.transit_legs
    for leg in transit:
        depart, arrive = as_kst(leg.depart_at), as_kst(leg.arrive_at)
        opens = datetime.combine(depart.date(), c.day_start, KST)
        closes = datetime.combine(depart.date(), c.day_end, KST)
        if depart < opens or arrive > closes:
            found.append(
                f"{leg.line or MODE_LABELS[leg.mode]} 운행이 이동 가능 시간대를 벗어납니다"
            )

    gap = timedelta(minutes=c.min_transfer_minutes)
    for prev, nxt in pairwise(transit):
        if nxt.depart_at - prev.arrive_at < gap:
            found.append(f"환승 여유가 {c.min_transfer_minutes}분 미만입니다")

    if c.max_transfers is not None and it.transfers > c.max_transfers:
        found.append(f"환승 {it.transfers}회가 허용치 {c.max_transfers}회를 넘습니다")
    if c.max_segment_minutes is not None and it.duration_min > c.max_segment_minutes:
        found.append(f"소요 {it.duration_min}분이 허용치 {c.max_segment_minutes}분을 넘습니다")
    return found


class ConstraintPreset(BaseModel):
    id: str
    label: str
    description: str
    constraints: Constraints


_BUSES = {Mode.CITY_BUS, Mode.VILLAGE_BUS, Mode.INTERCITY_BUS, Mode.EXPRESS_BUS}
_TRAINS = {Mode.TRAIN_HIGH_SPEED, Mode.TRAIN_NORMAL}

PRESETS: list[ConstraintPreset] = [
    ConstraintPreset(
        id="all_transit",
        label="모든 대중교통",
        description="기차·버스·지하철·여객선을 자유롭게 조합",
        constraints=Constraints(),
    ),
    ConstraintPreset(
        id="city_bus_only",
        label="시내버스만",
        description="시내·마을버스만 갈아타며 이동하는 챌린지. 첫차부터 막차까지 길게 이동",
        constraints=Constraints(
            allowed_modes={Mode.CITY_BUS, Mode.VILLAGE_BUS},
            max_walk_m=2000,
            day_start=time(5, 30),
            day_end=time(23, 0),
        ),
    ),
    ConstraintPreset(
        id="train_only",
        label="기차만",
        description="KTX·ITX·무궁화 등 철도만 이용 (역까지는 도보)",
        constraints=Constraints(allowed_modes=_TRAINS, max_walk_m=3000, min_transfer_minutes=10),
    ),
    ConstraintPreset(
        id="slow_train",
        label="일반열차만",
        description="KTX·SRT 없이 ITX·무궁화로만 (내일로 스타일)",
        constraints=Constraints(
            allowed_modes={Mode.TRAIN_NORMAL}, max_walk_m=3000, min_transfer_minutes=10
        ),
    ),
    ConstraintPreset(
        id="bus_only",
        label="버스만",
        description="시내·마을·시외·고속버스만",
        constraints=Constraints(allowed_modes=_BUSES, max_walk_m=2000),
    ),
    ConstraintPreset(
        id="no_high_speed",
        label="고속열차 없이",
        description="KTX·SRT를 뺀 모든 대중교통",
        constraints=Constraints(allowed_modes=set(TRANSIT_MODES - {Mode.TRAIN_HIGH_SPEED})),
    ),
]

PRESETS_BY_ID: dict[str, ConstraintPreset] = {p.id: p for p in PRESETS}
