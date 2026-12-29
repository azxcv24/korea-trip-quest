// Curated trip themes built from the gazetteer.

import { cityPlace } from "./gazetteer";
import type { Place } from "./models";

export interface Theme {
  id: string;
  title: string;
  description: string;
  preset_id: string;
  round_trip: boolean;
  places: Place[];
}

const theme = (id: string, title: string, description: string, preset_id: string, names: string, round_trip = false): Theme => ({
  id,
  title,
  description,
  preset_id,
  round_trip,
  places: names.split(/\s+/).map(cityPlace),
});

export const THEMES: Theme[] = [
  theme(
    "nationwide",
    "전국일주",
    "서울에서 출발해 강원·경북·부산·남해안·호남·충청을 돌아 서울로",
    "all_transit",
    "서울 춘천 강릉 안동 경주 부산 통영 여수 목포 광주 전주 대전",
    true,
  ),
  theme(
    "coastline",
    "해안선 일주",
    "동해안 고성에서 남해안을 거쳐 서해안 인천까지",
    "all_transit",
    "고성 속초 양양 강릉 동해 삼척 울진 영덕 포항 울산 부산 거제 통영 남해 여수 고흥 완도 해남 목포 영광 부안 군산 보령 태안 인천",
  ),
  theme("east_coast", "동해안 7번 국도", "고성에서 부산까지 동해안을 따라 버스로", "bus_only", "고성 속초 양양 강릉 동해 삼척 울진 영덕 포항 울산 부산"),
  theme(
    "jeju_bus",
    "제주 시내버스 일주",
    "제주시에서 출발해 해안 마을을 시내버스로 한 바퀴",
    "city_bus_only",
    "제주시 애월 한림 모슬포 중문 서귀포 표선 성산 세화 함덕",
    true,
  ),
  theme("slow_train", "일반열차 전국 여행", "KTX 없이 무궁화·ITX로 도는 내일로 스타일", "slow_train", "서울 강릉 안동 경주 부산 순천 여수 전주 대전", true),
];
