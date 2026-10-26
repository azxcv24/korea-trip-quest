import pytest
from support import offline_settings

from ktq.planner.engine import Planner
from ktq.providers.registry import build_services


@pytest.fixture
def planner() -> Planner:
    return Planner(build_services(offline_settings()).providers)
