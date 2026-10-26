"""Shared test helpers."""

from ktq.config import Settings


def offline_settings(**overrides: object) -> Settings:
    """Settings that ignore the developer's .env, so tests never call real APIs."""
    return Settings(_env_file=None, cache_path=":memory:", **overrides)  # type: ignore[call-arg]
