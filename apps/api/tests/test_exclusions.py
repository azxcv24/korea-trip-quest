from datetime import datetime

import pytest

from ktq.domain.constraints import PRESETS_BY_ID
from ktq.domain.models import Disruption, Plan, ReplanRequest, SegmentStatus, TripRequest
from ktq.planner.engine import Planner, run_keys
from ktq.planner.themes import PLACES
from ktq.providers.mock import MockProvider
from ktq.timeutil import KST, as_kst

DEPART = datetime(2026, 10, 3, 8, 0, tzinfo=KST)


@pytest.fixture
def planner() -> Planner:
    return Planner([MockProvider()])


async def single_line_trip(planner: Planner) -> Plan:
    # 제주시 → 애월 by city bus only is served by exactly one mock line.
    return await planner.build(
        TripRequest(
            start=PLACES["제주시"],
            end=PLACES["애월"],
            depart_at=DEPART,
            constraints=PRESETS_BY_ID["city_bus_only"].constraints,
        )
    )


def cancel(exclude: str) -> ReplanRequest:
    return ReplanRequest(
        current=PLACES["제주시"],
        now=DEPART,
        next_segment_index=0,
        disruption=Disruption.CANCELLED,
        exclude_lines=[exclude],
    )


async def test_cancelling_one_bus_run_keeps_later_runs_of_the_line(planner: Planner) -> None:
    plan = await single_line_trip(planner)
    first = plan.segments[0].primary
    assert first is not None
    bus = first.transit_legs[0]
    run = f"{bus.line}@{as_kst(bus.depart_at):%H:%M}"
    assert run in run_keys(bus)

    seg = (await planner.replan(plan, cancel(run))).segments[0]
    assert seg.status is SegmentStatus.PLANNED
    assert seg.primary is not None
    assert all(run not in run_keys(leg) for leg in seg.primary.transit_legs)
    assert bus.line in {leg.line for leg in seg.primary.transit_legs}


async def test_suspending_the_whole_line_removes_every_run(planner: Planner) -> None:
    plan = await single_line_trip(planner)
    first = plan.segments[0].primary
    assert first is not None
    line = first.transit_legs[0].line
    assert line is not None

    seg = (await planner.replan(plan, cancel(line))).segments[0]
    assert seg.status is SegmentStatus.UNREACHABLE
