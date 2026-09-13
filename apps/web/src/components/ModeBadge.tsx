import { createElement } from "react";

import { MODE_META } from "@/lib/modes";
import type { Mode } from "@/lib/types";

export function ModeIcon({ mode, className }: { mode: Mode; className?: string }) {
  return createElement(MODE_META[mode].icon, { className, "aria-hidden": true });
}

export function ModeBadge({ mode, label }: { mode: Mode; label?: string | null }) {
  const meta = MODE_META[mode];
  return (
    <span
      className="inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold text-white"
      style={{ backgroundColor: meta.color }}
    >
      <ModeIcon mode={mode} className="size-3.5 shrink-0" />
      <span className="truncate">{label ?? meta.label}</span>
    </span>
  );
}
