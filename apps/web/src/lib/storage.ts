// Plans live on the device so they stay viewable (and backups switchable) with no connection.
import { createStore, del, get, set, values, type UseStore } from "idb-keyval";

import type { Plan } from "./types";

let store: UseStore | undefined;

function plans(): UseStore {
  store ??= createStore("korea-trip-quest", "plans");
  return store;
}

export function savePlan(plan: Plan): Promise<void> {
  return set(plan.id, plan, plans());
}

export function loadPlan(id: string): Promise<Plan | undefined> {
  return get<Plan>(id, plans());
}

export async function listPlans(): Promise<Plan[]> {
  const all = await values<Plan>(plans());
  return all.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function deletePlan(id: string): Promise<void> {
  return del(id, plans());
}
