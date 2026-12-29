// JSON shapes of plans as the engine (src/engine/models.ts) writes them, including computed fields.

export type Mode =
  | "walk"
  | "city_bus"
  | "village_bus"
  | "intercity_bus"
  | "express_bus"
  | "subway"
  | "train_high_speed"
  | "train_normal"
  | "ferry"
  | "flight"
  | "taxi";

/** Where clock times come from: an operator timetable, an estimate, or invented mock data. */
export type Timing = "scheduled" | "estimated" | "synthetic";

export interface Place {
  name: string;
  lat: number;
  lng: number;
  region?: string | null;
  tags?: string[];
}

export interface Leg {
  mode: Mode;
  line: string | null;
  trip_ref: string | null;
  origin: Place;
  destination: Place;
  depart_at: string;
  arrive_at: string;
  distance_m: number;
  fare_krw: number | null;
  stop_count: number | null;
  path: [number, number][];
  timing: Timing;
  /** path follows real streets/footpaths (otherwise straight lines between stops) */
  shaped?: boolean;
  duration_min: number;
}

export interface Itinerary {
  id: string;
  provider: string;
  legs: Leg[];
  quoted_fare_krw: number | null;
  notes: string[];
  depart_at: string;
  arrive_at: string;
  duration_min: number;
  transfers: number;
  walk_m: number;
  fare_krw: number | null;
  modes: Mode[];
  overnights: number;
  timing: Timing;
}

export interface Constraints {
  allowed_modes: Mode[];
  max_walk_m: number;
  max_transfers: number | null;
  max_segment_minutes: number | null;
  min_transfer_minutes: number;
  day_start: string;
  day_end: string;
}

export interface TripRequest {
  title?: string | null;
  theme_id?: string | null;
  preset_id?: string | null;
  start: Place;
  end?: Place | null;
  round_trip: boolean;
  waypoints: Place[];
  optimize_order: boolean;
  depart_at: string;
  constraints: Constraints;
  stay_minutes: number;
  backups_per_segment: number;
}

export type SegmentStatus = "planned" | "done" | "unreachable";

export interface Segment {
  index: number;
  origin: Place;
  destination: Place;
  earliest_depart_at: string;
  primary: Itinerary | null;
  backups: Itinerary[];
  status: SegmentStatus;
  overnight_before: boolean;
  notes: string[];
}

export type Disruption = "missed" | "cancelled" | "delayed" | "closed" | "manual";

export interface ReplanRecord {
  version: number;
  at: string;
  disruption: Disruption;
  from_segment: number;
  note: string | null;
}

export interface Plan {
  id: string;
  version: number;
  created_at: string;
  request: TripRequest;
  segments: Segment[];
  history: ReplanRecord[];
  /** 재계획 때 이용 불가로 지정한 노선·편 (이후 재계획·백업 전환에도 계속 뺀다) */
  excluded?: string[];
  arrive_at: string | null;
  total_fare_krw: number;
  warnings: string[];
}

export interface ReplanRequest {
  current: Place;
  now: string;
  next_segment_index: number;
  disruption: Disruption;
  exclude_lines: string[];
  skip_waypoints: string[];
  constraints?: Constraints | null;
  note?: string | null;
}

export interface ConstraintPreset {
  id: string;
  label: string;
  description: string;
  constraints: Constraints;
}

export interface Theme {
  id: string;
  title: string;
  description: string;
  preset_id: string;
  round_trip: boolean;
  places: Place[];
}

export interface SourceInfo {
  id: string;
  label: string;
  role: "places" | "city" | "intercity" | "timetable" | "shapes";
  /** real upstream data (false = built-in or mock data) */
  live: boolean;
}

export interface Health {
  status: string;
  providers: string[];
  sources: SourceInfo[];
}
