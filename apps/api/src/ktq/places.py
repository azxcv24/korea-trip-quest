"""Place search: the built-in city gazetteer first, then Kakao Local when a key is configured."""

from __future__ import annotations

import logging

from ktq.domain.models import Place
from ktq.gazetteer import search_places
from ktq.geo import distance_km
from ktq.providers.http import UpstreamError
from ktq.providers.kakao import KakaoLocal

log = logging.getLogger(__name__)


def _same(a: Place, b: Place) -> bool:
    return a.name == b.name and distance_km(a, b) < 0.3


class PlaceSearch:
    def __init__(self, kakao: KakaoLocal | None = None) -> None:
        self.kakao = kakao

    async def search(self, q: str, limit: int = 10) -> list[Place]:
        local = search_places(q, limit)
        if self.kakao is None:
            return local
        try:
            remote = await self.kakao.search(q, size=limit)
        except UpstreamError as e:
            log.warning("place search fell back to the gazetteer: %s", e)
            return local
        term = q.strip()
        # 도시 이름("강릉")은 테마·노선망이 도시 단위로 다루므로 맨 앞에 둔다
        out = [p for p in local if p.name.startswith(term)][:3]
        for p in [*remote, *local]:
            if not any(_same(p, o) for o in out):
                out.append(p)
        return out[:limit]
