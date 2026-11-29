"""Provider-agnostic domain models shared by providers, the planner and the API."""

from __future__ import annotations

from datetime import datetime, time
from enum import StrEnum
from typing import Annotated
from uuid import uuid4

from pydantic import AfterValidator, BaseModel, Field, computed_field, model_validator

from ktq.timeutil import as_kst


class Mode(StrEnum):
    WALK = "walk"
    CITY_BUS = "city_bus"  # 시내버스 (간선·지선·좌석·광역 포함)
    VILLAGE_BUS = "village_bus"  # 마을버스
    INTERCITY_BUS = "intercity_bus"  # 시외버스
    EXPRESS_BUS = "express_bus"  # 고속버스
    SUBWAY = "subway"  # 도시철도·광역전철
    TRAIN_HIGH_SPEED = "train_high_speed"  # KTX·SRT·KTX-이음
    TRAIN_NORMAL = "train_normal"  # ITX·무궁화·누리로
    FERRY = "ferry"
    FLIGHT = "flight"
    TAXI = "taxi"


TRANSIT_MODES: frozenset[Mode] = frozenset(Mode) - {Mode.WALK, Mode.TAXI, Mode.FLIGHT}


class Timing(StrEnum):
    """Where a leg's clock times come from — the UI shows it so nobody trusts a guess."""

    SCHEDULED = "scheduled"  # 운영 시간표 (TAGO 열차·고속·시외 등)
    ESTIMATED = "estimated"  # 소요 시간은 실제 경로 기준, 출발 시각은 추정 (ODsay·TMAP 등)
    SYNTHETIC = "synthetic"  # 모의 데이터 (API 키 없음)


_TIMING_RANK = {Timing.SCHEDULED: 0, Timing.ESTIMATED: 1, Timing.SYNTHETIC: 2}


def weakest_timing(timings: list[Timing]) -> Timing:
    return max(timings, key=_TIMING_RANK.__getitem__, default=Timing.ESTIMATED)


# 공개 API 입력 한도: 큰 요청 하나가 서버를 붙잡거나 외부 API 호출 한도를 다 쓰지 않도록
MAX_WAYPOINTS = 30
MAX_SEGMENTS = 40
MAX_PATH_POINTS = 5000


def _sane_datetime(value: datetime) -> datetime:
    if not 2000 <= value.year <= 2100:
        raise ValueError("날짜는 2000년부터 2100년 사이여야 합니다")
    return value


SaneDatetime = Annotated[datetime, AfterValidator(_sane_datetime)]
Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]


def new_id() -> str:
    return uuid4().hex[:12]


class Place(BaseModel):
    name: str = Field(max_length=200)
    lat: Latitude
    lng: Longitude
    region: str | None = Field(None, max_length=100)
    tags: list[str] = Field(default_factory=list, max_length=20)


class Leg(BaseModel):
    mode: Mode
    line: str | None = Field(None, description="노선명 (예: 1002번, 2호선, KTX)")
    trip_ref: str | None = Field(
        None, description="편 식별자 (예: 열차번호) — 결행 제외·실시간 조회용"
    )
    origin: Place
    destination: Place
    depart_at: SaneDatetime
    arrive_at: SaneDatetime
    distance_m: int = 0
    fare_krw: int | None = None
    stop_count: int | None = None
    path: list[tuple[Latitude, Longitude]] = Field(
        default_factory=list, max_length=MAX_PATH_POINTS, description="(lat, lng) 목록"
    )
    timing: Timing = Timing.ESTIMATED
    shaped: bool = Field(
        False, description="path가 실제 도로·보행로 모양인지 (아니면 정류장 사이 직선)"
    )

    @computed_field
    @property
    def duration_min(self) -> int:
        return round((self.arrive_at - self.depart_at).total_seconds() / 60)


class Itinerary(BaseModel):
    id: str = Field(default_factory=new_id)
    provider: str
    legs: list[Leg] = Field(min_length=1, max_length=60)
    quoted_fare_krw: int | None = Field(
        None, description="제공자가 계산한 총요금 (환승 할인 반영). 없으면 구간 요금의 합"
    )
    notes: list[str] = Field(default_factory=list)

    @property
    def transit_legs(self) -> list[Leg]:
        return [leg for leg in self.legs if leg.mode is not Mode.WALK]

    def signature(self) -> tuple[tuple[Mode, str | None], ...]:
        """Route identity ignoring departure time — successive departures of the same lines share it."""
        return tuple((leg.mode, leg.line) for leg in self.transit_legs)

    @computed_field
    @property
    def depart_at(self) -> datetime:
        return self.legs[0].depart_at

    @computed_field
    @property
    def arrive_at(self) -> datetime:
        return self.legs[-1].arrive_at

    @computed_field
    @property
    def duration_min(self) -> int:
        return round((self.arrive_at - self.depart_at).total_seconds() / 60)

    @computed_field
    @property
    def transfers(self) -> int:
        return max(0, len(self.transit_legs) - 1)

    @computed_field
    @property
    def walk_m(self) -> int:
        return sum(leg.distance_m for leg in self.legs if leg.mode is Mode.WALK)

    @computed_field
    @property
    def fare_krw(self) -> int | None:
        if self.quoted_fare_krw is not None:
            return self.quoted_fare_krw
        fares = [leg.fare_krw for leg in self.transit_legs]
        if any(fare is None for fare in fares):
            return None
        return sum(fare for fare in fares if fare is not None)

    @computed_field
    @property
    def modes(self) -> list[Mode]:
        return list(dict.fromkeys(leg.mode for leg in self.transit_legs))

    @computed_field
    @property
    def overnights(self) -> int:
        return (as_kst(self.arrive_at).date() - as_kst(self.depart_at).date()).days

    @computed_field
    @property
    def timing(self) -> Timing:
        """The least reliable timing among the rides (walking alone counts as estimated)."""
        return weakest_timing([leg.timing for leg in self.transit_legs])


class Constraints(BaseModel):
    allowed_modes: set[Mode] = Field(default_factory=lambda: set(TRANSIT_MODES))
    max_walk_m: int = Field(1500, ge=0, le=20_000, description="도보 구간 하나의 최대 거리")
    max_transfers: int | None = Field(None, ge=0, le=10, description="구간당 최대 환승 횟수")
    max_segment_minutes: int | None = Field(
        None, gt=0, le=7 * 24 * 60, description="구간당 최대 소요 시간"
    )
    min_transfer_minutes: int = Field(5, ge=0, le=240, description="환승 최소 여유 시간")
    day_start: time = Field(time(7, 0), description="하루 이동 시작 가능 시각")
    day_end: time = Field(time(22, 0), description="하루 이동 종료 시각")

    @model_validator(mode="after")
    def _check_window(self) -> Constraints:
        if self.day_start >= self.day_end:
            raise ValueError("day_start must be earlier than day_end")
        return self


class TripRequest(BaseModel):
    title: str | None = Field(None, max_length=100)
    theme_id: str | None = Field(None, max_length=50)
    preset_id: str | None = Field(None, max_length=50)
    start: Place
    end: Place | None = Field(None, description="비우면 마지막 경유지에서 종료")
    round_trip: bool = False
    waypoints: list[Place] = Field(default_factory=list, max_length=MAX_WAYPOINTS)
    optimize_order: bool = Field(True, description="경유지 방문 순서를 최적화")
    depart_at: SaneDatetime
    constraints: Constraints = Field(default_factory=Constraints)
    stay_minutes: int = Field(60, ge=0, le=24 * 60, description="경유지마다 머무는 시간")
    backups_per_segment: int = Field(2, ge=0, le=5)


class SegmentStatus(StrEnum):
    PLANNED = "planned"
    DONE = "done"
    UNREACHABLE = "unreachable"


class Segment(BaseModel):
    index: int
    origin: Place
    destination: Place
    earliest_depart_at: SaneDatetime
    primary: Itinerary | None = None
    backups: list[Itinerary] = Field(default_factory=list, max_length=5)
    status: SegmentStatus = SegmentStatus.PLANNED
    overnight_before: bool = False
    notes: list[str] = Field(default_factory=list)


class Disruption(StrEnum):
    MISSED = "missed"  # 놓침
    CANCELLED = "cancelled"  # 결행·운휴
    DELAYED = "delayed"  # 지연
    CLOSED = "closed"  # 정류장·목적지 이용 불가
    MANUAL = "manual"  # 사용자가 직접 재계획


class ReplanRequest(BaseModel):
    current: Place = Field(description="지금 있는 위치")
    now: SaneDatetime
    next_segment_index: int = Field(ge=0, description="아직 끝내지 못한 첫 구간")
    disruption: Disruption = Disruption.MANUAL
    exclude_lines: list[str] = Field(
        default_factory=list,
        max_length=50,
        description="이용 불가 대상: 노선명(운휴), 편명(열차번호), '노선@HH:MM'(버스 한 운행편 결행)",
    )
    skip_waypoints: list[str] = Field(
        default_factory=list, max_length=MAX_WAYPOINTS, description="건너뛸 경유지 이름"
    )
    constraints: Constraints | None = Field(None, description="제약을 완화할 때만 지정")
    note: str | None = Field(None, max_length=500)


class ReplanRecord(BaseModel):
    version: int
    at: datetime
    disruption: Disruption
    from_segment: int
    note: str | None = None


class Plan(BaseModel):
    id: str = Field(default_factory=new_id)
    version: int = 1
    created_at: datetime
    request: TripRequest
    segments: list[Segment] = Field(max_length=MAX_SEGMENTS)
    history: list[ReplanRecord] = Field(default_factory=list, max_length=500)
    excluded: list[str] = Field(
        default_factory=list,
        max_length=200,
        description="재계획 때 이용 불가로 지정한 노선·편 (이후 재계획·백업 전환에도 계속 뺀다)",
    )

    @computed_field
    @property
    def arrive_at(self) -> datetime | None:
        arrivals = [s.primary.arrive_at for s in self.segments if s.primary]
        return arrivals[-1] if arrivals else None

    @computed_field
    @property
    def total_fare_krw(self) -> int:
        return sum(s.primary.fare_krw or 0 for s in self.segments if s.primary)

    @computed_field
    @property
    def warnings(self) -> list[str]:
        return [
            f"{s.origin.name} → {s.destination.name}: 제약 조건을 만족하는 경로가 없습니다"
            for s in self.segments
            if s.status is SegmentStatus.UNREACHABLE
        ]
