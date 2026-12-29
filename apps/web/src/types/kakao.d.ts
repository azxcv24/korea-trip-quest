// Minimal typings for the parts of the Kakao Maps JavaScript SDK this app uses.
// https://apis.map.kakao.com/web/documentation/

declare namespace kakao.maps {
  function load(callback: () => void): void;

  class LatLng {
    constructor(lat: number, lng: number);
  }

  class LatLngBounds {
    constructor();
    extend(latlng: LatLng): void;
    isEmpty(): boolean;
  }

  class Map {
    constructor(container: HTMLElement, options: { center: LatLng; level?: number });
    setBounds(
      bounds: LatLngBounds,
      paddingTop?: number,
      paddingRight?: number,
      paddingBottom?: number,
      paddingLeft?: number,
    ): void;
    setDraggable(draggable: boolean): void;
    setZoomable(zoomable: boolean): void;
    relayout(): void;
  }

  class Polyline {
    constructor(options: {
      map?: Map;
      path: LatLng[];
      strokeWeight?: number;
      strokeColor?: string;
      strokeOpacity?: number;
      strokeStyle?: "solid" | "shortdash" | "dash";
    });
    setMap(map: Map | null): void;
  }

  class CustomOverlay {
    constructor(options: {
      map?: Map;
      position: LatLng;
      content: string | HTMLElement;
      xAnchor?: number;
      yAnchor?: number;
      zIndex?: number;
    });
    setMap(map: Map | null): void;
  }
}

declare namespace kakao.maps.services {
  const Status: { OK: string; ZERO_RESULT: string; ERROR: string };

  interface PlaceResult {
    place_name: string;
    x: string;
    y: string;
    address_name?: string;
    road_address_name?: string;
    category_group_code?: string;
  }

  class Places {
    constructor();
    keywordSearch(
      keyword: string,
      callback: (data: PlaceResult[], status: string) => void,
      options?: { size?: number; page?: number },
    ): void;
  }
}
