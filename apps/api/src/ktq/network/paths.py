"""Real paths between network stops, precomputed from OpenStreetMap (scripts/build_network_shapes.py).

rail: track geometry and length between consecutive stations · road: road geometry, length and
driving time between bus stops/terminals · walk: street path between nearby stations/terminals.
Data © OpenStreetMap contributors, Overture Maps Foundation (ODbL).
"""

from __future__ import annotations

import gzip
import json
import logging
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Literal

log = logging.getLogger(__name__)

Kind = Literal["rail", "road", "walk"]
DEFAULT_FILE = Path(__file__).with_name("shapes.json.gz")


@dataclass(frozen=True)
class RealPath:
    km: float
    path: tuple[tuple[float, float], ...]  # (lat, lng), from the first node to the second
    minutes: float | None = None  # 도로: 승용차 기준 주행 시간


class RealPaths:
    def __init__(self, data: dict | None = None) -> None:
        data = data or {}
        self._pairs: dict[str, dict[str, dict]] = {
            k: data.get(k, {}) for k in ("rail", "road", "walk")
        }

    def __len__(self) -> int:
        return sum(len(v) for v in self._pairs.values())

    def get(self, kind: Kind, a: str, b: str) -> RealPath | None:
        pairs = self._pairs[kind]
        entry, reverse = pairs.get(f"{a}|{b}"), False
        if entry is None:
            entry, reverse = pairs.get(f"{b}|{a}"), True
        if entry is None:
            return None
        points = [(lat, lng) for lat, lng in entry["path"]]
        if reverse:
            points.reverse()
        return RealPath(km=entry["km"], path=tuple(points), minutes=entry.get("min"))


@lru_cache(maxsize=4)
def load_real_paths(path: Path = DEFAULT_FILE) -> RealPaths:
    try:
        with gzip.open(path, "rt", encoding="utf-8") as f:
            return RealPaths(json.load(f))
    except FileNotFoundError:
        log.warning("no real path data at %s; using straight-line estimates", path)
        return RealPaths()
