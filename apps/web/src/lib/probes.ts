"use client";

// "연결 확인": one small real request per provider with the key as typed (before saving), so the
// traveller sees right away whether the key, the registered site address and the browser's access
// to that API all work. Results are not cached.

import { MemoryCache } from "@/engine/cache";
import { place, constraints } from "@/engine/models";
import { OdsayProvider } from "@/engine/providers/odsay";
import { BASE_URL, TRAIN, TagoClient } from "@/engine/providers/tago";
import { TmapProvider } from "@/engine/providers/tmap";
import { OsrmRouter } from "@/engine/shapes";

import { kakaoKeywordSearch } from "./kakao";

export type ProbeId = "kakao" | "odsay" | "tmap" | "tago" | "osrm";

const SEOUL_STATION = place("서울역", 37.5547, 126.9707);
const CITY_HALL = place("서울시청", 37.5663, 126.9779);

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Resolves with a short success text, rejects with the reason. */
export async function probe(id: ProbeId, value: string, relayUrl = ""): Promise<string> {
  try {
    switch (id) {
      case "kakao": {
        const docs = await kakaoKeywordSearch(value)("서울역", 3);
        return `장소 검색 ${docs.length}건 확인`;
      }
      case "odsay": {
        const its = await new OdsayProvider(value).search({ origin: SEOUL_STATION, destination: CITY_HALL, depart: Date.now(), constraints: constraints() });
        return `경로 ${its.length}개 확인`;
      }
      case "tmap": {
        const its = await new TmapProvider(value).search({ origin: SEOUL_STATION, destination: CITY_HALL, depart: Date.now(), constraints: constraints() });
        return `경로 ${its.length}개 확인`;
      }
      case "tago": {
        const rows = await new TagoClient(value, new MemoryCache(), relayUrl.trim() || BASE_URL).call(TRAIN, "getCtyCodeList", 0);
        return `철도 도시 목록 ${rows.length}건 확인`;
      }
      case "osrm": {
        const path = await new OsrmRouter(new MemoryCache()).route("foot", [
          [SEOUL_STATION.lat, SEOUL_STATION.lng],
          [CITY_HALL.lat, CITY_HALL.lng],
        ]);
        if (!path) throw new Error("경로선 서버가 응답하지 않아요");
        return `보행 경로선 ${path.length}점 확인`;
      }
    }
  } catch (e) {
    throw new Error(message(e));
  }
}
