// Place search: the built-in city gazetteer first, then Kakao keyword search when a key is set.
//
// Kakao results come from the Kakao Maps JavaScript SDK (`services` library) with the traveller's
// own JavaScript key, so no server holds a key. Terms forbid storing results → never cached.

import { searchPlaces } from "./gazetteer";
import { distanceKm } from "./geo";
import { type Place, place } from "./models";

const PROVINCES: Record<string, string> = {
  서울특별시: "서울", 부산광역시: "부산", 대구광역시: "대구", 인천광역시: "인천",
  광주광역시: "광주", 대전광역시: "대전", 울산광역시: "울산", 세종특별자치시: "세종",
  경기도: "경기", 강원특별자치도: "강원", 강원도: "강원", 충청북도: "충북", 충청남도: "충남",
  전북특별자치도: "전북", 전라북도: "전북", 전라남도: "전남", 경상북도: "경북",
  경상남도: "경남", 제주특별자치도: "제주",
}; // prettier-ignore
const ISLAND_COUNTIES = ["울릉군"];

/** '강원특별자치도 강릉시 교동 …' → '강원 강릉시'. */
export function regionOf(address: string): string | null {
  const parts = address.split(/\s+/).filter(Boolean);
  if (!parts.length) return null;
  const province = PROVINCES[parts[0]] ?? parts[0];
  return parts.length > 1 ? `${province} ${parts[1]}` : province;
}

/** A Kakao keyword-search document (REST `documents[]` and SDK `data[]` share the shape). */
export interface KakaoDoc {
  place_name?: unknown;
  x?: unknown;
  y?: unknown;
  address_name?: unknown;
  road_address_name?: unknown;
  category_group_code?: unknown;
}

export function toPlace(doc: KakaoDoc): Place | null {
  const lat = Number(doc.y);
  const lng = Number(doc.x);
  const name = typeof doc.place_name === "string" ? doc.place_name.trim() : "";
  if (!name || name.length > 200 || doc.x == null || doc.y == null || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const address = String(doc.road_address_name || doc.address_name || "");
  const region = regionOf(String(doc.address_name || address));
  const tags = ["kakao"];
  if (doc.category_group_code) tags.push(String(doc.category_group_code));
  if ((region ?? "").startsWith("제주") || ISLAND_COUNTIES.some((c) => address.includes(c))) tags.push("island");
  return place(name, lat, lng, region, tags);
}

export type KeywordSearch = (query: string, size: number) => Promise<KakaoDoc[]>;

const same = (a: Place, b: Place) => a.name === b.name && distanceKm(a, b) < 0.3;

export class PlaceSearch {
  constructor(
    private readonly kakao: KeywordSearch | null = null,
    private readonly onError: (error: unknown) => void = () => {},
  ) {}

  async search(q: string, limit = 10): Promise<Place[]> {
    const local = searchPlaces(q, limit);
    if (this.kakao === null) return local;
    let remote: Place[];
    try {
      const docs = await this.kakao(q, Math.max(1, Math.min(15, limit)));
      remote = docs.map(toPlace).filter((p): p is Place => p !== null);
    } catch (e) {
      this.onError(e);
      return local;
    }
    const term = q.trim();
    // 도시 이름("강릉")은 테마·노선망이 도시 단위로 다루므로 맨 앞에 둔다
    const out = local.filter((p) => p.name.startsWith(term)).slice(0, 3);
    for (const p of [...remote, ...local]) if (!out.some((o) => same(p, o))) out.push(p);
    return out.slice(0, limit);
  }
}
