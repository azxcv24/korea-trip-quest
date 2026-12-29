"""The transit network as dumped by `pnpm network:dump network.json` (scripts/dump-network.ts)."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass


@dataclass(frozen=True)
class Node:
    id: str
    name: str
    kind: str  # rail | bus | port | stop
    lat: float
    lng: float
    cities: list[str]
    tago_names: list[str]
    hub: bool


@dataclass(frozen=True)
class Service:
    id: str
    mode: str
    stops: list[str]


@dataclass(frozen=True)
class Network:
    nodes: dict[str, Node]
    services: list[Service]
    neighbours: list[tuple[str, str, float]]  # stations within walking-transfer reach, straight km

    @staticmethod
    def km(a: Node, b: Node) -> float:
        """Great-circle distance, same formula as src/engine/geo.ts."""
        p1, p2 = math.radians(a.lat), math.radians(b.lat)
        dp, dl = p2 - p1, math.radians(b.lng - a.lng)
        h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
        return 2 * 6371.0088 * math.asin(math.sqrt(h))


def load_network(path: str) -> Network:
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    return Network(
        nodes={n["id"]: Node(**n) for n in data["nodes"]},
        services=[Service(**s) for s in data["services"]],
        neighbours=[(a, b, km) for a, b, km in data["neighbours"]],
    )
