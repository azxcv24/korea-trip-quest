// Curated nationwide network (2026 기준 주요 노선).
//
// - 철도: 경부·호남·전라·경전·강릉·중앙·동해·영동·태백·장항·충북·경춘선의 주요 정차역과 대표 정차 패턴.
//   좌표는 역 위치 근사치(수백 m 오차), 정차 패턴은 대표 열차 기준이라 모든 편이 모든 역에 서지는 않는다.
//   TAGO 키가 있으면 시각·정차 여부는 실제 시간표가 결정하고, 여기 정보는 "어느 역끼리 직통이 있나"만 정한다.
// - 고속·시외버스: 지명 사전 도시마다 터미널 하나(대도시는 실제 주요 터미널). 노선은 거리·거점 규칙으로 만든다.
// - 여객선: 제주행 주요 연안 항로.
// - 제주 버스: 간선 201·202번(일주도로)과 급행 181·182번.
//
// This file is the source of truth for the network; the OpenStreetMap path builder reads it through
// `pnpm network:dump` (see scripts/network/).

import { haversineKm } from "../geo";
import type { Mode } from "../models";
import { combinations, removeSuffix } from "../pymath";
import type { TimeOfDay } from "../time";
import { type Node, type Service, type ServiceFields, node, service } from "./model";

const t = (h: number, m: number): TimeOfDay => h * 60 + m;

// ---------------------------------------------------------------------------------------------
// 철도역: (이름, 위도, 경도, 도착으로 치는 도시들, TAGO 역명)
// prettier-ignore
const RAIL: [string, number, number, string[], string | null][] = [
  ["서울", 37.5547, 126.9707, ["서울"], null],
  ["용산", 37.5299, 126.9648, ["서울"], null],
  ["영등포", 37.5157, 126.9074, ["서울"], null],
  ["청량리", 37.5803, 127.0469, ["서울"], null],
  ["상봉", 37.5963, 127.0857, ["서울"], null],
  ["수서", 37.4873, 127.1013, ["서울"], null],
  ["광명", 37.4163, 126.8848, [], null],
  ["수원", 37.2659, 127.0001, ["수원"], null],
  ["동탄", 37.2001, 127.0957, [], null],
  ["평택지제", 37.0186, 127.0705, [], null],
  ["평택", 36.9909, 127.0858, [], null],
  ["천안", 36.81, 127.1464, ["천안"], null],
  ["천안아산", 36.7946, 127.1045, ["천안"], null],
  ["온양온천", 36.7804, 127.0028, [], null],
  ["예산", 36.6871, 126.8285, [], null],
  ["홍성", 36.5993, 126.6812, [], null],
  ["대천", 36.3417, 126.5864, ["보령"], null],
  ["서천", 36.0822, 126.7085, [], null],
  ["군산", 35.9994, 126.7603, ["군산"], null],
  ["오송", 36.6203, 127.3275, ["청주", "세종"], null],
  ["조치원", 36.6017, 127.2955, ["세종"], null],
  ["청주", 36.6471, 127.3924, ["청주"], null],
  ["충주", 36.9753, 127.9081, [], null],
  ["대전", 36.3326, 127.4343, ["대전"], null],
  ["서대전", 36.3226, 127.4038, ["대전"], null],
  ["계룡", 36.2724, 127.2665, [], null],
  ["논산", 36.2069, 127.0928, [], null],
  ["공주", 36.3322, 127.0966, ["공주"], null],
  ["익산", 35.9405, 126.9465, [], null],
  ["김제", 35.7932, 126.9042, [], null],
  ["정읍", 35.5758, 126.8419, [], null],
  ["장성", 35.3001, 126.7797, [], null],
  ["광주송정", 35.1378, 126.7911, ["광주"], null],
  ["광주", 35.1652, 126.9093, ["광주"], null],
  ["나주", 35.0139, 126.7178, [], null],
  ["목포", 34.7911, 126.3866, ["목포"], null],
  ["전주", 35.8497, 127.1618, ["전주"], null],
  ["남원", 35.4108, 127.361, ["남원"], null],
  ["곡성", 35.2835, 127.3045, [], null],
  ["구례구", 35.1634, 127.4527, [], null],
  ["순천", 34.9452, 127.5035, ["순천"], null],
  ["여천", 34.7795, 127.6645, ["여수"], null],
  ["여수엑스포", 34.7555, 127.7492, ["여수"], "여수EXPO"],
  ["보성", 34.769, 127.083, [], null],
  ["김천구미", 36.1138, 128.182, [], "김천(구미)"],
  ["김천", 36.1237, 128.1144, [], null],
  ["구미", 36.1282, 128.3311, [], null],
  ["왜관", 35.9915, 128.3975, [], null],
  ["대구", 35.8758, 128.5964, ["대구"], null],
  ["동대구", 35.8794, 128.6286, ["대구"], null],
  ["경산", 35.8182, 128.7383, [], null],
  ["청도", 35.6399, 128.7462, [], null],
  ["밀양", 35.4745, 128.77, [], null],
  ["삼랑진", 35.399, 128.8439, [], null],
  ["진영", 35.2987, 128.7736, [], null],
  ["창원중앙", 35.2426, 128.7016, ["창원"], null],
  ["창원", 35.2581, 128.607, ["창원"], null],
  ["마산", 35.2364, 128.5767, ["창원"], null],
  ["진주", 35.1525, 128.118, ["진주"], null],
  ["하동", 35.0639, 127.7616, [], null],
  ["구포", 35.2058, 128.9971, ["부산"], null],
  ["부산", 35.1152, 129.0422, ["부산"], null],
  ["부전", 35.164, 129.0599, ["부산"], null],
  ["센텀", 35.1795, 129.1245, ["부산"], null],
  ["기장", 35.2442, 129.2183, [], null],
  ["울산", 35.5515, 129.1387, ["울산"], "울산(통도사)"],
  ["태화강", 35.5389, 129.3528, ["울산"], null],
  ["경주", 35.7983, 129.139, ["경주"], null],
  ["영천", 35.9581, 128.9405, [], null],
  ["포항", 36.0715, 129.3417, ["포항"], null],
  ["영덕", 36.4103, 129.3783, ["영덕"], null],
  ["울진", 36.9817, 129.3955, ["울진"], null],
  ["삼척", 37.4299, 129.1786, ["삼척"], null],
  ["동해", 37.4985, 129.1239, ["동해"], null],
  ["묵호", 37.5462, 129.1082, ["동해"], null],
  ["정동진", 37.691, 129.034, [], null],
  ["강릉", 37.764, 128.899, ["강릉"], null],
  ["진부", 37.6426, 128.5748, ["평창"], "진부(오대산)"],
  ["평창", 37.562, 128.43, ["평창"], null],
  ["만종", 37.3539, 127.8931, ["원주"], null],
  ["서원주", 37.3485, 127.8394, ["원주"], null],
  ["원주", 37.3164, 127.9228, ["원주"], null],
  ["양평", 37.4927, 127.4918, [], null],
  ["제천", 37.1271, 128.206, ["제천"], null],
  ["단양", 36.9731, 128.344, ["단양"], null],
  ["풍기", 36.8741, 128.5235, [], null],
  ["영주", 36.8115, 128.625, [], null],
  ["안동", 36.5741, 128.6749, ["안동"], null],
  ["의성", 36.3534, 128.6931, [], null],
  ["봉화", 36.8915, 128.7254, [], null],
  ["철암", 37.111, 129.038, [], null],
  ["태백", 37.1759, 128.984, [], null],
  ["영월", 37.1822, 128.4809, [], null],
  ["가평", 37.815, 127.51, [], null],
  ["남춘천", 37.864, 127.724, ["춘천"], null],
  ["춘천", 37.8853, 127.7168, ["춘천"], null],
];

export const RAIL_NODES: Node[] = RAIL.map(([name, lat, lng, cities, tago]) =>
  node(`rail:${name}`, `${name}역`, "rail", lat, lng, cities, { tago_names: [tago ?? name] }),
);

type RailFields = Partial<ServiceFields> & { speed_kmh: number };
const HS: Partial<ServiceFields> = { mode: "train_high_speed", detour: 1.2, dwell_min: 2, first: t(5, 15), last: t(22, 0) };
const NR: Partial<ServiceFields> = { mode: "train_normal", detour: 1.25, dwell_min: 2, first: t(5, 40), last: t(21, 30) };
const KTX_FARE = { fare_base: 4800, fare_per_km: 135.0 };
const SRT_FARE = { fare_base: 4300, fare_per_km: 122.0 };
const NR_FARE = { fare_base: 2600, fare_per_km: 66.0 };

function rail(lineId: string, line: string, names: string, numberBase: number, kw: RailFields): Service[] {
  const stops = names.split(/\s+/).map((n) => `rail:${n}`);
  const prefix = removeSuffix(line, "호");
  return (
    [
      ["down", stops, numberBase],
      ["up", [...stops].reverse(), numberBase + 1],
    ] as const
  ).map(([suffix, seq, base]) =>
    service({ ...(kw as ServiceFields), id: `${lineId}:${suffix}`, line, stops: [...seq], trip_prefix: prefix, number_base: base }),
  );
}

// prettier-ignore
export const RAIL_SERVICES: Service[] = [
  ...rail("ktx-gyeongbu", "KTX", "서울 광명 천안아산 오송 대전 김천구미 동대구 경주 울산 부산", 1, { speed_kmh: 170, headway_min: 30, ...HS, ...KTX_FARE }),
  ...rail("srt-gyeongbu", "SRT", "수서 동탄 평택지제 천안아산 오송 대전 김천구미 동대구 경주 울산 부산", 301, { speed_kmh: 170, headway_min: 40, ...HS, ...SRT_FARE }),
  ...rail("ktx-honam", "KTX", "용산 광명 천안아산 오송 공주 익산 정읍 광주송정 나주 목포", 401, { speed_kmh: 165, headway_min: 60, ...HS, ...KTX_FARE }),
  ...rail("srt-honam", "SRT", "수서 동탄 평택지제 천안아산 오송 공주 익산 정읍 광주송정 나주 목포", 601, { speed_kmh: 165, headway_min: 80, ...HS, ...SRT_FARE }),
  ...rail("ktx-jeolla", "KTX", "용산 광명 천안아산 오송 익산 전주 남원 곡성 구례구 순천 여천 여수엑스포", 501, { speed_kmh: 150, headway_min: 90, ...HS, ...KTX_FARE }),
  ...rail("ktx-gyeongjeon", "KTX", "서울 광명 천안아산 오송 대전 동대구 밀양 진영 창원중앙 창원 마산 진주", 201, { speed_kmh: 135, headway_min: 90, ...HS, ...KTX_FARE }),
  ...rail("ktx-pohang", "KTX", "서울 광명 천안아산 대전 동대구 경주 포항", 251, { speed_kmh: 165, headway_min: 120, ...HS, ...KTX_FARE }),
  ...rail("ktx-gangneung", "KTX-이음", "서울 청량리 상봉 양평 만종 평창 진부 강릉", 801, { speed_kmh: 125, headway_min: 60, ...HS, ...KTX_FARE }),
  ...rail("ktx-donghae", "KTX-이음", "청량리 상봉 양평 만종 평창 진부 강릉 정동진 묵호 동해", 861, { speed_kmh: 120, headway_min: 180, ...HS, ...KTX_FARE }),
  ...rail("ktx-jungang", "KTX-이음", "청량리 양평 서원주 원주 제천 단양 풍기 영주 안동 의성 영천 경주 태화강 부전", 701, { speed_kmh: 140, headway_min: 90, ...HS, ...KTX_FARE }),
  ...rail("mugunghwa-gyeongbu", "무궁화호", "서울 영등포 수원 평택 천안 조치원 대전 김천 구미 왜관 대구 동대구 경산 청도 밀양 삼랑진 구포 부산", 1201, { speed_kmh: 85, headway_min: 60, ...NR, ...NR_FARE }),
  ...rail("itx-gyeongbu", "ITX-새마을", "서울 영등포 수원 천안 대전 김천 구미 대구 동대구 밀양 구포 부산", 1001, { speed_kmh: 95, headway_min: 120, ...NR, fare_base: 3000, fare_per_km: 80.0 }),
  ...rail("mugunghwa-honam", "무궁화호", "용산 영등포 수원 천안 조치원 서대전 계룡 논산 익산 김제 정읍 장성 광주송정 나주 목포", 1401, { speed_kmh: 85, headway_min: 120, ...NR, ...NR_FARE }),
  ...rail("mugunghwa-jeolla", "무궁화호", "용산 영등포 수원 천안 서대전 논산 익산 전주 남원 곡성 구례구 순천 여천 여수엑스포", 1501, { speed_kmh: 80, headway_min: 150, ...NR, ...NR_FARE }),
  ...rail("mugunghwa-janghang", "무궁화호", "용산 영등포 수원 천안 온양온천 예산 홍성 대천 서천 군산 익산", 1551, { speed_kmh: 80, headway_min: 90, ...NR, ...NR_FARE }),
  ...rail("mugunghwa-gyeongjeon", "무궁화호", "부전 구포 삼랑진 진영 창원중앙 창원 마산 진주 하동 순천", 1901, { speed_kmh: 70, headway_min: 180, ...NR, ...NR_FARE }),
  ...rail("mugunghwa-gyeongjeon-west", "무궁화호", "순천 보성 광주송정", 1951, { speed_kmh: 60, headway_min: 360, ...NR, ...NR_FARE }),
  ...rail("mugunghwa-jungang", "무궁화호", "청량리 양평 원주 제천 단양 풍기 영주 안동", 1601, { speed_kmh: 75, headway_min: 180, ...NR, ...NR_FARE }),
  ...rail("mugunghwa-yeongdong", "무궁화호", "동대구 영천 의성 안동 영주 봉화 철암 동해 묵호 정동진 강릉", 1651, { speed_kmh: 60, headway_min: 240, ...NR, ...NR_FARE }),
  ...rail("mugunghwa-taebaek", "무궁화호", "청량리 양평 원주 제천 영월 태백 동해 묵호 정동진 강릉", 1631, { speed_kmh: 70, headway_min: 180, ...NR, ...NR_FARE }),
  ...rail("mugunghwa-daegu", "무궁화호", "동대구 영천 경주 태화강 부전", 1751, { speed_kmh: 70, headway_min: 120, ...NR, ...NR_FARE }),
  ...rail("itx-donghae", "ITX-마음", "부전 센텀 기장 태화강 경주 포항 영덕 울진 삼척 동해 묵호 정동진 강릉", 1801, { speed_kmh: 85, headway_min: 180, ...NR, fare_base: 3000, fare_per_km: 75.0 }),
  ...rail("mugunghwa-chungbuk", "무궁화호", "대전 조치원 오송 청주 충주 제천", 1701, { speed_kmh: 75, headway_min: 180, ...NR, ...NR_FARE }),
  ...rail("itx-gyeongchun", "ITX-청춘", "용산 청량리 상봉 가평 남춘천 춘천", 2001, { speed_kmh: 90, headway_min: 60, ...NR, fare_base: 3000, fare_per_km: 70.0 }),
];

// ---------------------------------------------------------------------------------------------
// 고속·시외버스터미널. 대도시는 실제 주요 터미널, 나머지는 도시 중심 좌표의 대표 터미널.
// (id 접미어, 표시 이름, 위도, 경도, 도시, 고속, 시외, 거점, TAGO 이름들)
// prettier-ignore
const METRO_TERMINALS: [string, string, number, number, string, boolean, boolean, boolean, string[]][] = [
  ["서울고속", "서울고속버스터미널", 37.5049, 127.0049, "서울", true, false, true, ["서울경부", "센트럴시티(서울)"]],
  ["동서울", "동서울터미널", 37.5345, 127.0943, "서울", true, true, true, ["동서울"]],
  ["서울남부", "서울남부터미널", 37.4846, 127.0158, "서울", false, true, true, ["서울남부"]],
  ["인천", "인천종합터미널", 37.4423, 126.701, "인천", true, true, true, ["인천"]],
  ["대전복합", "대전복합터미널", 36.35, 127.4374, "대전", true, true, true, ["대전복합", "대전"]],
  ["동대구", "동대구복합환승센터", 35.8769, 128.629, "대구", true, true, true, ["동대구"]],
  ["광주", "광주종합버스터미널", 35.1603, 126.8793, "광주", true, true, true, ["광주(유·스퀘어)", "광주"]],
  ["부산종합", "부산종합버스터미널(노포)", 35.2834, 129.095, "부산", true, true, true, ["부산"]],
  ["부산서부", "부산서부터미널(사상)", 35.1636, 128.9842, "부산", true, true, true, ["부산사상", "서부산"]],
];

// 고속버스가 서는 그 밖의 도시 (나머지는 시외버스만)
// prettier-ignore
const EXPRESS_CITIES = new Set(["수원", "춘천", "원주", "강릉", "속초", "양양", "동해", "삼척", "제천", "청주", "천안", "공주", "세종", "보령", "경주", "포항", "울산", "창원", "진주", "통영", "거제", "여수", "순천", "고흥", "완도", "해남", "목포", "남원", "전주", "부안", "군산", "안동", "영덕", "울진", "영광"]);
// 지명 사전 도시의 대표 터미널 실제 위치 (OpenStreetMap, Overture Maps 경유)
// prettier-ignore
const TERMINAL_COORDS: Record<string, [number, number]> = {
  "강릉": [37.7546, 128.8787], // 강릉시외버스터미널
  "경주": [35.8398, 129.2024], // 경주시외버스터미널
  "공주": [36.4687, 127.1345], // 공주종합버스터미널
  "군산": [35.9775, 126.7244], // 군산시외버스터미널
  "남원": [35.4217, 127.3943], // 남원고속버스터미널
  "남해": [34.8417, 127.8985], // 남해시외버스터미널
  "단양": [36.9858, 128.3708], // 단양시외버스공용터미널
  "동해": [37.5277, 129.1041], // 동해시종합버스터미널
  "목포": [34.8128, 126.4175], // 목포종합버스터미널
  "보령": [36.3425, 126.5897], // 보령종합터미널
  "부안": [35.7268, 126.7370], // 부안터미널
  "삼척": [37.4403, 129.1680], // 삼척고속버스터미널
  "세종": [36.4694, 127.2735], // 세종고속시외버스터미널
  "속초": [38.2110, 128.5909], // 속초시외버스터미널
  "수원": [37.2510, 127.0203], // 수원종합버스터미널
  "순천": [34.9476, 127.4914], // 순천종합버스터미널
  "안동": [36.5744, 128.6760], // 안동터미널
  "양양": [38.0853, 128.6299], // 양양종합여객터미널
  "여수": [34.7581, 127.7170], // 여수종합버스터미널
  "영광": [35.2756, 126.5021], // 영광종합버스터미널
  "영덕": [36.4145, 129.3726], // 영덕버스터미널
  "완도": [34.3185, 126.7450], // 완도공용버스터미널
  "울산": [35.5365, 129.3397], // 울산시외버스터미널
  "울진": [36.9837, 129.3972], // 울진종합버스터미널
  "원주": [37.3446, 127.9308], // 원주종합버스터미널
  "전주": [35.8344, 127.1326], // 전주시외버스터미널
  "정선": [37.3789, 128.6505], // 정선공영버스터미널
  "제천": [37.1422, 128.2110], // 제천시외버스터미널
  "진주": [35.1911, 128.0894], // 진주시외버스터미널
  "창원": [35.2366, 128.6397], // 창원종합버스터미널
  "천안": [36.8195, 127.1560], // 천안종합버스터미널
  "청주": [36.6253, 127.4317], // 청주시외버스터미널
  "춘천": [37.8631, 127.7186], // 춘천시외버스터미널
  "태안": [36.7477, 126.3030], // 태안공영버스터미널
  "통영": [34.8846, 128.4168], // 통영종합버스터미널
  "평창": [37.3665, 128.3934], // 평창버스터미널
  "포항": [36.0134, 129.3496], // 포항시외버스터미널
  "해남": [34.5706, 126.6080], // 해남종합버스터미널
};
const TERMINAL_TAGO_NAMES: Record<string, string[]> = {
  "거제": ["고현", "거제"],
  "창원": ["창원", "마산"],
  "고성": ["간성", "고성"],
};

/** `cities`: gazetteer name → [lat, lng, on island], in gazetteer order. */
function busTerminals(cities: [string, [number, number, boolean]][]): Node[] {
  const nodes = METRO_TERMINALS.map(([key, name, lat, lng, city, express, intercity, hub, tago]) =>
    node(`bus:${key}`, name, "bus", lat, lng, [city], { tago_names: tago, express, intercity, hub }),
  );
  const covered = new Set(nodes.map((n) => n.cities[0]));
  for (const [city, [cityLat, cityLng, island]] of cities) {
    if (covered.has(city) || island) continue;
    const [lat, lng] = TERMINAL_COORDS[city] ?? [cityLat, cityLng];
    nodes.push(
      node(`bus:${city}`, `${city}터미널`, "bus", lat, lng, [city], {
        tago_names: TERMINAL_TAGO_NAMES[city] ?? [city],
        express: EXPRESS_CITIES.has(city),
      }),
    );
  }
  return nodes;
}

/** Rule-based coach network: 시외버스 between nearby cities, 고속버스 from the hubs. */
function busServices(terminals: Node[]): Service[] {
  const out: Service[] = [];
  for (const [a, b] of combinations(terminals)) {
    if (a.cities.some((c) => b.cities.includes(c))) continue;
    const km = haversineKm(a.lat, a.lng, b.lat, b.lng);
    const hub = a.hub || b.hub;
    if (a.express && b.express && hub && km >= 70 && km <= 450) {
      const busy = a.hub && b.hub;
      for (const [x, y, d] of [
        [a, b, "down"],
        [b, a, "up"],
      ] as const) {
        out.push(
          service({
            id: `exp-${a.id}-${b.id}:${d}`,
            mode: "express_bus",
            line: `${x.cities[0]}→${y.cities[0]} 고속`,
            stops: [x.id, y.id],
            speed_kmh: 80,
            detour: 1.2,
            dwell_min: 0,
            headway_min: busy ? 30 : 60,
            first: t(6, 0),
            last: busy ? t(23, 0) : t(20, 30),
            fare_base: 4000,
            fare_per_km: 85.0,
          }),
        );
      }
    }
    if (a.intercity && b.intercity && ((km >= 15 && km <= 220) || (hub && km <= 330))) {
      for (const [x, y, d] of [
        [a, b, "down"],
        [b, a, "up"],
      ] as const) {
        out.push(
          service({
            id: `sub-${a.id}-${b.id}:${d}`,
            mode: "intercity_bus",
            line: `${x.cities[0]}→${y.cities[0]} 시외`,
            stops: [x.id, y.id],
            speed_kmh: km > 40 ? 62 : 45,
            detour: 1.25,
            dwell_min: 0,
            headway_min: km < 60 ? 40 : km < 150 ? 70 : 120,
            first: t(6, 20),
            last: t(20, 0),
            fare_base: 2500,
            fare_per_km: 95.0,
          }),
        );
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// 여객선 (제주행 주요 항로). 출발 시각은 대표값 — 계절·선박 정비로 자주 바뀐다.
// prettier-ignore
export const PORT_NODES: Node[] = [
  node("port:목포", "목포항 여객선터미널", "port", 34.782, 126.3842, ["목포"]),
  node("port:완도", "완도항 여객선터미널", "port", 34.316, 126.761, ["완도"]),
  node("port:여수", "여수항 여객선터미널", "port", 34.74, 127.735, ["여수"]),
  node("port:녹동", "녹동항 여객선터미널", "port", 34.5229, 127.1446, ["고흥"]),
  node("port:부산", "부산항 연안여객터미널", "port", 35.103, 129.039, ["부산"]),
  node("port:인천", "인천항 연안여객터미널", "port", 37.454, 126.5986, ["인천"]),
  node("port:제주", "제주항 연안여객터미널", "port", 33.519, 126.544, ["제주시"]),
];

function ferry(a: string, b: string, outTimes: TimeOfDay[], backTimes: TimeOfDay[], speedKmh: number): Service[] {
  return (
    [
      [a, b, outTimes, "down"],
      [b, a, backTimes, "up"],
    ] as const
  ).map(([x, y, times, d]) =>
    service({
      id: `ferry-${a}-${b}:${d}`,
      mode: "ferry" as Mode,
      line: `${x}→${y} 여객선`,
      stops: [`port:${x}`, `port:${y}`],
      speed_kmh: speedKmh,
      detour: 1.1,
      dwell_min: 0,
      departures: [...times],
      fare_base: 9000,
      fare_per_km: 200.0,
    }),
  );
}

// prettier-ignore
export const FERRY_SERVICES: Service[] = [
  ...ferry("목포", "제주", [t(9, 0), t(13, 30)], [t(9, 30), t(16, 40)], 32),
  ...ferry("완도", "제주", [t(8, 0), t(15, 30)], [t(11, 30), t(17, 0)], 34),
  ...ferry("녹동", "제주", [t(9, 0)], [t(16, 30)], 32),
  ...ferry("여수", "제주", [t(1, 40)], [t(13, 40)], 30),
  ...ferry("부산", "제주", [t(19, 0)], [t(19, 0)], 26),
  ...ferry("인천", "제주", [t(19, 0)], [t(19, 0)], 30),
];

// ---------------------------------------------------------------------------------------------
// 제주 버스: 간선 201(일주동로)·202(일주서로), 급행 181(5·16도로)·182(평화로).
// prettier-ignore
export const JEJU_STOPS: Node[] = [
  node("stop:제주버스터미널", "제주버스터미널", "stop", 33.5, 126.515, ["제주시"]),
  node("stop:제주공항", "제주국제공항", "stop", 33.507, 126.493, ["제주시"]),
  node("stop:함덕", "함덕환승정류장", "stop", 33.543, 126.669, ["함덕"]),
  node("stop:세화", "세화환승정류장", "stop", 33.525, 126.857, ["세화"]),
  node("stop:성산", "성산환승정류장", "stop", 33.458, 126.928, ["성산"]),
  node("stop:표선", "표선환승정류장", "stop", 33.326, 126.834, ["표선"]),
  node("stop:남원", "남원환승정류장", "stop", 33.279, 126.718, []),
  node("stop:서귀포", "서귀포버스터미널", "stop", 33.249, 126.565, ["서귀포"]),
  node("stop:중문", "중문환승정류장", "stop", 33.25, 126.412, ["중문"]),
  node("stop:모슬포", "모슬포(대정)환승정류장", "stop", 33.219, 126.251, ["모슬포"]),
  node("stop:고산", "고산환승정류장", "stop", 33.3, 126.18, []),
  node("stop:한림", "한림환승정류장", "stop", 33.414, 126.269, ["한림"]),
  node("stop:애월", "애월환승정류장", "stop", 33.463, 126.331, ["애월"]),
];

function jeju(lineId: string, line: string, names: string, headway: number, speed: number, fare: number): Service[] {
  const stops = names.split(/\s+/).map((n) => `stop:${n}`);
  return (
    [
      ["down", stops],
      ["up", [...stops].reverse()],
    ] as const
  ).map(([d, seq]) =>
    service({
      id: `${lineId}:${d}`,
      mode: "city_bus",
      line,
      stops: [...seq],
      speed_kmh: speed,
      detour: 1.3,
      dwell_min: 1,
      headway_min: headway,
      first: t(5, 50),
      last: t(21, 0),
      flat_fare: fare,
      tags: ["jeju"],
    }),
  );
}

// prettier-ignore
export const JEJU_SERVICES: Service[] = [
  ...jeju("jeju-201", "201번", "제주버스터미널 함덕 세화 성산 표선 남원 서귀포", 20, 30, 1150),
  ...jeju("jeju-202", "202번", "제주버스터미널 애월 한림 고산 모슬포 중문 서귀포", 20, 30, 1150),
  ...jeju("jeju-181", "181번", "제주공항 제주버스터미널 서귀포", 30, 45, 3000),
  ...jeju("jeju-182", "182번", "제주공항 중문 서귀포", 30, 45, 3000),
];

export function buildNodesAndServices(cities: [string, [number, number, boolean]][]): [Node[], Service[]] {
  const terminals = busTerminals(cities);
  const nodes = [...RAIL_NODES, ...terminals, ...PORT_NODES, ...JEJU_STOPS];
  const services = [...RAIL_SERVICES, ...busServices(terminals), ...FERRY_SERVICES, ...JEJU_SERVICES];
  return [nodes, services];
}
