"""Kakao Local keyword search (장소 검색).

https://developers.kakao.com/docs/latest/ko/local/dev-guide#search-by-keyword
약관상 결과를 저장할 수 없으므로 캐시하지 않는다. 고른 장소의 좌표는 사용자의 계획에만 들어간다.
"""

from __future__ import annotations

from typing import Any

import httpx
from pydantic import ValidationError

from ktq.domain.models import Place
from ktq.providers.http import UpstreamError, request_json

KEYWORD_URL = "https://dapi.kakao.com/v2/local/search/keyword.json"

_PROVINCES = {
    "서울특별시": "서울", "부산광역시": "부산", "대구광역시": "대구", "인천광역시": "인천",
    "광주광역시": "광주", "대전광역시": "대전", "울산광역시": "울산", "세종특별자치시": "세종",
    "경기도": "경기", "강원특별자치도": "강원", "강원도": "강원", "충청북도": "충북", "충청남도": "충남",
    "전북특별자치도": "전북", "전라북도": "전북", "전라남도": "전남", "경상북도": "경북",
    "경상남도": "경남", "제주특별자치도": "제주",
}  # fmt: skip
_ISLAND_COUNTIES = ("울릉군",)


def region_of(address: str) -> str | None:
    """'강원특별자치도 강릉시 교동 …' → '강원 강릉시'."""
    parts = address.split()
    if not parts:
        return None
    province = _PROVINCES.get(parts[0], parts[0])
    return f"{province} {parts[1]}" if len(parts) > 1 else province


def to_place(doc: dict[str, Any]) -> Place | None:
    try:
        lat, lng = float(doc["y"]), float(doc["x"])
        name = str(doc["place_name"]).strip()
    except (KeyError, TypeError, ValueError):
        return None
    address = str(doc.get("road_address_name") or doc.get("address_name") or "")
    region = region_of(str(doc.get("address_name") or address))
    tags = ["kakao"]
    if code := doc.get("category_group_code"):
        tags.append(str(code))
    if (region or "").startswith("제주") or any(c in address for c in _ISLAND_COUNTIES):
        tags.append("island")
    try:
        return Place(name=name, lat=lat, lng=lng, region=region, tags=tags)
    except ValidationError:
        return None  # 좌표·이름이 이상한 결과는 버린다


class KakaoLocal:
    name = "kakao-local"

    def __init__(self, client: httpx.AsyncClient, rest_api_key: str) -> None:
        self.client = client
        self.key = rest_api_key

    async def search(self, query: str, size: int = 10) -> list[Place]:
        data = await request_json(
            self.client,
            "kakao",
            "GET",
            KEYWORD_URL,
            params={"query": query, "size": max(1, min(15, size))},
            headers={"Authorization": f"KakaoAK {self.key}"},
        )
        docs = data.get("documents") if isinstance(data, dict) else None
        if not isinstance(docs, list):
            raise UpstreamError("kakao", f"예상하지 못한 응답: {str(data)[:200]}")
        return [p for doc in docs if isinstance(doc, dict) and (p := to_place(doc))]
