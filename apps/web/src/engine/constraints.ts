// Hard constraints: itinerary validation and built-in presets.

import {
  type Constraints,
  type Itinerary,
  type Mode,
  TRANSIT_MODES,
  constraints,
  durationMin,
  transfersOf,
  transitLegs,
} from "./models";
import { pairwise } from "./pymath";
import { MINUTE, atKst, kstDay } from "./time";

export const MODE_LABELS: Record<Mode, string> = {
  walk: "도보",
  city_bus: "시내버스",
  village_bus: "마을버스",
  intercity_bus: "시외버스",
  express_bus: "고속버스",
  subway: "지하철",
  train_high_speed: "고속열차",
  train_normal: "일반열차",
  ferry: "여객선",
  flight: "항공",
  taxi: "택시",
};

/** Every reason the itinerary breaks the constraints; empty means it is allowed. */
export function violations(it: Itinerary, c: Constraints): string[] {
  const found: string[] = [];
  for (const leg of it.legs) {
    if (leg.mode === "walk") {
      if (leg.distance_m > c.max_walk_m) found.push(`도보 ${leg.distance_m}m가 허용치 ${c.max_walk_m}m를 넘습니다`);
    } else if (!c.allowed_modes.includes(leg.mode)) {
      found.push(`허용되지 않은 수단: ${MODE_LABELS[leg.mode]}`);
    }
  }
  const transit = transitLegs(it);
  for (const leg of transit) {
    const day = kstDay(leg.depart);
    if (leg.depart < atKst(day, c.day_start) || leg.arrive > atKst(day, c.day_end)) {
      found.push(`${leg.line || MODE_LABELS[leg.mode]} 운행이 이동 가능 시간대를 벗어납니다`);
    }
  }
  for (const [prev, next] of pairwise(transit)) {
    if (next.depart - prev.arrive < c.min_transfer_minutes * MINUTE) {
      found.push(`환승 여유가 ${c.min_transfer_minutes}분 미만입니다`);
    }
  }
  const transfers = transfersOf(it);
  if (c.max_transfers !== null && transfers > c.max_transfers) {
    found.push(`환승 ${transfers}회가 허용치 ${c.max_transfers}회를 넘습니다`);
  }
  const minutes = durationMin(it);
  if (c.max_segment_minutes !== null && minutes > c.max_segment_minutes) {
    found.push(`소요 ${minutes}분이 허용치 ${c.max_segment_minutes}분을 넘습니다`);
  }
  return found;
}

export interface ConstraintPreset {
  id: string;
  label: string;
  description: string;
  constraints: Constraints;
}

const BUSES: Mode[] = ["city_bus", "village_bus", "intercity_bus", "express_bus"];
const TRAINS: Mode[] = ["train_high_speed", "train_normal"];

export const PRESETS: ConstraintPreset[] = [
  {
    id: "all_transit",
    label: "모든 대중교통",
    description: "기차·버스·지하철·여객선을 자유롭게 조합",
    constraints: constraints(),
  },
  {
    id: "city_bus_only",
    label: "시내버스만",
    description: "시내·마을버스만 갈아타며 이동하는 챌린지. 첫차부터 막차까지 길게 이동",
    constraints: constraints({
      allowed_modes: ["city_bus", "village_bus"],
      max_walk_m: 2000,
      day_start: 5 * 60 + 30,
      day_end: 23 * 60,
    }),
  },
  {
    id: "train_only",
    label: "기차만",
    description: "KTX·ITX·무궁화 등 철도만 이용 (역까지는 도보)",
    constraints: constraints({ allowed_modes: TRAINS, max_walk_m: 3000, min_transfer_minutes: 10 }),
  },
  {
    id: "slow_train",
    label: "일반열차만",
    description: "KTX·SRT 없이 ITX·무궁화로만 (내일로 스타일)",
    constraints: constraints({ allowed_modes: ["train_normal"], max_walk_m: 3000, min_transfer_minutes: 10 }),
  },
  {
    id: "bus_only",
    label: "버스만",
    description: "시내·마을·시외·고속버스만",
    constraints: constraints({ allowed_modes: BUSES, max_walk_m: 2000 }),
  },
  {
    id: "no_high_speed",
    label: "고속열차 없이",
    description: "KTX·SRT를 뺀 모든 대중교통",
    constraints: constraints({ allowed_modes: TRANSIT_MODES.filter((m) => m !== "train_high_speed") }),
  },
];

export const PRESETS_BY_ID: Record<string, ConstraintPreset> = Object.fromEntries(PRESETS.map((p) => [p.id, p]));
