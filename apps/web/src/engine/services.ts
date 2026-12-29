// Assemble route providers, timetables and place search from the traveller's own API keys.
//
// 키 없음  → 노선망(합성 시간표) + 도시 내 모의 교통 + 내장 지명 사전
// TAGO    → 노선망의 열차·고속·시외 시각을 실제 시간표로
// ODsay·TMAP → 도시 내 경로를 실제 노선으로 (모의 교통은 자동으로 꺼짐)
// Kakao   → 장소 검색 (지도와 같은 JavaScript 키)
//
// Keys live only in the traveller's browser and go straight to each provider; there is no server.

import type { Cache } from "./cache";
import { type Network, buildNetwork } from "./network/graph";
import type { RealPaths } from "./network/paths";
import { SyntheticTimetable, type TimetableSource, TimetableRouter } from "./network/timetable";
import { type KeywordSearch, PlaceSearch } from "./places";
import { Planner } from "./planner";
import type { RouteProvider } from "./providers/base";
import type { Fetch } from "./providers/http";
import { MockProvider } from "./providers/mock";
import { NetworkProvider } from "./providers/network";
import { OdsayProvider } from "./providers/odsay";
import { BASE_URL as TAGO_BASE_URL, TagoClient, TagoTimetable } from "./providers/tago";
import { TmapProvider } from "./providers/tmap";
import { OsrmRouter, Shaper } from "./shapes";

export interface EngineKeys {
  /** 카카오 JavaScript 키 (지도·장소 검색) */
  kakaoJsKey: string;
  /** ODsay LAB Web 키 */
  odsayKey: string;
  /** TMAP(SK open API) appKey */
  tmapKey: string;
  /** 공공데이터포털 TAGO 서비스 키 (Decoding) */
  tagoKey: string;
  /** TAGO 중계 주소 (브라우저 직접 호출이 막힐 때) */
  tagoRelayUrl: string;
  /** OSM 도로·보행로 경로선 (FOSSGIS OSRM) */
  osrm: boolean;
}

export const NO_KEYS: EngineKeys = { kakaoJsKey: "", odsayKey: "", tmapKey: "", tagoKey: "", tagoRelayUrl: "", osrm: true };

export type SourceRole = "places" | "city" | "intercity" | "timetable" | "shapes";

export interface SourceInfo {
  id: string;
  label: string;
  role: SourceRole;
  /** 실제 데이터인가 (false = 모의·내장 데이터) */
  live: boolean;
}

export interface ProviderError {
  source: string;
  message: string;
  at: number;
}

export interface Services {
  planner: Planner;
  places: PlaceSearch;
  shaper: Shaper;
  network: Network;
  sources: SourceInfo[];
  /** 최근 외부 API 오류 (설정 화면에서 보여 준다) */
  errors: ProviderError[];
}

export interface BuildOptions {
  paths?: RealPaths;
  cache: Cache;
  /** Kakao keyword search bound to the key (browser SDK); null without a key */
  kakaoSearch?: KeywordSearch | null;
  fetch?: Fetch;
  cityRouteMaxKm?: number;
  /** called for every upstream failure (the planner carries on without that source) */
  onError?: (error: ProviderError) => void;
}

const MAX_ERRORS = 20;

export function buildServices(keys: EngineKeys, opts: BuildOptions): Services {
  const errors: ProviderError[] = [];
  const report = (source: string, error: unknown) => {
    const entry = { source, message: error instanceof Error ? error.message : String(error), at: Date.now() };
    errors.unshift(entry);
    errors.length = Math.min(errors.length, MAX_ERRORS);
    console.warn(`[${source}]`, entry.message);
    opts.onError?.(entry);
  };
  const network = buildNetwork(opts.paths);
  const sources: SourceInfo[] = [];
  const maxKm = opts.cityRouteMaxKm ?? 60.0;

  const live: TimetableSource[] = [];
  if (keys.tagoKey.trim()) {
    const base = keys.tagoRelayUrl.trim() || TAGO_BASE_URL;
    live.push(new TagoTimetable(new TagoClient(keys.tagoKey, opts.cache, base, opts.fetch), network));
    sources.push({ id: "tago", label: "TAGO 열차·고속·시외 시간표", role: "timetable", live: true });
  }
  sources.push({ id: "network", label: "자체 노선망 (철도·고속/시외버스·여객선·제주 간선버스)", role: "intercity", live: false });
  if (!live.length) sources.push({ id: "synthetic-timetable", label: "합성 시간표", role: "timetable", live: false });
  const providers: RouteProvider[] = [new NetworkProvider(network, new TimetableRouter(new SyntheticTimetable(network), live, report))];

  const odsay = keys.odsayKey.trim();
  const tmap = keys.tmapKey.trim();
  if (odsay) {
    providers.push(new OdsayProvider(odsay, maxKm, opts.fetch));
    sources.push({ id: "odsay", label: "ODsay 도시 내 경로", role: "city", live: true });
  }
  // TMAP 무료 한도는 하루 10건이라 ODsay가 없을 때만 쓴다
  if (tmap && !odsay) {
    providers.push(new TmapProvider(tmap, maxKm, opts.fetch));
    sources.push({ id: "tmap", label: "TMAP 대중교통 경로", role: "city", live: true });
  }
  if (!odsay && !tmap) {
    providers.push(new MockProvider(3, (o, d, m) => network.covers(o, d, m)));
    sources.push({ id: "mock", label: "도시 내 모의 교통 (시내·마을버스, 지하철)", role: "city", live: false });
  }

  const kakao = keys.kakaoJsKey.trim() && opts.kakaoSearch ? opts.kakaoSearch : null;
  sources.push(
    kakao
      ? { id: "kakao-local", label: "카카오 장소 검색", role: "places", live: true }
      : { id: "gazetteer", label: "내장 도시 목록", role: "places", live: false },
  );

  let shaper = new Shaper(null);
  if (keys.osrm) {
    shaper = new Shaper(new OsrmRouter(opts.cache, undefined, 2, opts.fetch));
    sources.push({ id: "osrm", label: "OSM 도로·보행로 경로선 (OSRM)", role: "shapes", live: true });
  }

  return {
    planner: new Planner(providers, report),
    places: new PlaceSearch(kakao, (e) => report("kakao", e)),
    shaper,
    network,
    sources,
    errors,
  };
}
