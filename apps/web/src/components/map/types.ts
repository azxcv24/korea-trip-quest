export interface MapLine {
  id: string;
  /** (lat, lng) pairs */
  path: [number, number][];
  color: string;
  dashed?: boolean;
  weight?: number;
  opacity?: number;
}

export interface MapMarker {
  id: string;
  lat: number;
  lng: number;
  label: string;
  kind: "start" | "end" | "stop" | "current";
}

export interface MapViewProps {
  lines: MapLine[];
  markers: MapMarker[];
  /** false for small previews embedded in scrolling pages, so touch scrolling still works */
  interactive?: boolean;
}
