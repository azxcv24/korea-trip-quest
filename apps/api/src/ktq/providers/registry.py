"""Assemble route providers, timetables and place search from settings.

키 없음  → 노선망(합성 시간표) + 도시 내 모의 교통 + 내장 지명 사전
TAGO    → 노선망의 열차·고속·시외 시각을 실제 시간표로
ODsay·TMAP → 도시 내 경로를 실제 노선으로 (모의 교통은 자동으로 꺼짐)
Kakao   → 장소 검색
"""

from __future__ import annotations

from dataclasses import dataclass, field

import httpx
from pydantic import BaseModel

from ktq.cache import Cache
from ktq.config import Settings
from ktq.network.graph import Network, build_network
from ktq.network.timetable import SyntheticTimetable, TimetableRouter, TimetableSource
from ktq.places import PlaceSearch
from ktq.providers.base import RouteProvider
from ktq.providers.http import build_client
from ktq.providers.kakao import KakaoLocal
from ktq.providers.mock import MockProvider
from ktq.providers.network import NetworkProvider
from ktq.providers.odsay import OdsayProvider
from ktq.providers.tago import TagoClient, TagoTimetable
from ktq.providers.tmap import TmapProvider
from ktq.shapes import OsrmRouter, Shaper


class SourceInfo(BaseModel):
    id: str
    label: str
    role: str  # "places" | "city" | "intercity" | "timetable" | "shapes"
    live: bool  # 실제 데이터인가 (False = 모의·내장 데이터)


@dataclass
class Services:
    providers: list[RouteProvider]
    places: PlaceSearch
    network: Network
    sources: list[SourceInfo]
    shaper: Shaper = field(default_factory=lambda: Shaper(None))
    client: httpx.AsyncClient | None = None
    cache: Cache | None = None
    _closed: bool = field(default=False, repr=False)

    async def aclose(self) -> None:
        if self._closed:
            return
        self._closed = True
        if self.client is not None:
            await self.client.aclose()
        if self.cache is not None:
            self.cache.close()


def build_services(settings: Settings) -> Services:
    keys = [
        settings.kakao_rest_api_key,
        settings.tago_service_key,
        settings.odsay_api_key,
        settings.tmap_app_key,
    ]
    osrm = settings.osrm_car_url or settings.osrm_foot_url
    client = build_client(settings.http_timeout_s) if any(keys) or osrm else None
    cache = Cache(settings.cache_path)

    network = build_network()
    sources: list[SourceInfo] = []

    live: list[TimetableSource] = []
    if settings.tago_service_key and client is not None:
        tago = TagoClient(client, settings.tago_service_key, cache)
        live.append(TagoTimetable(tago, network))
        sources.append(
            SourceInfo(id="tago", label="TAGO 열차·고속·시외 시간표", role="timetable", live=True)
        )
    sources.append(
        SourceInfo(
            id="network",
            label="자체 노선망 (철도·고속/시외버스·여객선·제주 간선버스)",
            role="intercity",
            live=False,
        )
    )
    if not live:
        sources.append(
            SourceInfo(id="synthetic-timetable", label="합성 시간표", role="timetable", live=False)
        )
    providers: list[RouteProvider] = [
        NetworkProvider(network, TimetableRouter(SyntheticTimetable(network), live))
    ]

    if settings.odsay_api_key and client is not None:
        providers.append(OdsayProvider(client, settings.odsay_api_key, settings.city_route_max_km))
        sources.append(SourceInfo(id="odsay", label="ODsay 도시 내 경로", role="city", live=True))
    # TMAP 무료 한도는 하루 10건이라 ODsay가 없을 때만 쓴다
    if settings.tmap_app_key and not settings.odsay_api_key and client is not None:
        providers.append(TmapProvider(client, settings.tmap_app_key, settings.city_route_max_km))
        sources.append(SourceInfo(id="tmap", label="TMAP 대중교통 경로", role="city", live=True))

    has_city = settings.odsay_api_key or settings.tmap_app_key
    use_mock = settings.use_mock if settings.use_mock is not None else not has_city
    if use_mock:
        providers.append(MockProvider(covered=network.covers))
        sources.append(
            SourceInfo(
                id="mock",
                label="도시 내 모의 교통 (시내·마을버스, 지하철)",
                role="city",
                live=False,
            )
        )

    kakao = None
    if settings.kakao_rest_api_key and client is not None:
        kakao = KakaoLocal(client, settings.kakao_rest_api_key)
        sources.append(
            SourceInfo(id="kakao-local", label="카카오 장소 검색", role="places", live=True)
        )
    else:
        sources.append(
            SourceInfo(id="gazetteer", label="내장 도시 목록", role="places", live=False)
        )

    shaper = Shaper(None)
    if osrm and client is not None:
        shaper = Shaper(OsrmRouter(client, cache, settings.osrm_car_url, settings.osrm_foot_url))
        sources.append(
            SourceInfo(id="osrm", label="OSM 도로·보행로 경로선 (OSRM)", role="shapes", live=True)
        )

    return Services(
        providers=providers,
        shaper=shaper,
        places=PlaceSearch(kakao),
        network=network,
        sources=sources,
        client=client,
        cache=cache,
    )


def build_providers(settings: Settings) -> list[RouteProvider]:
    """Route providers only (kept for scripts and tests)."""
    return build_services(settings).providers
