"""Precompute real paths between the network's stops from OpenStreetMap data (via Overture Maps).

- rail: track geometry and track length between consecutive stations of every rail service
- road: road geometry, length and driving time between consecutive stops of every bus service
- walk: street path and walking length between stations/terminals/ports close enough to walk

Writes public/network/shapes.json.gz, which the planner (src/engine/network/paths.ts) uses for map
lines, ride distances (so times and fares follow real track/road length) and walking transfers.
Pairs it cannot route keep the old straight-line estimate. Run from apps/web:

    pnpm network:dump network.json
    uv run --no-project --with numpy --with scipy --with shapely \
        python scripts/network/build_network_shapes.py network.json <overture-dir> public/network/shapes.json.gz

<overture-dir> holds segment.geojsonl (scripts/extract-overture-korea.py) and local.geojsonl
(scripts/network/extract_local_streets.py). Data © OpenStreetMap contributors, Overture Maps (ODbL).
"""

from __future__ import annotations

import gzip
import json
import math
import sys
import time
from collections import defaultdict
from itertools import pairwise

import numpy as np
import shapely
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

from network import load_network

RAIL_CLASSES = {"standard_gauge", "narrow_gauge", "unknown"}
ROAD_KMH = {"motorway": 95, "trunk": 75, "primary": 55, "secondary": 45, "tertiary": 38}
WALK_MAJOR = {"trunk", "primary", "secondary", "tertiary"}
SNAP_M = {"rail": 1500, "road": 3000, "walk": 600}
SNAP_K = {"rail": 12, "road": 1, "walk": 1}  # 역은 여러 선로가 지나므로 가까운 선로 여럿을 시도
DETOUR = {
    "rail": (2.5, 3),
    "road": (4.0, 10),
    "walk": (3.0, 1),
}  # 허용: 직선×a+b km (도로는 만·강을 돌아감)
WALK_MAX_KM = 3.0
SIMPLIFY = {"rail": 0.00012, "road": 0.00012, "walk": 0.00003}
RAIL_MODES = {"train_high_speed", "train_normal"}
BUS_MODES = {"express_bus", "intercity_bus", "city_bus"}


def meters(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Equirectangular distance between (lon, lat) rows — plenty for edges a few hundred metres long."""
    lat = np.radians((a[:, 1] + b[:, 1]) / 2)
    dx = np.radians(b[:, 0] - a[:, 0]) * np.cos(lat)
    dy = np.radians(b[:, 1] - a[:, 1])
    return 6_371_008.8 * np.hypot(dx, dy)


class Graph:
    def __init__(
        self, name: str, lines: list[np.ndarray], cost_per_m: list[float], min_component: int
    ):
        t0 = time.time()
        sizes = np.array([len(c) for c in lines])
        pts = np.concatenate(lines)
        key = (np.round(pts[:, 0] * 1e7).astype(np.int64) << 31) | np.round(pts[:, 1] * 1e7).astype(
            np.int64
        )
        uniq, first, inv = np.unique(key, return_index=True, return_inverse=True)
        self.coords = pts[first]  # (lon, lat)
        starts = np.concatenate([[0], np.cumsum(sizes)[:-1]])
        mask = np.ones(len(pts), dtype=bool)
        mask[starts + sizes - 1] = False  # no edge from a line's last vertex to the next line
        a, b = inv[:-1][mask[:-1]], inv[1:][mask[:-1]]
        per_m = np.repeat(np.array(cost_per_m), sizes)[:-1][mask[:-1]]
        length = meters(self.coords[a], self.coords[b])
        u, v = np.minimum(a, b), np.maximum(a, b)
        keep = u != v
        u, v, cost, length = u[keep], v[keep], (length * per_m)[keep], length[keep]
        order = np.lexsort((cost, v, u))
        u, v, cost, length = u[order], v[order], cost[order], length[order]
        first_edge = np.ones(len(u), dtype=bool)
        first_edge[1:] = (u[1:] != u[:-1]) | (v[1:] != v[:-1])
        u, v, cost, length = u[first_edge], v[first_edge], cost[first_edge], length[first_edge]
        n = len(self.coords)
        self.matrix = coo_matrix((cost + 1e-9, (u, v)), shape=(n, n)).tocsr()
        _, labels = connected_components(self.matrix, directed=False)
        counts = np.bincount(labels)
        usable = np.flatnonzero(counts[labels] >= min_component)
        self.usable = usable
        lat0 = np.radians(36.5)
        xy = np.column_stack(
            (self.coords[usable, 0] * math.cos(lat0) * 111_320, self.coords[usable, 1] * 110_540)
        )
        self.tree = cKDTree(xy)
        self.lat0 = lat0
        print(
            f"{name}: {n} vertices, {len(u)} edges, {len(usable)} usable ({time.time() - t0:.0f}s)",
            flush=True,
        )

    def snap(self, lat: float, lng: float, max_m: float, k: int = 1) -> list[int]:
        """Up to k nearest usable vertices within max_m (several for stations served by parallel tracks)."""
        d, i = self.tree.query((lng * math.cos(self.lat0) * 111_320, lat * 110_540), k=k)
        d, i = np.atleast_1d(d), np.atleast_1d(i)
        return [int(self.usable[j]) for dist, j in zip(d, i, strict=True) if dist <= max_m]

    def routes(
        self, sources: list[int], targets: dict[str, list[int]], limit: float
    ) -> dict[str, tuple[list[int], float]]:
        """Cheapest path from any source vertex to any vertex of each target."""
        out: dict[str, tuple[list[int], float]] = {}
        for source in sources:
            cost, pred = dijkstra(
                self.matrix, directed=False, indices=source, return_predecessors=True, limit=limit
            )
            for key, ends in targets.items():
                t = min(ends, key=lambda v: cost[v])
                if not np.isfinite(cost[t]) or (key in out and out[key][1] <= cost[t]):
                    continue
                path = [t]
                while path[-1] != source:
                    path.append(int(pred[path[-1]]))
                path.reverse()
                out[key] = (path, float(cost[t]))
        return out


def rows(path: str):
    with open(path) as f:
        for line in f:
            yield json.loads(line)


def polyline(
    graph: Graph, vertices: list[int], tolerance: float
) -> tuple[list[list[float]], float] | None:
    if len(vertices) < 2:
        return None  # both ends snapped to the same point
    xy = graph.coords[vertices]
    km = float(meters(xy[:-1], xy[1:]).sum()) / 1000 if len(xy) > 1 else 0.0
    line = shapely.simplify(shapely.linestrings(xy), tolerance)
    return [[round(lat, 5), round(lng, 5)] for lng, lat in shapely.get_coordinates(line)], km


def main() -> None:
    net, src, dst = load_network(sys.argv[1]), sys.argv[2], sys.argv[3]
    t0 = time.time()

    rail_lines, road_lines, road_cost = [], [], []
    for f in rows(f"{src}/segment.geojsonl"):
        p, coords = f["properties"], np.array(f["geometry"]["coordinates"])
        if p["kind"] == "rail" and p["class"] in RAIL_CLASSES:
            rail_lines.append(coords)
        elif p["kind"] == "road" and p["class"] in ROAD_KMH:
            road_lines.append(coords)
            road_cost.append(60 / (ROAD_KMH[p["class"]] * 1000))  # minutes per metre
    rail = Graph("rail", rail_lines, [1.0] * len(rail_lines), 500)
    road = Graph("road", road_lines, road_cost, 2000)

    # Walking graph: local streets plus the major roads near any node.
    near = np.array([(n.lng, n.lat) for n in net.nodes.values()])

    def close(c: np.ndarray) -> bool:
        lo, hi = c.min(axis=0), c.max(axis=0)
        return bool(
            (
                (near[:, 0] > lo[0] - 0.04)
                & (near[:, 0] < hi[0] + 0.04)
                & (near[:, 1] > lo[1] - 0.03)
                & (near[:, 1] < hi[1] + 0.03)
            ).any()
        )

    walk_lines = [np.array(f["geometry"]["coordinates"]) for f in rows(f"{src}/local.geojsonl")]
    walk_lines += [c for c in road_lines if close(c)]
    walk = Graph("walk", walk_lines, [1.0] * len(walk_lines), 50)

    # Which pairs each kind needs.
    wanted: dict[str, set[tuple[str, str]]] = defaultdict(set)
    for s in net.services:
        kind = "rail" if s.mode in RAIL_MODES else "road" if s.mode in BUS_MODES else None
        if kind:
            for a, b in pairwise(s.stops):
                wanted[kind].add(tuple(sorted((a, b))))
    for a, b, km in net.neighbours:
        if km <= WALK_MAX_KM:
            wanted["walk"].add(tuple(sorted((a, b))))

    graphs = {"rail": rail, "road": road, "walk": walk}
    out: dict[str, dict[str, dict]] = {k: {} for k in graphs}
    for kind, pairs in wanted.items():
        g = graphs[kind]
        snapped = {}
        for node_id in {x for pair in pairs for x in pair}:
            n = net.nodes[node_id]
            v = g.snap(n.lat, n.lng, SNAP_M[kind], SNAP_K[kind])
            if v:
                snapped[node_id] = v
        by_source: dict[str, dict[str, list[int]]] = defaultdict(dict)
        for a, b in pairs:
            if a in snapped and b in snapped:
                by_source[a][b] = snapped[b]
        dropped = 0
        for a, targets in by_source.items():
            limit = {"rail": 700_000, "road": 600.0, "walk": 6_000}[kind]  # m, minutes, m
            for b, (vertices, cost) in g.routes(snapped[a], targets, limit).items():
                line = polyline(g, vertices, SIMPLIFY[kind])
                if line is None:
                    continue
                path, km = line
                na, nb = net.nodes[a], net.nodes[b]
                straight = net.km(na, nb)
                factor, slack = DETOUR[kind]
                if km > straight * factor + slack:  # 엉뚱한 선로·도로에 붙은 경우: 직선 추정을 유지
                    dropped += 1
                    print(
                        f"  {kind} detour rejected: {a}→{b} {km:.0f}km vs straight {straight:.0f}km"
                    )
                    continue
                entry = {"km": round(km, 2), "path": path}
                if kind == "road":
                    entry["min"] = round(cost, 1)
                out[kind][f"{a}|{b}"] = entry
        routed = {tuple(k.split("|")) for k in out[kind]}
        failed = sorted(p for p in pairs if p not in routed)
        if kind != "walk":
            for a, b in failed:
                why = "unsnapped" if a not in snapped or b not in snapped else "no path"
                print(f"  {kind} {why}: {a}–{b}")
        missing = len(pairs) - len(out[kind]) - dropped
        print(
            f"{kind}: {len(out[kind])}/{len(pairs)} pairs routed, {dropped} rejected as detours, {missing} unreachable/unsnapped",
            flush=True,
        )

    payload = {
        "version": 1,
        "attribution": "© OpenStreetMap contributors, Overture Maps Foundation (ODbL)",
        **out,
    }
    with gzip.open(dst, "wt", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    print(f"wrote {dst} in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
