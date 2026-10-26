import type { MapMarker } from "./types";

const KIND_CLASS: Record<MapMarker["kind"], string> = {
  start: "bg-emerald-600 text-white",
  end: "bg-rose-600 text-white",
  stop: "bg-white text-zinc-900 ring-1 ring-zinc-300",
  current: "bg-blue-600 text-white",
};

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** Label-pin HTML shared by both map engines; anchor it at its bottom centre. */
export function markerHtml(marker: MapMarker): string {
  return (
    `<div class="flex w-max flex-col items-center">` +
    `<span class="rounded-full px-2 py-0.5 text-xs font-bold whitespace-nowrap shadow-md ${KIND_CLASS[marker.kind]}">${escapeHtml(marker.label)}</span>` +
    `<span class="h-2 w-0.5 bg-zinc-700"></span>` +
    `<span class="-mt-0.5 size-2 rounded-full bg-zinc-800 ring-2 ring-white"></span>` +
    `</div>`
  );
}
