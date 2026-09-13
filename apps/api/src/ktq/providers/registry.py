"""Assemble the active route providers from settings."""

from ktq.config import Settings
from ktq.providers.base import RouteProvider
from ktq.providers.mock import MockProvider


def build_providers(settings: Settings) -> list[RouteProvider]:
    providers: list[RouteProvider] = []
    # Real adapters (Kakao 대중교통, TMAP, ODsay, TAGO 시간표 그래프) register here once keys are set.
    if settings.use_mock or not providers:
        providers.append(MockProvider())
    return providers
