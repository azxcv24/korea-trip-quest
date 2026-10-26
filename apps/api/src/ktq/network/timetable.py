"""Timetable sources: when do runs of a service leave one stop and reach another on a given day."""

from __future__ import annotations

import hashlib
import logging
import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING, Protocol

from ktq.domain.models import Mode, Timing
from ktq.network.model import Ride
from ktq.providers.http import UpstreamError
from ktq.timeutil import KST

if TYPE_CHECKING:
    from ktq.network.graph import Network

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Run:
    depart_at: datetime
    arrive_at: datetime
    line: str
    trip_ref: str | None
    fare_krw: int | None
    timing: Timing
    mode: Mode | None = None  # 실제 시간표가 등급을 알려 주면 (KTX/무궁화) 그것으로 덮어쓴다
    note: str | None = None


class TimetableSource(Protocol):
    name: str

    async def runs(self, ride: Ride, day: date) -> list[Run] | None:
        """Runs boarding at `ride.board` on `day` and reaching `ride.alight`, by departure.

        None means "this source cannot answer for this ride" (e.g. a station it does not know),
        so the next source is tried; an empty list means it answered: there is no service.
        """
        ...


def _seed(text: str) -> int:
    return int(hashlib.sha1(text.encode()).hexdigest()[:8], 16)


class SyntheticTimetable:
    """Deterministic timetable from each service's headway, speed and service hours."""

    name = "synthetic"

    def __init__(self, network: Network) -> None:
        self.net = network

    async def runs(self, ride: Ride, day: date) -> list[Run]:
        s = ride.service
        if s.departures:
            starts = [datetime.combine(day, t, KST) for t in s.departures]
        else:
            first = datetime.combine(day, s.first, KST)
            last = datetime.combine(day, s.last, KST)
            first += timedelta(minutes=_seed(s.line_id) % max(1, min(s.headway_min, 30)))
            count = max(0, math.floor((last - first).total_seconds() / 60 / s.headway_min) + 1)
            starts = [first + timedelta(minutes=s.headway_min * k) for k in range(count)]

        dep_off = timedelta(minutes=self.net.depart_offset(ride))
        arr_off = timedelta(minutes=self.net.arrive_offset(ride))
        fare = self.net.ride_fare(ride)
        out = []
        for k, t0 in enumerate(starts):
            dep = (t0 + dep_off).replace(second=0, microsecond=0)
            arr = (t0 + arr_off).replace(second=0, microsecond=0) + timedelta(minutes=1)
            trip = f"{s.trip_prefix} {s.number_base + 2 * k}" if s.trip_prefix else None
            out.append(Run(dep, arr, s.line, trip, fare, Timing.SYNTHETIC))
        return out


class TimetableRouter:
    """Ask live sources first (TAGO 등) and fall back to the synthetic timetable."""

    def __init__(self, synthetic: SyntheticTimetable, live: list[TimetableSource] | None = None):
        self.synthetic = synthetic
        self.live = live or []

    @property
    def names(self) -> list[str]:
        return [s.name for s in self.live] + [self.synthetic.name]

    async def runs(self, ride: Ride, day: date) -> list[Run]:
        for source in self.live:
            try:
                runs = await source.runs(ride, day)
            except UpstreamError as e:
                log.warning("timetable %s failed for %s: %s", source.name, ride.service.id, e)
                continue
            if runs is not None:
                return runs
        return await self.synthetic.runs(ride, day)
