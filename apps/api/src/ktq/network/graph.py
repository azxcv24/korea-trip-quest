"""Network graph: how a place reaches stations, transfers between them, and candidate ride chains.

Path search here is time-independent (estimated minutes only). It proposes a handful of distinct
ride chains — "KTX 서울→대전, then 무궁화 대전→전주" — and the provider then fits each chain to a
timetable. Keeping the two apart lets the same topology run on synthetic or real (TAGO) times.
"""

from __future__ import annotations

import heapq
import itertools
from collections import defaultdict
from dataclasses import dataclass
from functools import cached_property

from ktq.domain.models import Constraints, Mode, Place
from ktq.gazetteer import CITY_TAG
from ktq.geo import haversine_km
from ktq.network.model import Node, NodeKind, Ride, Service
from ktq.network.regions import same_metro_area

WALK_M_PER_MIN = 75
WALK_DETOUR = 1.25  # 걷는 거리 / 직선 거리
AT_NODE_KM = 0.15  # 이만큼 가까우면 역·정류장 "앞"으로 본다
CITY_MATCH_KM = 5.0  # 도시 단위 경유지로 인정하는 지명 사전 좌표와의 거리
TRANSFER_RADIUS_KM = 3.0  # 다른 도시라도 이만큼 가까우면 환승 후보
LOCAL_TRANSIT_MAX_KM = 25.0  # 역·터미널까지 시내 교통으로 이어 줄 최대 거리
TRANSFER_PENALTY_MIN = 15.0
MAX_WAIT_PENALTY_MIN = 45.0
DETOUR_FACTOR = 1.6
DETOUR_SLACK_MIN = 60.0


@dataclass(frozen=True)
class Link:
    """Getting between a place (or node) and a node without the network's own services.

    `mode` None means no movement is needed: the place *is* that node's city or stands at it.
    Otherwise it is a walk, or an estimated city bus / subway hop whose exact route is unknown.
    """

    node: Node
    mode: Mode | None
    distance_m: int
    minutes: float


@dataclass(frozen=True)
class Transfer:
    """Moving between two nodes mid-journey (서울역 → 동서울터미널, 목포역 → 목포항)."""

    origin: Node
    destination: Node
    mode: Mode
    distance_m: int
    minutes: float


Step = Ride | Transfer


@dataclass(frozen=True)
class Candidate:
    start: Link
    steps: tuple[Step, ...]
    end: Link
    est_minutes: float

    @property
    def rides(self) -> list[Ride]:
        return [s for s in self.steps if isinstance(s, Ride)]


def local_hop(
    a: tuple[float, float], b: tuple[float, float], km: float, c: Constraints
) -> tuple[Mode, float] | None:
    """Mode and minutes for an unscheduled city hop, if the constraints allow one."""
    if km <= c.max_walk_m / 1000 / WALK_DETOUR:
        return Mode.WALK, km * 1000 * WALK_DETOUR / WALK_M_PER_MIN
    if km > LOCAL_TRANSIT_MAX_KM:
        return None
    if Mode.SUBWAY in c.allowed_modes and same_metro_area(a, b):
        return Mode.SUBWAY, 10 + km * 1.25 / 32 * 60
    if Mode.CITY_BUS in c.allowed_modes:
        return Mode.CITY_BUS, 10 + km * 1.35 / 20 * 60
    return None


class Network:
    def __init__(self, nodes: list[Node], services: list[Service], cities: dict[str, Place]):
        self.nodes: dict[str, Node] = {n.id: n for n in nodes}
        self.services = services
        self.cities = cities
        self.modes: frozenset[Mode] = frozenset(s.mode for s in services)
        self.by_city: dict[str, list[Node]] = defaultdict(list)
        for n in nodes:
            for city in n.cities:
                self.by_city[city].append(n)

        self._dep_offset: dict[str, list[float]] = {}
        self._track_km: dict[str, list[float]] = {}
        self.rides_from: dict[str, list[Ride]] = defaultdict(list)
        for s in services:
            missing = [stop for stop in s.stops if stop not in self.nodes]
            if missing:
                raise ValueError(f"{s.id}: unknown stops {missing}")
            dep, km = [0.0], [0.0]
            for a, b in itertools.pairwise(s.stops):
                d = self.km(self.nodes[a], self.nodes[b]) * s.detour
                km.append(km[-1] + d)
                dep.append(dep[-1] + d / s.speed_kmh * 60 + s.dwell_min)
            self._dep_offset[s.id], self._track_km[s.id] = dep, km
            for i in range(len(s.stops) - 1):
                for j in range(i + 1, len(s.stops)):
                    self.rides_from[s.stops[i]].append(Ride(s, i, j))

    # --- geometry & timing -------------------------------------------------------------------
    @staticmethod
    def km(a: Node | Place, b: Node | Place) -> float:
        return haversine_km(a.lat, a.lng, b.lat, b.lng)

    def depart_offset(self, ride: Ride) -> float:
        """Minutes after the run leaves its first stop until it leaves `ride.board`."""
        return self._dep_offset[ride.service.id][ride.i]

    def arrive_offset(self, ride: Ride) -> float:
        return self._dep_offset[ride.service.id][ride.j] - ride.service.dwell_min

    def ride_minutes(self, ride: Ride) -> float:
        return self.arrive_offset(ride) - self.depart_offset(ride)

    def ride_km(self, ride: Ride) -> float:
        km = self._track_km[ride.service.id]
        return km[ride.j] - km[ride.i]

    def ride_path(self, ride: Ride) -> list[tuple[float, float]]:
        stops = ride.service.stops[ride.i : ride.j + 1]
        return [(self.nodes[s].lat, self.nodes[s].lng) for s in stops]

    def ride_fare(self, ride: Ride) -> int:
        s = ride.service
        if s.flat_fare is not None:
            return s.flat_fare
        return int(round((s.fare_base + s.fare_per_km * self.ride_km(ride)) / 100) * 100)

    # --- reaching the network ----------------------------------------------------------------
    def links(self, place: Place, c: Constraints) -> list[Link]:
        """Nodes a traveller at `place` can start from (or finish at), with how they get there."""
        found: dict[str, Link] = {}
        city = self.cities.get(place.name)
        city_level = (
            CITY_TAG in place.tags and city is not None and self.km(place, city) <= CITY_MATCH_KM
        )
        if city_level:
            # "경주에 간다" = 경주의 역·터미널 어디든 도착. 다른 도시 역에서 시내 교통으로 넘어오는
            # 경로는 만들지 않는다 (걸어서 닿는 곳만 추가).
            for n in self.by_city.get(place.name, []):
                found[n.id] = Link(n, None, 0, 0.0)

        nearby = sorted(
            ((self.km(place, n), n) for n in self.nodes.values() if n.id not in found),
            key=lambda pair: pair[0],
        )
        walkers = transit = 0
        here = (place.lat, place.lng)
        for km, n in nearby:
            if km > LOCAL_TRANSIT_MAX_KM or (walkers >= 6 and transit >= 4):
                break
            if km <= AT_NODE_KM:
                found[n.id] = Link(n, None, 0, 0.0)
                continue
            hop = local_hop(here, (n.lat, n.lng), km, c)
            if hop is None:
                continue
            mode, minutes = hop
            if city_level and mode is not Mode.WALK:
                continue
            if mode is Mode.WALK and walkers < 6:
                walkers += 1
            elif mode is not Mode.WALK and transit < 4:
                transit += 1
            else:
                continue
            distance = round(km * 1000 * (WALK_DETOUR if mode is Mode.WALK else 1.3))
            found[n.id] = Link(n, mode, distance, minutes)
        return list(found.values())

    @cached_property
    def _neighbours(self) -> dict[str, list[tuple[Node, float]]]:
        out: dict[str, list[tuple[Node, float]]] = defaultdict(list)
        for a, b in itertools.combinations(self.nodes.values(), 2):
            km = self.km(a, b)
            if km <= TRANSFER_RADIUS_KM or (set(a.cities) & set(b.cities) and km <= 30):
                out[a.id].append((b, km))
                out[b.id].append((a, km))
        return out

    def transfers(self, node_id: str, c: Constraints) -> list[Transfer]:
        a = self.nodes[node_id]
        out = []
        for b, km in self._neighbours.get(node_id, []):
            hop = local_hop((a.lat, a.lng), (b.lat, b.lng), km, c)
            if hop is None:
                continue
            mode, minutes = hop
            factor = WALK_DETOUR if mode is Mode.WALK else 1.3
            out.append(Transfer(a, b, mode, round(km * 1000 * factor), minutes))
        return out

    def covers(self, origin: Place, destination: Place, mode: Mode) -> bool:
        """True when both places sit on this network's own `mode` services (e.g. 제주 간선버스),
        so a synthetic provider should not invent competing lines between them."""

        def on_mode(p: Place) -> bool:
            for link in self.links(p, Constraints(max_walk_m=1000, allowed_modes={mode})):
                if link.mode is None and any(
                    r.service.mode is mode for r in self.rides_from.get(link.node.id, [])
                ):
                    return True
            return False

        return mode in self.modes and on_mode(origin) and on_mode(destination)

    # --- candidate ride chains ---------------------------------------------------------------
    def candidates(
        self,
        starts: list[Link],
        ends: list[Link],
        c: Constraints,
        max_rides: int = 3,
        k: int = 6,
    ) -> list[Candidate]:
        modes = c.allowed_modes & self.modes
        if not modes:
            return []
        end_at: dict[str, Link] = {}
        for link in ends:
            if link.node.id not in end_at or link.minutes < end_at[link.node.id].minutes:
                end_at[link.node.id] = link

        # 출발 도시의 다른 역·터미널로 가는 탑승은 의미가 없다 (용산에서 타면 청량리에서도 탈 수 있다)
        home = frozenset(s.node.id for s in starts if s.mode is None)
        tie = itertools.count()
        # (cost, tie, node, rides, steps, start, last_line, visited, after_transfer)
        heap: list[tuple[float, int, str, int, tuple[Step, ...], Link, str, frozenset[str], bool]]
        heap = []
        for s in starts:
            item = (s.minutes, next(tie), s.node.id, 0, (), s, "", home | {s.node.id}, False)
            heapq.heappush(heap, item)

        settled: dict[tuple[str, int], int] = defaultdict(int)
        seen: set[tuple[tuple[str, str, str], ...]] = set()
        found: list[Candidate] = []
        pops = 0
        while heap and len(found) < k and pops < 40_000:
            cost, _, node, rides, steps, start, last_line, visited, after_transfer = heapq.heappop(
                heap
            )
            pops += 1
            if rides and not after_transfer and node in end_at:
                ride_steps = [s for s in steps if isinstance(s, Ride)]
                sig = tuple((r.service.line_id, r.board, r.alight) for r in ride_steps)
                if sig not in seen:
                    seen.add(sig)
                    end = end_at[node]
                    found.append(Candidate(start, steps, end, cost + end.minutes))
                continue
            key = (node, rides)
            if settled[key] >= 2:
                continue
            settled[key] += 1

            if rides < max_rides:
                for ride in self.rides_from.get(node, []):
                    s = ride.service
                    if s.mode not in modes or s.line_id == last_line:
                        continue
                    if any(stop in visited for stop in s.stops[ride.i + 1 : ride.j + 1]):
                        continue  # 지나온 역을 다시 지나가는 되돌이 경로
                    if any(stop in end_at for stop in s.stops[ride.i + 1 : ride.j]):
                        continue  # 목적지를 지나쳤다가 돌아오는 경로
                    wait = min(s.headway_min / 2 if not s.departures else 120, MAX_WAIT_PENALTY_MIN)
                    step_cost = self.ride_minutes(ride) + wait
                    if rides:
                        step_cost += TRANSFER_PENALTY_MIN
                    heapq.heappush(
                        heap,
                        (
                            cost + step_cost,
                            next(tie),
                            ride.alight,
                            rides + 1,
                            (*steps, ride),
                            start,
                            s.line_id,
                            visited | set(s.stops[ride.i : ride.j + 1]),
                            False,
                        ),
                    )
            if rides and not after_transfer:
                for t in self.transfers(node, c):
                    if t.destination.id in visited:
                        continue
                    heapq.heappush(
                        heap,
                        (
                            cost + t.minutes,
                            next(tie),
                            t.destination.id,
                            rides,
                            (*steps, t),
                            start,
                            "",
                            visited | {t.destination.id},
                            True,
                        ),
                    )
        found.sort(key=lambda cand: cand.est_minutes)
        if found:
            # 최선보다 한참 느린 후보(되돌아가는 우회 등)는 백업으로도 쓸모가 없다
            limit = found[0].est_minutes * DETOUR_FACTOR + DETOUR_SLACK_MIN
            found = [cand for cand in found if cand.est_minutes <= limit]
        return found


def build_network() -> Network:
    from ktq.gazetteer import PLACES
    from ktq.network.data import build_nodes_and_services

    cities = {name: (p.lat, p.lng, "island" in p.tags) for name, p in PLACES.items()}
    nodes, services = build_nodes_and_services(cities)
    return Network(nodes, services, PLACES)


__all__ = ["Candidate", "Link", "Network", "NodeKind", "Transfer", "build_network", "local_hop"]
