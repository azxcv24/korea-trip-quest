"""Check the configured upstream APIs with real keys.

    uv run python -m ktq.probe            # 키가 있는 것 전부
    uv run python -m ktq.probe tago odsay # 골라서

어댑터는 공식 문서의 응답 형식으로 작성했다. 실제 키로 이 스크립트를 돌려 형식이 맞는지,
노선망의 역·터미널 이름이 TAGO 목록과 맞는지 확인한다. 결과는 저장하지 않는다.
"""

from __future__ import annotations

import asyncio
import sys
from datetime import datetime, timedelta

from ktq.cache import Cache
from ktq.config import Settings
from ktq.domain.constraints import PRESETS_BY_ID
from ktq.domain.models import Itinerary, Place
from ktq.gazetteer import PLACES
from ktq.network.graph import NodeKind, build_network
from ktq.providers.base import RouteQuery
from ktq.providers.http import UpstreamError, build_client
from ktq.providers.kakao import KakaoLocal
from ktq.providers.odsay import OdsayProvider
from ktq.providers.tago import EXPRESS, SUBURBS, TagoClient, resolve
from ktq.providers.tmap import TmapProvider
from ktq.timeutil import KST

SEOUL_STATION = Place(name="서울역", lat=37.5547, lng=126.9707)
GANGNAM = Place(name="강남역", lat=37.4979, lng=127.0276)


def ok(msg: str) -> None:
    print(f"  ✓ {msg}")


def bad(msg: str) -> None:
    print(f"  ✗ {msg}")


def show(it: Itinerary) -> None:
    legs = " → ".join(f"{leg.mode.value}:{leg.line or ''}" for leg in it.legs)
    print(f"    {it.depart_at:%H:%M}–{it.arrive_at:%H:%M} {it.fare_krw}원 [{it.timing}] {legs}")


def tomorrow_8am() -> datetime:
    now = datetime.now(KST)
    return datetime.combine(now.date() + timedelta(days=1), datetime.min.time(), KST).replace(
        hour=8
    )


async def probe_kakao(s: Settings) -> None:
    async with build_client(s.http_timeout_s) as client:
        places = await KakaoLocal(client, s.kakao_rest_api_key or "").search("강릉역", 5)
    ok(f"{len(places)}건: " + ", ".join(f"{p.name}({p.region})" for p in places[:5]))


async def probe_tago(s: Settings) -> None:
    net = build_network()
    async with build_client(s.http_timeout_s) as client:
        tago = TagoClient(client, s.tago_service_key or "", Cache())
        stations = await tago.train_stations()
        ok(f"열차역 {len(stations)}곳")
        rail = [n for n in net.nodes.values() if n.kind is NodeKind.RAIL]
        missing = [n.name for n in rail if not resolve(n, stations)]
        (bad if missing else ok)(f"노선망 철도역 {len(rail) - len(missing)}/{len(rail)} 매칭")
        if missing:
            print(f"    TAGO에서 못 찾은 역 (data.py의 TAGO 역명을 고칠 것): {', '.join(missing)}")

        for service, label in ((EXPRESS, "고속"), (SUBURBS, "시외")):
            terminals = await tago.terminals(service)
            nodes = [
                n
                for n in net.nodes.values()
                if n.kind is NodeKind.BUS and (n.express if service == EXPRESS else n.intercity)
            ]
            missing = [n.name for n in nodes if not resolve(n, terminals)]
            (bad if missing else ok)(
                f"{label}버스 터미널 {len(terminals)}곳, 노선망 {len(nodes) - len(missing)}/{len(nodes)} 매칭"
            )
            if missing:
                print(f"    못 찾은 터미널: {', '.join(missing)}")

        day = tomorrow_8am().date()
        seoul, busan = stations.get("서울"), stations.get("부산")
        if seoul and busan:
            rows = await tago.trains(seoul, busan, day)
            ok(f"서울→부산 {day} 열차 {len(rows)}편")
            for row in rows[:3]:
                print(f"    {row}")


async def probe_routes(s: Settings, name: str) -> None:
    q = RouteQuery(
        origin=SEOUL_STATION,
        destination=GANGNAM,
        depart_at=tomorrow_8am(),
        constraints=PRESETS_BY_ID["all_transit"].constraints,
    )
    async with build_client(s.http_timeout_s) as client:
        provider = (
            OdsayProvider(client, s.odsay_api_key or "")
            if name == "odsay"
            else TmapProvider(client, s.tmap_app_key or "")
        )
        its = await provider.search(q)
    ok(f"서울역→강남역 경로 {len(its)}개")
    for it in its[:3]:
        show(it)


async def main(argv: list[str]) -> int:
    s = Settings()
    keys = {
        "kakao": s.kakao_rest_api_key,
        "tago": s.tago_service_key,
        "odsay": s.odsay_api_key,
        "tmap": s.tmap_app_key,
    }
    wanted = argv or [k for k, v in keys.items() if v]
    if not wanted:
        print("설정된 API 키가 없습니다. apps/api/.env에 KTQ_*_KEY를 넣으세요 (.env.example 참고).")
        return 1
    failed = 0
    for name in wanted:
        print(f"[{name}]")
        if not keys.get(name):
            bad("키 없음")
            failed += 1
            continue
        try:
            if name == "kakao":
                await probe_kakao(s)
            elif name == "tago":
                await probe_tago(s)
            else:
                await probe_routes(s, name)
        except UpstreamError as e:
            bad(str(e))
            failed += 1
    print(f"\n지명 사전 도시 {len(PLACES)}곳 · 실패 {failed}건")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main(sys.argv[1:])))
