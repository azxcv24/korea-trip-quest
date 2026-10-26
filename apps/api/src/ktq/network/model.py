"""Static transit network: stations/terminals (nodes) and the services that run between them.

Topology comes from real lines (철도 노선·정차역, 제주 간선버스, 연안여객 항로). Clock times come from a
`TimetableSource` — public timetables (TAGO) when a key is configured, otherwise a deterministic
synthetic timetable built from each service's headway and speed.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import time
from enum import StrEnum

from ktq.domain.models import Mode, Place


class NodeKind(StrEnum):
    RAIL = "rail"  # 철도역
    BUS = "bus"  # 고속·시외버스터미널
    PORT = "port"  # 여객선터미널
    STOP = "stop"  # 시내·간선버스 주요 정류장 (제주 등)


@dataclass(frozen=True)
class Node:
    id: str
    name: str
    kind: NodeKind
    lat: float
    lng: float
    cities: tuple[str, ...] = ()  # 이 노드로 "도착한 것으로 치는" 지명 사전 도시들
    tago_names: tuple[str, ...] = ()  # TAGO 역·터미널 이름 (비우면 표시 이름 기준으로 찾음)
    express: bool = False  # 고속버스 운행 터미널
    intercity: bool = True  # 시외버스 운행 터미널
    hub: bool = False  # 고속버스 거점 (서울·부산·대구·광주·대전·인천)

    def place(self) -> Place:
        return Place(name=self.name, lat=self.lat, lng=self.lng, region=None, tags=[self.kind])


@dataclass(frozen=True)
class Service:
    """One direction of a stopping pattern. Every run of the service calls at every stop."""

    id: str  # "ktx-gyeongbu:down" — the part before ':' identifies the line
    mode: Mode
    line: str  # 표시용 노선명 (KTX, 무궁화호, 202번, 목포→제주 여객선 …)
    stops: tuple[str, ...]  # node ids, in travel order
    speed_kmh: float  # 정차 시간을 뺀 평균 운행 속도
    detour: float = 1.25  # 실제 운행 거리 / 직선 거리
    dwell_min: float = 2.0
    headway_min: int = 60
    first: time = time(6, 0)  # 첫 정류장 출발 기준 첫차
    last: time = time(21, 0)  # 첫 정류장 출발 기준 막차
    departures: tuple[time, ...] = ()  # 고정 출발 시각 (여객선 등). 있으면 headway 대신 사용
    fare_base: int = 0
    fare_per_km: float = 0.0
    flat_fare: int | None = None  # 시내버스 균일 요금
    trip_prefix: str | None = None  # 열차번호 접두어 ("KTX" → "KTX 101")
    number_base: int = 100
    tags: frozenset[str] = field(default_factory=frozenset)

    @property
    def line_id(self) -> str:
        return self.id.split(":", 1)[0]


@dataclass(frozen=True)
class Ride:
    """Boarding `service` at stop index `i` and alighting at stop index `j` (i < j)."""

    service: Service
    i: int
    j: int

    @property
    def board(self) -> str:
        return self.service.stops[self.i]

    @property
    def alight(self) -> str:
        return self.service.stops[self.j]
