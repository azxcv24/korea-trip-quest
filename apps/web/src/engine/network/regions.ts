// Areas served by urban rail (도시철도·광역전철), used to keep synthetic subways where they exist.

// (이름, 남, 북, 서, 동) — 광역전철이 닿는 대략적인 범위
const METRO_AREAS: [string, number, number, number, number][] = [
  ["수도권", 36.75, 37.95, 126.55, 127.75], // 1호선 천안·신창, 경춘선 춘천까지
  ["부산·울산권", 35.05, 35.56, 128.85, 129.4], // 부산 도시철도, 김해경전철, 동해선 태화강까지
  ["대구권", 35.78, 36.0, 128.45, 128.85],
  ["광주", 35.08, 35.22, 126.76, 126.95],
  ["대전", 36.28, 36.43, 127.3, 127.47],
];

export function metroArea(lat: number, lng: number): string | null {
  for (const [name, south, north, west, east] of METRO_AREAS) {
    if (south <= lat && lat <= north && west <= lng && lng <= east) return name;
  }
  return null;
}

export function sameMetroArea(a: [number, number], b: [number, number]): string | null {
  const area = metroArea(a[0], a[1]);
  return area !== null && area === metroArea(b[0], b[1]) ? area : null;
}
