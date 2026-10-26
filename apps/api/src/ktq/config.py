"""Runtime settings, read from the environment (prefix KTQ_) or apps/api/.env."""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="KTQ_", env_file=".env", extra="ignore")

    # 도시 내 모의 교통(시내·마을버스, 지하철). None이면 ODsay·TMAP 키가 없을 때만 켠다.
    use_mock: bool | None = None
    cors_origins: list[str] = ["http://localhost:3000"]

    kakao_rest_api_key: str | None = None
    odsay_api_key: str | None = None
    tmap_app_key: str | None = None
    tago_service_key: str | None = None

    # 공공 시간표 캐시 (TAGO). ":memory:"면 저장하지 않는다.
    cache_path: str = ".cache/ktq.sqlite3"
    http_timeout_s: float = 10.0
    # 이 거리(직선 km)까지만 ODsay·TMAP 도시 내 경로를 묻는다. 그 너머는 자체 노선망이 맡는다.
    city_route_max_km: float = 60.0
