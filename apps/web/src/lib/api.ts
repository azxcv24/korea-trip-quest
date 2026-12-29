// The app's data layer. Planning used to be a server API; it now runs entirely in the browser
// (src/engine), with the traveller's own keys. The interface (JSON in, JSON out) is unchanged, so
// stored plans keep working.

import { PRESETS } from "@/engine/constraints";
import {
  ValidationError,
  constraintsToJson,
  placeToJson,
  planFromJson,
  planToJson,
  replanFromJson,
  tripFromJson,
} from "@/engine/models";
import { PlanningError } from "@/engine/planner";
import { THEMES } from "@/engine/themes";

import { getServices } from "./engine";
import type { ConstraintPreset, Health, Mode, Place, Plan, ReplanRequest, Theme, TripRequest } from "./types";

export class ApiError extends Error {
  constructor(
    /** 422: the request itself is wrong (bad input, no such backup); 500: something failed */
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function run<T>(job: () => Promise<T>): Promise<T> {
  try {
    return await job();
  } catch (e) {
    if (e instanceof ValidationError || e instanceof PlanningError) throw new ApiError(422, e.message);
    console.error(e);
    throw new ApiError(500, e instanceof Error ? `계획을 만들지 못했어요: ${e.message}` : "계획을 만들지 못했어요");
  }
}

export interface ShapesResult {
  /** false: the street-geometry server is off or paused — stop asking for this session */
  available: boolean;
  paths: ([number, number][] | null)[];
}

const presets = (): ConstraintPreset[] =>
  PRESETS.map((p) => ({ ...p, constraints: constraintsToJson(p.constraints) as ConstraintPreset["constraints"] }));

const themes = (): Theme[] => THEMES.map((t) => ({ ...t, places: t.places.map(placeToJson) }));

export const api = {
  shapes: (legs: { mode: Mode; path: [number, number][] }[]) =>
    run(async (): Promise<ShapesResult> => {
      const { shaper } = await getServices();
      const paths = await shaper.shapeMany(legs);
      return { available: shaper.available, paths };
    }),
  health: () =>
    run(async (): Promise<Health> => {
      const s = await getServices();
      return { status: "ok", providers: s.planner.providers.map((p) => p.name), sources: s.sources };
    }),
  presets: async () => presets(),
  themes: async () => themes(),
  places: (q: string) =>
    run(async (): Promise<Place[]> => {
      if (!q.trim()) return [];
      const { places } = await getServices();
      return (await places.search(q.slice(0, 100), 10)).map(placeToJson);
    }),
  createPlan: (trip: TripRequest) =>
    run(async () => {
      const { planner } = await getServices();
      return planToJson(await planner.build(tripFromJson(trip))) as Plan;
    }),
  replan: (plan: Plan, replan: ReplanRequest) =>
    run(async () => {
      const { planner } = await getServices();
      return planToJson(await planner.replan(planFromJson(plan), replanFromJson(replan))) as Plan;
    }),
  selectBackup: (plan: Plan, segmentIndex: number, itineraryId: string) =>
    run(async () => {
      const { planner } = await getServices();
      return planToJson(await planner.selectBackup(planFromJson(plan), segmentIndex, itineraryId)) as Plan;
    }),
};
