"""Shared test helpers."""

from ktq.config import Settings


def offline_settings(**overrides: object) -> Settings:
    """Settings that ignore the developer's .env, so tests never call real APIs."""
    defaults: dict[str, object] = {"osrm_car_url": None, "osrm_foot_url": None}
    return Settings(_env_file=None, cache_path=":memory:", **{**defaults, **overrides})  # type: ignore[call-arg]
