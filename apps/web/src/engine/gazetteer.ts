// Built-in gazetteer: city-level waypoints for themes, offline search and the transit network.
//
// Coordinates are approximate city-centre points. They identify *cities* ("reach 경주"), so the
// network provider treats any station or terminal of the same city as arriving there.

import { type Place, place } from "./models";

export const CITY_TAG = "city"; // a city-level waypoint, not a precise point

const p = (name: string, lat: number, lng: number, region: string, ...tags: string[]): Place =>
  place(name, lat, lng, region, [CITY_TAG, ...tags]);

const LIST: Place[] = [
  p("서울", 37.5547, 126.9707, "서울"),
  p("인천", 37.4563, 126.7052, "인천", "coast"),
  p("수원", 37.2636, 127.0286, "경기"),
  p("춘천", 37.8850, 127.7170, "강원"),
  p("원주", 37.3422, 127.9202, "강원"),
  p("평창", 37.3705, 128.3903, "강원"),
  p("정선", 37.3807, 128.6608, "강원"),
  p("고성", 38.3806, 128.4678, "강원", "coast"),
  p("속초", 38.2070, 128.5918, "강원", "coast"),
  p("양양", 38.0754, 128.6190, "강원", "coast"),
  p("강릉", 37.7640, 128.8990, "강원", "coast"),
  p("동해", 37.5247, 129.1143, "강원", "coast"),
  p("삼척", 37.4499, 129.1652, "강원", "coast"),
  p("제천", 37.1326, 128.1910, "충북"),
  p("단양", 36.9846, 128.3655, "충북"),
  p("청주", 36.6424, 127.4890, "충북"),
  p("천안", 36.8151, 127.1139, "충남"),
  p("공주", 36.4466, 127.1190, "충남"),
  p("태안", 36.7456, 126.2980, "충남", "coast"),
  p("보령", 36.3334, 126.6128, "충남", "coast"),
  p("세종", 36.4800, 127.2890, "세종"),
  p("대전", 36.3326, 127.4343, "대전"),
  p("울진", 36.9930, 129.4004, "경북", "coast"),
  p("영덕", 36.4150, 129.3653, "경북", "coast"),
  p("안동", 36.5680, 128.7290, "경북"),
  p("포항", 36.0190, 129.3435, "경북", "coast"),
  p("경주", 35.8390, 129.2110, "경북"),
  p("대구", 35.8714, 128.6014, "대구"),
  p("울산", 35.5384, 129.3114, "울산", "coast"),
  p("부산", 35.1152, 129.0422, "부산", "coast"),
  p("창원", 35.2280, 128.6811, "경남"),
  p("진주", 35.1800, 128.1076, "경남"),
  p("거제", 34.8806, 128.6211, "경남", "coast"),
  p("통영", 34.8544, 128.4331, "경남", "coast"),
  p("남해", 34.8376, 127.8924, "경남", "coast"),
  p("여수", 34.7604, 127.6622, "전남", "coast"),
  p("순천", 34.9507, 127.4872, "전남"),
  p("고흥", 34.6112, 127.2850, "전남", "coast"),
  p("완도", 34.3110, 126.7550, "전남", "coast"),
  p("해남", 34.5733, 126.5992, "전남", "coast"),
  p("목포", 34.8118, 126.3922, "전남", "coast"),
  p("영광", 35.2772, 126.5120, "전남", "coast"),
  p("광주", 35.1595, 126.8526, "광주"),
  p("남원", 35.4164, 127.3903, "전북"),
  p("전주", 35.8242, 127.1480, "전북"),
  p("부안", 35.7317, 126.7335, "전북", "coast"),
  p("군산", 35.9676, 126.7366, "전북", "coast"),
  p("제주시", 33.4996, 126.5312, "제주", "island", "coast"),
  p("애월", 33.4630, 126.3310, "제주", "island", "coast"),
  p("한림", 33.4140, 126.2690, "제주", "island", "coast"),
  p("모슬포", 33.2190, 126.2510, "제주", "island", "coast"),
  p("중문", 33.2500, 126.4120, "제주", "island", "coast"),
  p("서귀포", 33.2541, 126.5601, "제주", "island", "coast"),
  p("표선", 33.3260, 126.8340, "제주", "island", "coast"),
  p("성산", 33.4580, 126.9280, "제주", "island", "coast"),
  p("세화", 33.5250, 126.8570, "제주", "island", "coast"),
  p("함덕", 33.5430, 126.6690, "제주", "island", "coast"),
];

export const PLACES: ReadonlyMap<string, Place> = new Map(LIST.map((x) => [x.name, x]));

export function cityPlace(name: string): Place {
  const found = PLACES.get(name);
  if (!found) throw new Error(`unknown city ${name}`);
  return found;
}

export function searchPlaces(q: string, limit = 10): Place[] {
  const term = q.trim();
  const hits = [...PLACES.values()].filter((x) => x.name.includes(term) || (x.region !== null && x.region.includes(term)));
  // Python sorted by (not startswith, len): stable, prefix matches first, then shorter names
  hits.sort((a, b) => Number(!a.name.startsWith(term)) - Number(!b.name.startsWith(term)) || a.name.length - b.name.length);
  return hits.slice(0, limit);
}
