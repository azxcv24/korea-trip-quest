"""Runtime settings, read from the environment (prefix KTQ_) or apps/api/.env."""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="KTQ_", env_file=".env", extra="ignore")

    use_mock: bool = True
    cors_origins: list[str] = ["http://localhost:3000"]

    kakao_rest_api_key: str | None = None
    odsay_api_key: str | None = None
    tmap_app_key: str | None = None
    tago_service_key: str | None = None
