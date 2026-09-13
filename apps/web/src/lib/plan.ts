import type { MapLine, MapMarker } from "@/components/map/types";

import { MODE_META } from "./modes";
import type { Itinerary, Place, Plan } from "./types";

export function planTitle(plan: Plan): string {
  if (plan.request.title) return plan.request.title;
  const last = plan.segments.at(-1)?.destination.name ?? plan.request.end?.name ?? "?";
  return `${plan.request.start.name} → ${last}`;
}

/** First segment the traveller has not finished; equals segments.length when the trip is done. */
export function currentSegmentIndex(plan: Plan): number {
  const i = plan.segments.findIndex((s) => s.status !== "done");
  return i === -1 ? plan.segments.length : i;
}

/** Totals derived from segments; the server's computed fields go stale after on-device edits. */
export function planSummary(plan: Plan) {
  const primaries = plan.segments.flatMap((s) => (s.primary ? [s.primary] : []));
  return {
    arriveAt: primaries.at(-1)?.arrive_at ?? null,
    fare: primaries.reduce((sum, it) => sum + (it.fare_krw ?? 0), 0),
    unreachable: plan.segments.filter((s) => s.status === "unreachable"),
  };
}

export function planStops(plan: Plan): Place[] {
  if (!plan.segments.length) return [plan.request.start];
  return [plan.segments[0].origin, ...plan.segments.map((s) => s.destination)];
}

export function routeSignature(it: Itinerary): string {
  return it.legs
    .filter((l) => l.mode !== "walk")
    .map((l) => `${l.mode}:${l.line}`)
    .join("|");
}

export function planLines(plan: Plan, focus: number | null): MapLine[] {
  const lines: MapLine[] = [];
  for (const seg of plan.segments) {
    const dim = focus !== null && focus !== seg.index;
    if (!seg.primary) {
      lines.push({
        id: `unreachable-${seg.index}`,
        path: [
          [seg.origin.lat, seg.origin.lng],
          [seg.destination.lat, seg.destination.lng],
        ],
        color: "#e11d48",
        dashed: true,
        weight: 3,
        opacity: dim ? 0.25 : 0.8,
      });
      continue;
    }
    seg.primary.legs.forEach((leg, i) => {
      if (leg.path.length < 2) return;
      lines.push({
        id: `${seg.index}-${i}`,
        path: leg.path,
        color: MODE_META[leg.mode].color,
        dashed: leg.mode === "walk",
        weight: focus === seg.index ? 7 : 5,
        opacity: dim ? 0.25 : seg.status === "done" ? 0.45 : 0.95,
      });
    });
  }
  return lines;
}

export function planMarkers(plan: Plan): MapMarker[] {
  const stops = planStops(plan);
  const first = stops[0];
  const last = stops.at(-1);
  const loop = stops.length > 1 && last && last.lat === first.lat && last.lng === first.lng;
  const visible = loop ? stops.slice(0, -1) : stops;
  return visible.map((p, i) => ({
    id: `stop-${i}`,
    lat: p.lat,
    lng: p.lng,
    label: p.name,
    kind: i === 0 ? "start" : !loop && i === visible.length - 1 ? "end" : "stop",
  }));
}

export function markSegmentDone(plan: Plan, index: number): Plan {
  return {
    ...plan,
    segments: plan.segments.map((s) => (s.index === index ? { ...s, status: "done" } : s)),
  };
}

/** Offline fallback for backup switching: swap in place without re-timing later segments. */
export function swapBackupLocally(plan: Plan, index: number, itineraryId: string): Plan {
  return {
    ...plan,
    segments: plan.segments.map((s) => {
      const chosen = s.backups.find((b) => b.id === itineraryId);
      if (s.index !== index || !chosen) return s;
      return {
        ...s,
        primary: chosen,
        backups: [...(s.primary ? [s.primary] : []), ...s.backups.filter((b) => b !== chosen)],
        status: "planned",
        notes: [...s.notes, "오프라인에서 전환함 — 연결되면 이후 구간 시간을 다시 계획하세요"],
      };
    }),
  };
}
