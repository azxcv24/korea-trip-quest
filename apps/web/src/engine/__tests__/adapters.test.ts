// Upstream adapters against recorded-shape fixtures (공식 문서 형식). No network access.

import { describe, expect, it } from "vitest";

import { MemoryCache } from "../cache";
import { PLACES } from "../gazetteer";
import { PRESETS_BY_ID } from "../constraints";
import { type Place, place, timingOf, transitLegs } from "../models";
import type { Ride } from "../network/model";
import { SyntheticTimetable, TimetableRouter, type TimetableSource } from "../network/timetable";
import { type KakaoDoc, PlaceSearch, regionOf, toPlace } from "../places";
import { UpstreamError, type RouteQuery } from "../providers/base";
import type { Fetch } from "../providers/http";
import { NetworkProvider } from "../providers/network";
import { OdsayProvider, SEARCH_URL } from "../providers/odsay";
import { BASE_URL, TagoClient, TagoTimetable, normalize, parseTagoTime } from "../providers/tago";
import { ROUTES_URL, TmapProvider } from "../providers/tmap";
import { NO_KEYS, buildServices } from "../services";
import { MINUTE, kstDay, parseIso } from "../time";
import { testNetwork } from "./helpers";

const DEPART = parseIso("2026-11-02T08:00:00+09:00");
const net = testNetwork();

interface Call {
  url: URL;
  init: RequestInit;
}

/** A fetch double: `handler` answers each request with [status, body] (objects become JSON). */
function fakeFetch(handler: (url: URL, init: RequestInit) => [number, unknown]): Fetch & { calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    const [status, body] = handler(url, init);
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as Fetch & { calls: Call[] };
  f.calls = calls;
  return f;
}

function tagoOk(items: unknown, total?: number) {
  const empty = !items || (Array.isArray(items) && !items.length);
  const count = total ?? (Array.isArray(items) ? items.length : 1);
  return {
    response: {
      header: { resultCode: "00", resultMsg: "NORMAL SERVICE." },
      body: { items: empty ? "" : { item: items }, numOfRows: 500, pageNo: 1, totalCount: empty ? 0 : count },
    },
  };
}

// --- Kakao ---------------------------------------------------------------------------------------
const KAKAO_DOCS: KakaoDoc[] = [
  {
    address_name: "강원특별자치도 강릉시 교동 117",
    category_group_code: "",
    place_name: "강릉역",
    road_address_name: "강원특별자치도 강릉시 용지로 176",
    x: "128.8999",
    y: "37.7643",
  },
  { address_name: "제주특별자치도 제주시 한림읍 협재리 2497-1", category_group_code: "AT4", place_name: "협재해수욕장", x: "126.2394", y: "33.3940" },
  { place_name: "좌표 없음" },
];

describe("kakao place search", () => {
  it("maps keyword-search documents", () => {
    const places = KAKAO_DOCS.map(toPlace).filter((p): p is Place => p !== null);
    expect(places.map((p) => p.name)).toEqual(["강릉역", "협재해수욕장"]);
    expect(places[0].region).toBe("강원 강릉시");
    expect(places[0].lat).toBeCloseTo(37.7643);
    expect(places[1].tags).toEqual(expect.arrayContaining(["island", "AT4"]));
  });

  it("falls back to the gazetteer when Kakao fails", async () => {
    const errors: unknown[] = [];
    const search = new PlaceSearch(async () => Promise.reject(new Error("auth")), (e) => errors.push(e));
    expect((await search.search("강릉")).map((p) => p.name)).toEqual(["강릉"]);
    expect(errors).toHaveLength(1);
  });

  it("puts gazetteer cities first and asks for at most 15", async () => {
    let asked = 0;
    const search = new PlaceSearch(async (_q, size) => {
      asked = size;
      return KAKAO_DOCS;
    });
    const places = await search.search("강릉", 30);
    expect(asked).toBe(15);
    expect(places.slice(0, 2).map((p) => p.name)).toEqual(["강릉", "강릉역"]);
    expect(places[0].tags).toContain("city");
  });

  it("shortens province names", () => {
    expect(regionOf("서울특별시 중구 세종대로 110")).toBe("서울 중구");
    expect(regionOf("전북특별자치도 전주시 완산구")).toBe("전북 전주시");
    expect(regionOf("")).toBeNull();
  });
});

// --- TAGO ----------------------------------------------------------------------------------------
const TRAINS_SEOUL_BUSAN = [
  { adultcharge: 59800, arrplacename: "부산", arrplandtime: 20261102110800, depplacename: "서울", depplandtime: 20261102083000, traingradename: "KTX", trainno: 15 },
  { adultcharge: 28600, arrplacename: "부산", arrplandtime: "20261102143500", depplacename: "서울", depplandtime: "20261102090200", traingradename: "무궁화호", trainno: 1203 },
];

function tagoHandler(trains: Record<string, unknown[]> = {}, suburbs: Record<string, unknown[]> = {}) {
  const stations: Record<number, unknown> = {
    11: [
      { nodeid: "NAT010000", nodename: "서울" },
      { nodeid: "NAT010032", nodename: "용산" },
      { nodeid: "NAT010415", nodename: "영등포" },
    ],
    21: [
      { nodeid: "NAT014445", nodename: "부산" },
      { nodeid: "NAT014281", nodename: "구포" },
    ],
    25: { nodeid: "NAT011668", nodename: "대전" }, // 한 건이면 list가 아니라 객체로 온다
  };
  return fakeFetch((url) => {
    const p = url.searchParams;
    const op = url.pathname.split("/").pop();
    if (op === "getCtyCodeList") return [200, tagoOk(Object.keys(stations).map((k) => ({ citycode: Number(k), cityname: k })))];
    if (op === "getCtyAcctoTrainSttnList") return [200, tagoOk(stations[Number(p.get("cityCode"))] ?? [])];
    if (op === "getStrtpntAlocFndTrainInfo") return [200, tagoOk(trains[`${p.get("depPlaceId")}|${p.get("arrPlaceId")}|${p.get("depPlandTime")}`] ?? [])];
    if (op === "getSuberbsBusTrminlList")
      return [
        200,
        tagoOk([
          { terminalId: "NAI2510101", terminalNm: "강릉시외버스터미널" },
          { terminalId: "NAI3714401", terminalNm: "안동" },
        ]),
      ];
    if (op === "getStrtpntAlocFndSuberbsBusInfo") return [200, tagoOk(suburbs[`${p.get("depTerminalId")}|${p.get("arrTerminalId")}|${p.get("depPlandTime")}`] ?? [])];
    return [200, tagoOk([])];
  });
}

describe("TAGO timetables", () => {
  it("turns trains into scheduled itineraries", async () => {
    const fetch = tagoHandler({ "NAT010000|NAT014445|20261102": TRAINS_SEOUL_BUSAN });
    const tago = new TagoClient("key", new MemoryCache(), BASE_URL, fetch);
    const provider = new NetworkProvider(net, new TimetableRouter(new SyntheticTimetable(net), [new TagoTimetable(tago, net, kstDay(DEPART))]));
    const q: RouteQuery = { origin: PLACES.get("서울")!, destination: PLACES.get("부산")!, depart: DEPART, constraints: PRESETS_BY_ID.train_only.constraints };
    const its = await provider.search(q);
    const scheduled = its.filter((it) => timingOf(it) === "scheduled");
    const ktx = scheduled.find((it) => transitLegs(it)[0].trip_ref === "KTX 15")!;
    const leg = transitLegs(ktx)[0];
    expect(leg.mode).toBe("train_high_speed");
    expect(leg.fare_krw).toBe(59800);
    expect(leg.depart).toBe(parseIso("2026-11-02T08:30:00+09:00"));
    // SRT(수서)는 TAGO에 없어서 합성 시간표로 남는다
    expect(its.some((it) => timingOf(it) === "synthetic")).toBe(true);
    expect(fetch.calls[0].url.origin + "/1613000").toBe(BASE_URL);

    const slow = (await provider.search({ ...q, constraints: PRESETS_BY_ID.slow_train.constraints })).filter((it) => timingOf(it) === "scheduled");
    expect(slow.map((it) => transitLegs(it)[0].trip_ref)).toEqual(["무궁화호 1203"]);
    expect(transitLegs(slow[0])[0].mode).toBe("train_normal");
  });

  it("estimates a future day's buses from today's timetable", async () => {
    const run = { depPlandTime: 202610260830, arrPlandTime: 202610261110, charge: 18900, gradeNm: "일반" };
    const fetch = tagoHandler({}, { "NAI2510101|NAI3714401|20261026": [run] });
    const ride = (net.ridesFrom.get("bus:강릉") ?? []).find((r) => r.service.stops[r.j] === "bus:안동" && r.service.mode === "intercity_bus")!;
    const tt = new TagoTimetable(new TagoClient("key", new MemoryCache(), BASE_URL, fetch), net, kstDay(parseIso("2026-10-26T12:00:00+09:00")));
    const runs = await tt.runs(ride, kstDay(DEPART));
    expect(runs).toHaveLength(1);
    expect(runs![0].depart).toBe(parseIso("2026-11-02T08:30:00+09:00"));
    expect(runs![0].timing).toBe("estimated");
    expect(runs![0].note).toBeTruthy();
    expect(runs![0].fare_krw).toBe(18900);
    expect(runs![0].line.endsWith("(일반)")).toBe(true);
  });

  it("defers unknown stations to the synthetic timetable", async () => {
    const ride = (net.ridesFrom.get("rail:수서") ?? []).find((r) => r.service.stops[r.j] === "rail:부산")!;
    const tt = new TagoTimetable(new TagoClient("key", new MemoryCache(), BASE_URL, tagoHandler()), net, kstDay(DEPART));
    expect(await tt.runs(ride, kstDay(DEPART))).toBeNull();
  });

  it("reports errors and decodes Encoding keys", async () => {
    const fetch = fakeFetch(() => [200, { response: { header: { resultCode: "30", resultMsg: "SERVICE KEY IS NOT REGISTERED" } } }]);
    const tago = new TagoClient("abc%2Bdef%3D%3D", new MemoryCache(), BASE_URL, fetch); // 포털의 Encoding 키를 넣은 경우
    await expect(tago.trains("A", "B", kstDay(DEPART))).rejects.toThrow(/30/);
    expect(fetch.calls[0].url.searchParams.get("serviceKey")).toBe("abc+def==");

    const xml = fakeFetch(() => [200, "<OpenAPI_ServiceResponse><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></OpenAPI_ServiceResponse>"]);
    await expect(new TagoClient("k", new MemoryCache(), BASE_URL, xml).trains("A", "B", kstDay(DEPART))).rejects.toThrow(/SERVICE_KEY/);
  });

  it("goes through a relay when one is set", async () => {
    const fetch = fakeFetch(() => [200, tagoOk([])]);
    await new TagoClient("k", new MemoryCache(), "https://relay.example.workers.dev/", fetch).trains("A", "B", kstDay(DEPART));
    expect(fetch.calls[0].url.href.startsWith("https://relay.example.workers.dev/TrainInfoService/getStrtpntAlocFndTrainInfo?")).toBe(true);
  });

  it("caches results", async () => {
    const fetch = fakeFetch(() => [200, tagoOk(TRAINS_SEOUL_BUSAN)]);
    const tago = new TagoClient("k", new MemoryCache(), BASE_URL, fetch);
    const a = await tago.trains("NAT010000", "NAT014445", kstDay(DEPART));
    const b = await tago.trains("NAT010000", "NAT014445", kstDay(DEPART));
    expect(a).toEqual(b);
    expect(fetch.calls).toHaveLength(1);
  });

  it("falls back to the synthetic timetable on upstream errors", async () => {
    const broken: TimetableSource = {
      name: "broken",
      runs: async () => {
        throw new UpstreamError("broken", "quota");
      },
    };
    const errors: string[] = [];
    const router = new TimetableRouter(new SyntheticTimetable(net), [broken], (s) => errors.push(s));
    const ride: Ride = { service: net.services.find((s) => s.id === "ktx-gyeongbu:down")!, i: 0, j: 4 };
    const runs = await router.runs(ride, kstDay(DEPART));
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.every((r) => r.timing === "synthetic")).toBe(true);
    expect(errors).toEqual(["broken"]);
  });

  it("helpers", () => {
    expect(normalize("김천(구미)역")).toBe("김천구미");
    expect(normalize("광주(유·스퀘어)")).toBe("광주유스퀘어");
    expect(parseTagoTime(202611020830)).toBe(parseIso("2026-11-02T08:30:00+09:00"));
    expect(() => parseTagoTime("0830")).toThrow();
  });
});

// --- ODsay ---------------------------------------------------------------------------------------
const SEOUL_STATION = place("서울역", 37.5547, 126.9707);
const GANGNAM = place("강남역", 37.4979, 127.0276);
const ODSAY_PATHS = {
  result: {
    searchType: 0,
    path: [
      {
        pathType: 3,
        info: { totalTime: 38, payment: 1500, busTransitCount: 1 },
        subPath: [
          { trafficType: 3, distance: 120, sectionTime: 2 },
          {
            trafficType: 2,
            distance: 5200,
            sectionTime: 18,
            stationCount: 9,
            lane: [{ busNo: "402", type: 11 }],
            startName: "서울역버스환승센터",
            startX: 126.9726,
            startY: 37.5531,
            endName: "신사역",
            endX: 127.0201,
            endY: 37.5163,
            passStopList: {
              stations: [
                { stationName: "서울역버스환승센터", x: "126.9726", y: "37.5531" },
                { stationName: "신사역", x: "127.0201", y: "37.5163" },
              ],
            },
          },
          { trafficType: 3, distance: 200, sectionTime: 3 },
          {
            trafficType: 1,
            distance: 3100,
            sectionTime: 7,
            stationCount: 3,
            lane: [{ name: "수도권 3호선", subwayCode: 3 }],
            startName: "신사",
            startX: 127.0201,
            startY: 37.5163,
            endName: "강남",
            endX: 127.0276,
            endY: 37.4979,
          },
          { trafficType: 3, distance: 100, sectionTime: 2 },
        ],
      },
    ],
  },
};

const cityQuery = (preset = "all_transit"): RouteQuery => ({
  origin: SEOUL_STATION,
  destination: GANGNAM,
  depart: DEPART,
  constraints: PRESETS_BY_ID[preset].constraints,
});

describe("ODsay", () => {
  it("turns a path into an estimated itinerary", async () => {
    const fetch = fakeFetch(() => [200, ODSAY_PATHS]);
    const [it] = await new OdsayProvider("key", 60, fetch).search(cityQuery());
    expect(fetch.calls[0].url.origin + fetch.calls[0].url.pathname).toBe(SEARCH_URL);
    expect(fetch.calls[0].url.searchParams.get("SearchPathType")).toBe("0");
    expect(it.legs.map((l) => l.mode)).toEqual(["walk", "city_bus", "walk", "subway", "walk"]);
    const [walk, bus, transfer, subway, last] = it.legs;
    expect(walk.origin).toEqual(SEOUL_STATION);
    expect(walk.destination.name).toBe("서울역버스환승센터");
    expect(transfer.origin.name).toBe("신사역");
    expect(transfer.destination.name).toBe("신사");
    expect(last.destination).toEqual(GANGNAM);
    expect(bus.line).toBe("402");
    expect(subway.line).toBe("수도권 3호선");
    expect(bus.depart).toBe(DEPART + (2 + 6) * MINUTE);
    expect(subway.depart - bus.arrive).toBeGreaterThanOrEqual(5 * MINUTE);
    expect(it.quoted_fare_krw).toBe(1500);
    expect(timingOf(it)).toBe("estimated");
    expect(it.notes.length).toBeGreaterThan(0);
  });

  it("errors", async () => {
    const none = fakeFetch(() => [200, { error: [{ code: "-98", message: "700m 이내" }] }]);
    expect(await new OdsayProvider("key", 60, none).search(cityQuery())).toEqual([]);
    const auth = fakeFetch(() => [200, { error: { code: "500", msg: "[ApiKeyAuthFailed]" } }]);
    await expect(new OdsayProvider("key", 60, auth).search(cityQuery())).rejects.toThrow(/ApiKeyAuthFailed/);
  });

  it("is not asked when city transit is not allowed or the trip is intercity", async () => {
    const fetch = fakeFetch(() => [200, ODSAY_PATHS]);
    expect(await new OdsayProvider("key", 60, fetch).search(cityQuery("train_only"))).toEqual([]);
    expect(await new OdsayProvider("key", 60, fetch).search({ ...cityQuery(), destination: PLACES.get("부산")! })).toEqual([]);
    expect(fetch.calls).toHaveLength(0);
  });
});

// --- TMAP ----------------------------------------------------------------------------------------
const TMAP_PLAN = {
  metaData: {
    plan: {
      itineraries: [
        {
          fare: { regular: { totalFare: 1450 } },
          totalTime: 1500,
          legs: [
            {
              mode: "WALK",
              sectionTime: 180,
              distance: 210,
              start: { name: "출발지", lon: 126.9707, lat: 37.5547 },
              end: { name: "서울역", lon: 126.972, lat: 37.556 },
              steps: [{ linestring: "126.9707,37.5547 126.9720,37.5560" }],
            },
            {
              mode: "SUBWAY",
              sectionTime: 900,
              distance: 6000,
              route: "수도권4호선",
              start: { name: "서울역", lon: "126.9720", lat: "37.5560" },
              end: { name: "사당", lon: "126.9816", lat: "37.4765" },
              passStopList: { stationList: [0, 1, 2, 3, 4].map((index) => ({ index })) },
              passShape: { linestring: "126.9720,37.5560 126.9816,37.4765" },
            },
            {
              mode: "BUS",
              type: 3,
              route: "마을:서초09",
              sectionTime: 300,
              distance: 1500,
              start: { name: "사당역", lon: "126.9816", lat: "37.4765" },
              end: { name: "도착 정류장", lon: "127.0200", lat: "37.4900" },
            },
          ],
        },
      ],
    },
  },
};

describe("TMAP", () => {
  it("itinerary", async () => {
    const fetch = fakeFetch(() => [200, TMAP_PLAN]);
    const [it] = await new TmapProvider("app", 60, fetch).search(cityQuery());
    const req = fetch.calls[0];
    expect(req.url.href).toBe(ROUTES_URL);
    expect((req.init.headers as Record<string, string>).appKey).toBe("app");
    expect(JSON.parse(String(req.init.body)).searchDttm).toBe("202611020800");
    const [walk, subway, bus] = it.legs;
    expect(walk.path).toEqual([
      [37.5547, 126.9707],
      [37.556, 126.972],
    ]);
    expect(subway.line).toBe("수도권4호선");
    expect(subway.stop_count).toBe(4);
    expect(bus.mode).toBe("village_bus");
    expect(bus.line).toBe("서초09");
    expect(bus.depart - subway.arrive).toBeGreaterThanOrEqual(5 * MINUTE);
    expect(it.quoted_fare_krw).toBe(1450);
  });

  it("no-result status", async () => {
    const fetch = fakeFetch(() => [200, { result: { status: 14, message: "검색 결과 없음" } }]);
    expect(await new TmapProvider("app", 60, fetch).search(cityQuery())).toEqual([]);
  });

  it("auth failures name the key", async () => {
    const fetch = fakeFetch(() => [403, { error: { id: "403", category: "gw", code: "INVALID_API_KEY" } }]);
    await expect(new TmapProvider("bad", 60, fetch).search(cityQuery())).rejects.toThrow(/인증 실패/);
  });
});

// --- registry ------------------------------------------------------------------------------------
describe("services", () => {
  const names = (s: ReturnType<typeof buildServices>) => s.planner.providers.map((p) => p.name);
  const opts = { paths: undefined, cache: new MemoryCache(), kakaoSearch: async () => [] };

  it("picks providers from the traveller's keys", () => {
    const bare = buildServices({ ...NO_KEYS, osrm: false }, opts);
    expect(names(bare)).toEqual(["network", "mock"]);
    expect(bare.sources.some((s) => s.live)).toBe(false);

    const full = buildServices({ kakaoJsKey: "k", tagoKey: "t", odsayKey: "o", tmapKey: "m", tagoRelayUrl: "", osrm: false }, opts);
    // TMAP(무료 하루 10건)은 ODsay가 없을 때만 쓴다
    expect(names(full)).toEqual(["network", "odsay"]);
    expect(new Set(full.sources.filter((s) => s.live).map((s) => s.id))).toEqual(new Set(["tago", "odsay", "kakao-local"]));

    expect(names(buildServices({ ...NO_KEYS, tmapKey: "m" }, opts))).toEqual(["network", "tmap"]);
    expect(buildServices(NO_KEYS, opts).sources.map((s) => s.id)).toContain("osrm");
  });
});
