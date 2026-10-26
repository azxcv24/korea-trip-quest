import type {
  ConstraintPreset,
  Health,
  Mode,
  Place,
  Plan,
  ReplanRequest,
  Theme,
  TripRequest,
} from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    throw new ApiError(res.status, await errorMessage(res));
  }
  return (await res.json()) as T;
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const { detail } = (await res.json()) as { detail?: unknown };
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) return detail.map((d: { msg?: string }) => d.msg).join(", ");
  } catch {
    // non-JSON error body (e.g. proxy error page)
  }
  return res.status >= 500 ? "서버에 연결할 수 없어요" : `요청을 처리하지 못했어요 (${res.status})`;
}

export interface ShapesResult {
  /** false: the street-geometry server is off or paused — stop asking for this session */
  available: boolean;
  paths: ([number, number][] | null)[];
}

export const api = {
  shapes: (legs: { mode: Mode; path: [number, number][] }[]) =>
    request<ShapesResult>("/shapes", { legs }),
  health: () => request<Health>("/health"),
  presets: () => request<ConstraintPreset[]>("/presets"),
  themes: () => request<Theme[]>("/themes"),
  places: (q: string) => request<Place[]>(`/places?q=${encodeURIComponent(q)}`),
  createPlan: (trip: TripRequest) => request<Plan>("/plans", trip),
  replan: (plan: Plan, replan: ReplanRequest) =>
    request<Plan>("/plans/replan", { plan, request: replan }),
  selectBackup: (plan: Plan, segmentIndex: number, itineraryId: string) =>
    request<Plan>("/plans/select-backup", {
      plan,
      segment_index: segmentIndex,
      itinerary_id: itineraryId,
    }),
};
