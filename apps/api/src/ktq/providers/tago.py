"""TAGO (국토교통부 교통 정보, 공공데이터포털) timetables: 열차·고속버스·시외버스.

- 열차정보: https://www.data.go.kr/data/15098552/openapi.do (TrainInfoService)
- 고속버스정보: https://www.data.go.kr/data/15098541/openapi.do (ExpBusInfoService)
- 시외버스정보: https://www.data.go.kr/data/15098530/openapi.do (SuburbsBusInfoService)

공공데이터는 저장 제한이 없어 캐시한다 (역·터미널 목록 30일, 시간표 6시간). 서비스 키는 포털의
"Decoding" 키를 쓴다. "Encoding" 키(%가 들어간 값)를 넣어도 한 번 풀어서 쓴다.

응답 형식은 공식 문서 기준으로 작성했고 실제 키로 확인이 필요하다: `uv run python -m ktq.probe tago`.
"""

from __future__ import annotations

import logging
import re
from datetime import date, datetime, timedelta
from typing import Any
from urllib.parse import unquote, urlencode

import httpx

from ktq.cache import Cache
from ktq.domain.models import Mode, Timing
from ktq.network.graph import Network
from ktq.network.model import Node, Ride
from ktq.network.timetable import Run
from ktq.providers.http import UpstreamError, request_json
from ktq.timeutil import KST

log = logging.getLogger(__name__)

BASE_URL = "https://apis.data.go.kr/1613000"
TRAIN = "TrainInfoService"
EXPRESS = "ExpBusInfoService"
SUBURBS = "SuburbsBusInfoService"

LIST_TTL_S = 30 * 24 * 3600
SCHEDULE_TTL_S = 6 * 3600
MAX_DAYS_AHEAD = 60
HIGH_SPEED_GRADES = ("KTX", "SRT")


def normalize(name: str) -> str:
    """'김천(구미)역' → '김천구미', '센트럴시티(서울)' → '센트럴시티서울'."""
    name = re.sub(r"\s+", "", name)
    name = name.removesuffix("역")
    return re.sub(r"[()·.\-]", "", name)


def parse_tago_time(value: Any) -> datetime:
    """TAGO times are YYYYMMDDHHMM[SS] numbers or strings, in KST."""
    text = str(value).strip()
    if len(text) < 12 or not text[:12].isdigit():
        raise ValueError(f"bad TAGO time {value!r}")
    return datetime.strptime(text[:12], "%Y%m%d%H%M").replace(tzinfo=KST)


def _items(data: Any) -> tuple[list[dict[str, Any]], int]:
    try:
        response = data["response"]
        header = response["header"]
    except (KeyError, TypeError) as e:
        raise UpstreamError("tago", f"예상하지 못한 응답: {str(data)[:200]}") from e
    code = str(header.get("resultCode", ""))
    if code not in ("00", "0", "000"):
        raise UpstreamError("tago", f"{code} {header.get('resultMsg', '')}".strip())
    body = response.get("body") or {}
    items = body.get("items")
    if not items or not isinstance(items, dict):  # 결과가 없으면 "" 로 온다
        return [], int(body.get("totalCount") or 0)
    item = items.get("item")
    rows = [item] if isinstance(item, dict) else list(item or [])
    return [r for r in rows if isinstance(r, dict)], int(body.get("totalCount") or len(rows))


class TagoClient:
    name = "tago"

    def __init__(
        self, client: httpx.AsyncClient, service_key: str, cache: Cache, base_url: str = BASE_URL
    ) -> None:
        self.client = client
        self.key = unquote(service_key) if "%" in service_key else service_key
        self.cache = cache
        self.base_url = base_url.rstrip("/")

    async def call(
        self, service: str, operation: str, ttl_s: float, **params: Any
    ) -> list[dict[str, Any]]:
        """All pages of one operation's items, cached."""
        cache_key = f"tago:{service}/{operation}?{urlencode(sorted(params.items()))}"

        async def fetch() -> list[dict[str, Any]]:
            rows: list[dict[str, Any]] = []
            for page in range(1, 11):
                data = await request_json(
                    self.client,
                    "tago",
                    "GET",
                    f"{self.base_url}/{service}/{operation}",
                    params={
                        "serviceKey": self.key,
                        "_type": "json",
                        "numOfRows": 500,
                        "pageNo": page,
                        **params,
                    },
                )
                chunk, total = _items(data)
                rows.extend(chunk)
                if not chunk or len(rows) >= total:
                    break
            return rows

        return await self.cache.get_or_fetch(cache_key, ttl_s, fetch)

    # --- 열차 ---------------------------------------------------------------------------------
    async def train_stations(self) -> dict[str, str]:
        """Normalised station name → TAGO node id, across every city."""
        cities = await self.call(TRAIN, "getCtyCodeList", LIST_TTL_S)
        out: dict[str, str] = {}
        for city in cities:
            code = city.get("citycode")
            if code is None:
                continue
            for row in await self.call(
                TRAIN, "getCtyAcctoTrainSttnList", LIST_TTL_S, cityCode=code
            ):
                if row.get("nodeid") and row.get("nodename"):
                    out.setdefault(normalize(str(row["nodename"])), str(row["nodeid"]))
        return out

    async def trains(self, dep_id: str, arr_id: str, day: date) -> list[dict[str, Any]]:
        return await self.call(
            TRAIN,
            "getStrtpntAlocFndTrainInfo",
            SCHEDULE_TTL_S,
            depPlaceId=dep_id,
            arrPlaceId=arr_id,
            depPlandTime=f"{day:%Y%m%d}",
        )

    # --- 고속·시외버스 ------------------------------------------------------------------------
    async def terminals(self, service: str) -> dict[str, str]:
        operation = "getExpBusTrminlList" if service == EXPRESS else "getSuberbsBusTrminlList"
        rows = await self.call(service, operation, LIST_TTL_S)
        return {
            normalize(str(r["terminalNm"])): str(r["terminalId"])
            for r in rows
            if r.get("terminalNm") and r.get("terminalId")
        }

    async def buses(
        self, service: str, dep_id: str, arr_id: str, day: date
    ) -> list[dict[str, Any]]:
        operation = (
            "getStrtpntAlocFndExpbusInfo"
            if service == EXPRESS
            else "getStrtpntAlocFndSuberbsBusInfo"
        )
        return await self.call(
            service,
            operation,
            SCHEDULE_TTL_S,
            depTerminalId=dep_id,
            arrTerminalId=arr_id,
            depPlandTime=f"{day:%Y%m%d}",
        )


def resolve(node: Node, directory: dict[str, str]) -> list[str]:
    """TAGO ids for a network node: exact normalised name first, then a unique prefix match."""
    ids: list[str] = []
    for name in node.tago_names or (node.name,):
        key = normalize(name)
        if key in directory:
            ids.append(directory[key])
            continue
        prefixed = [v for k, v in directory.items() if k.startswith(key)]
        if len(prefixed) == 1:
            ids.append(prefixed[0])
    return list(dict.fromkeys(ids))


class TagoTimetable:
    """Timetable source backed by TAGO. Answers None for rides it cannot map to TAGO ids."""

    name = "tago"

    def __init__(self, tago: TagoClient, network: Network, today: date | None = None) -> None:
        self.tago = tago
        self.net = network
        self._today = today

    def today(self) -> date:
        return self._today or datetime.now(KST).date()

    async def runs(self, ride: Ride, day: date) -> list[Run] | None:
        # TAGO는 가까운 날짜의 시간표만 준다. 먼 날짜를 묻지 않아야 요청마다 날짜를 바꿔 호출 한도를
        # 소진하는 일도 막는다 (그 밖의 날짜는 합성 시간표로).
        if not self.today() <= day <= self.today() + timedelta(days=MAX_DAYS_AHEAD):
            return None
        mode = ride.service.mode
        if mode in (Mode.TRAIN_HIGH_SPEED, Mode.TRAIN_NORMAL):
            directory = await self.tago.train_stations()
            fetch = self.tago.trains
            to_run = self._train_run
        elif mode in (Mode.EXPRESS_BUS, Mode.INTERCITY_BUS):
            service = EXPRESS if mode is Mode.EXPRESS_BUS else SUBURBS
            directory = await self.tago.terminals(service)

            async def fetch(a: str, b: str, d: date) -> list[dict[str, Any]]:
                return await self.tago.buses(service, a, b, d)

            to_run = self._bus_run
        else:
            return None

        board = resolve(self.net.nodes[ride.board], directory)
        alight = resolve(self.net.nodes[ride.alight], directory)
        if not board or not alight:
            log.info("tago: no id for %s or %s", ride.board, ride.alight)
            return None

        async def collect(d: date) -> list[dict[str, Any]]:
            rows: list[dict[str, Any]] = []
            for a in board:
                for b in alight:
                    rows.extend(await fetch(a, b, d))
            return rows

        rows, shift = await collect(day), timedelta(0)
        if not rows and day > self.today():
            # 시외버스 등은 당일 배차만 준다 → 오늘 시간표를 그 날짜로 옮겨 추정한다
            rows, shift = await collect(self.today()), day - self.today()
        runs = []
        for row in rows:
            try:
                run = to_run(ride, row, shift)
            except (KeyError, TypeError, ValueError) as e:
                log.warning("tago: skipping malformed row %r (%s)", row, e)
                continue
            if run is not None:
                runs.append(run)
        unique = {(r.depart_at, r.line, r.trip_ref): r for r in runs}
        return sorted(unique.values(), key=lambda r: r.depart_at)

    @staticmethod
    def _timing(shift: timedelta) -> tuple[Timing, str | None]:
        if shift:
            return Timing.ESTIMATED, "운행일 시간표가 아직 없어 오늘 시간표 기준으로 추정했습니다"
        return Timing.SCHEDULED, None

    def _train_run(self, ride: Ride, row: dict[str, Any], shift: timedelta) -> Run | None:
        grade = str(row.get("traingradename") or "열차").strip()
        mode = (
            Mode.TRAIN_HIGH_SPEED
            if any(g in grade.upper() for g in HIGH_SPEED_GRADES)
            else Mode.TRAIN_NORMAL
        )
        if mode is not ride.service.mode:
            return None
        timing, note = self._timing(shift)
        number = row.get("trainno")
        charge = row.get("adultcharge")
        return Run(
            depart_at=parse_tago_time(row["depplandtime"]) + shift,
            arrive_at=parse_tago_time(row["arrplandtime"]) + shift,
            line=grade,
            trip_ref=f"{grade} {number}" if number not in (None, "") else None,
            fare_krw=int(charge) if charge not in (None, "", 0) else None,
            timing=timing,
            mode=mode,
            note=note,
        )

    def _bus_run(self, ride: Ride, row: dict[str, Any], shift: timedelta) -> Run:
        timing, note = self._timing(shift)
        grade = str(row.get("gradeNm") or "").strip()
        charge = row.get("charge")
        return Run(
            depart_at=parse_tago_time(row["depPlandTime"]) + shift,
            arrive_at=parse_tago_time(row["arrPlandTime"]) + shift,
            line=f"{ride.service.line} ({grade})" if grade else ride.service.line,
            trip_ref=None,
            fare_krw=int(charge) if charge not in (None, "", 0) else None,
            timing=timing,
            note=note,
        )
