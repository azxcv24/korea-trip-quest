// TAGO (국토교통부 교통 정보, 공공데이터포털) timetables: 열차·고속버스·시외버스.
//
// - 열차정보: https://www.data.go.kr/data/15098552/openapi.do (TrainInfoService)
// - 고속버스정보: https://www.data.go.kr/data/15098541/openapi.do (ExpBusInfoService)
// - 시외버스정보: https://www.data.go.kr/data/15098530/openapi.do (SuburbsBusInfoService)
//
// 공공데이터는 저장 제한이 없어 캐시한다 (역·터미널 목록 30일, 시간표 6시간). 서비스 키는 포털의
// "Decoding" 키를 쓴다. "Encoding" 키(%가 들어간 값)를 넣어도 한 번 풀어서 쓴다.
// 브라우저에서 직접 호출이 막히면(CORS) 사용자가 배포한 중계 주소(workers/tago-relay)를 거친다.

import type { Cache } from "../cache";
import type { Mode, Timing } from "../models";
import type { Network } from "../network/graph";
import { type Node, type Ride, alightOf, boardOf } from "../network/model";
import type { Run, TimetableSource } from "../network/timetable";
import { removeSuffix, unique } from "../pymath";
import { DAY_MS, type Day, type Instant, kstDay, parseIso, ymdCompact } from "../time";
import { UpstreamError } from "./base";
import { type Fetch, requestJson } from "./http";

export const BASE_URL = "https://apis.data.go.kr/1613000";
export const TRAIN = "TrainInfoService";
export const EXPRESS = "ExpBusInfoService";
export const SUBURBS = "SuburbsBusInfoService";

const LIST_TTL_S = 30 * 24 * 3600;
const SCHEDULE_TTL_S = 6 * 3600;
const MAX_DAYS_AHEAD = 60;
const HIGH_SPEED_GRADES = ["KTX", "SRT"];

type Row = Record<string, unknown>;

/** '김천(구미)역' → '김천구미', '센트럴시티(서울)' → '센트럴시티서울'. */
export function normalize(name: string): string {
  return removeSuffix(name.replace(/\s+/g, ""), "역").replace(/[()·.\-]/g, "");
}

/** TAGO times are YYYYMMDDHHMM[SS] numbers or strings, in KST. */
export function parseTagoTime(value: unknown): Instant {
  const text = String(value).trim();
  if (text.length < 12 || !/^\d{12}/.test(text)) throw new RangeError(`bad TAGO time ${String(value)}`);
  return parseIso(`${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}T${text.slice(8, 10)}:${text.slice(10, 12)}:00+09:00`);
}

const short = (data: unknown) => JSON.stringify(data)?.slice(0, 200) ?? String(data);

function items(data: unknown): [Row[], number] {
  const response = (data as { response?: { header?: Row; body?: Row } } | null)?.response;
  const header = response?.header;
  if (!response || !header || typeof header !== "object") throw new UpstreamError("tago", `예상하지 못한 응답: ${short(data)}`);
  const code = String(header.resultCode ?? "");
  if (!["00", "0", "000"].includes(code)) throw new UpstreamError("tago", `${code} ${String(header.resultMsg ?? "")}`.trim());
  const body = (response.body ?? {}) as Row;
  const list = body.items;
  if (!list || typeof list !== "object" || Array.isArray(list)) return [[], Number(body.totalCount ?? 0) || 0]; // 결과가 없으면 "" 로 온다
  const item = (list as Row).item;
  const rows = Array.isArray(item) ? item : item && typeof item === "object" ? [item] : [];
  const valid = rows.filter((r): r is Row => !!r && typeof r === "object" && !Array.isArray(r));
  return [valid, Number(body.totalCount ?? 0) || rows.length];
}

function charge(value: unknown): number | null {
  if (value === null || value === undefined || value === "" || value === 0) return null;
  const n = Number(value);
  if (!Number.isInteger(n)) throw new RangeError(`bad charge ${String(value)}`);
  return n;
}

export class TagoClient {
  readonly name = "tago";
  private readonly key: string;
  private readonly baseUrl: string;

  constructor(
    serviceKey: string,
    private readonly cache: Cache,
    baseUrl: string = BASE_URL,
    private readonly fetchImpl?: Fetch,
  ) {
    let key = serviceKey.trim();
    if (key.includes("%")) {
      try {
        key = decodeURIComponent(key);
      } catch {
        // 잘못된 % 표기는 그대로 둔다
      }
    }
    this.key = key;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  /** All pages of one operation's items, cached. */
  async call(service: string, operation: string, ttlS: number, params: Record<string, string> = {}): Promise<Row[]> {
    const sorted = Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const cacheKey = `tago:${service}/${operation}?${new URLSearchParams(sorted).toString()}`;
    return this.cache.getOrFetch(cacheKey, ttlS, async () => {
      const rows: Row[] = [];
      for (let page = 1; page <= 10; page++) {
        const data = await requestJson("tago", `${this.baseUrl}/${service}/${operation}`, {
          params: { serviceKey: this.key, _type: "json", numOfRows: 500, pageNo: page, ...params },
          fetch: this.fetchImpl,
        });
        const [chunk, total] = items(data);
        rows.push(...chunk);
        if (!chunk.length || rows.length >= total) break;
      }
      return rows;
    });
  }

  // --- 열차 -----------------------------------------------------------------------------------
  /** Normalised station name → TAGO node id, across every city. */
  async trainStations(): Promise<Map<string, string>> {
    const cities = await this.call(TRAIN, "getCtyCodeList", LIST_TTL_S);
    const out = new Map<string, string>();
    for (const city of cities) {
      const code = city.citycode;
      if (code === null || code === undefined) continue;
      for (const row of await this.call(TRAIN, "getCtyAcctoTrainSttnList", LIST_TTL_S, { cityCode: String(code) })) {
        if (row.nodeid && row.nodename) {
          const key = normalize(String(row.nodename));
          if (!out.has(key)) out.set(key, String(row.nodeid));
        }
      }
    }
    return out;
  }

  trains(depId: string, arrId: string, day: Day): Promise<Row[]> {
    return this.call(TRAIN, "getStrtpntAlocFndTrainInfo", SCHEDULE_TTL_S, {
      depPlaceId: depId,
      arrPlaceId: arrId,
      depPlandTime: ymdCompact(day),
    });
  }

  // --- 고속·시외버스 --------------------------------------------------------------------------
  async terminals(service: string): Promise<Map<string, string>> {
    const operation = service === EXPRESS ? "getExpBusTrminlList" : "getSuberbsBusTrminlList";
    const rows = await this.call(service, operation, LIST_TTL_S);
    const out = new Map<string, string>();
    for (const r of rows) if (r.terminalNm && r.terminalId) out.set(normalize(String(r.terminalNm)), String(r.terminalId));
    return out;
  }

  buses(service: string, depId: string, arrId: string, day: Day): Promise<Row[]> {
    const operation = service === EXPRESS ? "getStrtpntAlocFndExpbusInfo" : "getStrtpntAlocFndSuberbsBusInfo";
    return this.call(service, operation, SCHEDULE_TTL_S, { depTerminalId: depId, arrTerminalId: arrId, depPlandTime: ymdCompact(day) });
  }
}

/** TAGO ids for a network node: exact normalised name first, then a unique prefix match. */
export function resolve(node: Node, directory: ReadonlyMap<string, string>): string[] {
  const ids: string[] = [];
  for (const name of node.tago_names.length ? node.tago_names : [node.name]) {
    const key = normalize(name);
    const exact = directory.get(key);
    if (exact !== undefined) {
      ids.push(exact);
      continue;
    }
    const prefixed = [...directory].filter(([k]) => k.startsWith(key)).map(([, v]) => v);
    if (prefixed.length === 1) ids.push(prefixed[0]);
  }
  return unique(ids);
}

const SHIFT_NOTE = "운행일 시간표가 아직 없어 오늘 시간표 기준으로 추정했습니다";

/** Timetable source backed by TAGO. Answers null for rides it cannot map to TAGO ids. */
export class TagoTimetable implements TimetableSource {
  readonly name = "tago";

  constructor(
    private readonly tago: TagoClient,
    private readonly net: Network,
    private readonly fixedToday: Day | null = null,
  ) {}

  today(): Day {
    return this.fixedToday ?? kstDay(Date.now());
  }

  async runs(ride: Ride, day: Day): Promise<Run[] | null> {
    // TAGO는 가까운 날짜의 시간표만 준다. 먼 날짜를 묻지 않아야 요청마다 날짜를 바꿔 호출 한도를
    // 소진하는 일도 막는다 (그 밖의 날짜는 합성 시간표로).
    const today = this.today();
    if (!(today <= day && day <= today + MAX_DAYS_AHEAD)) return null;
    const mode = ride.service.mode;
    let directory: ReadonlyMap<string, string>;
    let fetchRows: (a: string, b: string, d: Day) => Promise<Row[]>;
    let toRun: (row: Row, shift: number) => Run | null;
    if (mode === "train_high_speed" || mode === "train_normal") {
      directory = await this.tago.trainStations();
      fetchRows = (a, b, d) => this.tago.trains(a, b, d);
      toRun = (row, shift) => this.trainRun(ride, row, shift);
    } else if (mode === "express_bus" || mode === "intercity_bus") {
      const service = mode === "express_bus" ? EXPRESS : SUBURBS;
      directory = await this.tago.terminals(service);
      fetchRows = (a, b, d) => this.tago.buses(service, a, b, d);
      toRun = (row, shift) => this.busRun(ride, row, shift);
    } else {
      return null;
    }

    const board = resolve(this.net.node(boardOf(ride)), directory);
    const alight = resolve(this.net.node(alightOf(ride)), directory);
    if (!board.length || !alight.length) return null;

    const collect = async (d: Day): Promise<Row[]> => {
      const rows: Row[] = [];
      for (const a of board) for (const b of alight) rows.push(...(await fetchRows(a, b, d)));
      return rows;
    };

    let rows = await collect(day);
    let shift = 0;
    if (!rows.length && day > today) {
      // 시외버스 등은 당일 배차만 준다 → 오늘 시간표를 그 날짜로 옮겨 추정한다
      rows = await collect(today);
      shift = (day - today) * DAY_MS;
    }
    const runs = new Map<string, Run>();
    for (const row of rows) {
      let run: Run | null;
      try {
        run = toRun(row, shift);
      } catch {
        continue; // 형식이 이상한 행은 건너뛴다
      }
      if (run !== null) runs.set(`${run.depart}\u0000${run.line}\u0000${run.trip_ref}`, run);
    }
    return [...runs.values()].sort((a, b) => a.depart - b.depart);
  }

  private timing(shift: number): [Timing, string | null] {
    return shift ? ["estimated", SHIFT_NOTE] : ["scheduled", null];
  }

  private trainRun(ride: Ride, row: Row, shift: number): Run | null {
    const grade = String(row.traingradename || "열차").trim();
    const mode: Mode = HIGH_SPEED_GRADES.some((g) => grade.toUpperCase().includes(g)) ? "train_high_speed" : "train_normal";
    if (mode !== ride.service.mode) return null;
    const [timing, note] = this.timing(shift);
    const number = row.trainno;
    if (row.depplandtime === undefined || row.arrplandtime === undefined) throw new RangeError("missing times");
    return {
      depart: parseTagoTime(row.depplandtime) + shift,
      arrive: parseTagoTime(row.arrplandtime) + shift,
      line: grade,
      trip_ref: number !== null && number !== undefined && number !== "" ? `${grade} ${String(number)}` : null,
      fare_krw: charge(row.adultcharge),
      timing,
      mode,
      note,
    };
  }

  private busRun(ride: Ride, row: Row, shift: number): Run {
    const [timing, note] = this.timing(shift);
    const grade = String(row.gradeNm || "").trim();
    if (row.depPlandTime === undefined || row.arrPlandTime === undefined) throw new RangeError("missing times");
    return {
      depart: parseTagoTime(row.depPlandTime) + shift,
      arrive: parseTagoTime(row.arrPlandTime) + shift,
      line: grade ? `${ride.service.line} (${grade})` : ride.service.line,
      trip_ref: null,
      fare_krw: charge(row.charge),
      timing,
      mode: null,
      note,
    };
  }
}

