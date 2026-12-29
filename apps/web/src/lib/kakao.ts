// Kakao Maps JavaScript SDK, loaded once with the traveller's own JavaScript key. The same load
// serves the map and keyword place search (`services` library). Kakao checks the page's address
// against the sites registered for that key, so the key only works on sites its owner allowed.

import type { KakaoDoc } from "@/engine/places";

let sdk: { key: string; ready: Promise<void> } | null = null;

export function loadKakao(appKey: string): Promise<void> {
  if (sdk && sdk.key === appKey) return sdk.ready;
  const ready = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(appKey)}&autoload=false&libraries=services`;
    script.async = true;
    script.onload = () => {
      if (typeof kakao === "undefined" || !kakao.maps) {
        sdk = null;
        reject(new Error("카카오 지도 SDK를 불러오지 못했어요 — JavaScript 키와 등록한 사이트 주소를 확인하세요"));
        return;
      }
      kakao.maps.load(() => resolve());
    };
    script.onerror = () => {
      sdk = null;
      script.remove();
      reject(new Error("카카오 지도를 불러오지 못했어요 — 네트워크나 JavaScript 키를 확인하세요"));
    };
    document.head.appendChild(script);
  });
  sdk = { key: appKey, ready };
  return ready;
}

/** Kakao keyword search through the SDK (the REST API would need a second, REST key). */
export function kakaoKeywordSearch(appKey: string) {
  return async (query: string, size: number): Promise<KakaoDoc[]> => {
    await loadKakao(appKey);
    return new Promise((resolve, reject) => {
      new kakao.maps.services.Places().keywordSearch(
        query,
        (data, status) => {
          if (status === kakao.maps.services.Status.OK) resolve(data);
          else if (status === kakao.maps.services.Status.ZERO_RESULT) resolve([]);
          else reject(new Error("카카오 장소 검색 실패"));
        },
        { size },
      );
    });
  };
}
