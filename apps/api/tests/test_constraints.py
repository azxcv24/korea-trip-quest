from datetime import datetime, timedelta

from ktq.domain.constraints import PRESETS_BY_ID, violations
from ktq.domain.models import Itinerary, Leg, Mode, Place
from ktq.timeutil import KST

A = Place(name="A", lat=37.5, lng=127.0)
B = Place(name="B", lat=37.6, lng=127.1)
T0 = datetime(2026, 10, 3, 9, 0, tzinfo=KST)


def leg(mode: Mode, start_min: int, end_min: int, distance_m: int = 1000) -> Leg:
    return Leg(
        mode=mode,
        origin=A,
        destination=B,
        depart_at=T0 + timedelta(minutes=start_min),
        arrive_at=T0 + timedelta(minutes=end_min),
        distance_m=distance_m,
    )


def test_city_bus_only_rejects_train() -> None:
    c = PRESETS_BY_ID["city_bus_only"].constraints
    ok = Itinerary(provider="t", legs=[leg(Mode.WALK, 0, 5, 300), leg(Mode.CITY_BUS, 10, 40)])
    bad = Itinerary(provider="t", legs=[leg(Mode.TRAIN_NORMAL, 10, 40)])
    assert violations(ok, c) == []
    assert violations(bad, c)


def test_long_walk_and_tight_transfer_are_violations() -> None:
    c = PRESETS_BY_ID["all_transit"].constraints
    it = Itinerary(
        provider="t",
        legs=[leg(Mode.WALK, 0, 40, 3000), leg(Mode.CITY_BUS, 40, 60), leg(Mode.SUBWAY, 62, 80)],
    )
    assert len(violations(it, c)) == 2


def test_leg_outside_daily_window() -> None:
    c = PRESETS_BY_ID["all_transit"].constraints  # 07:00–22:00
    it = Itinerary(provider="t", legs=[leg(Mode.EXPRESS_BUS, 12 * 60, 14 * 60)])  # 21:00 → 23:00
    assert violations(it, c)
