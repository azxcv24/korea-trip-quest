"use client";

import { ChevronDown, Settings2 } from "lucide-react";
import { useState } from "react";

import { ModeIcon } from "@/components/ModeBadge";
import { Chip, cx } from "@/components/ui";
import { MODE_META, SELECTABLE_MODES } from "@/lib/modes";
import type { ConstraintPreset, Constraints, Mode } from "@/lib/types";

interface Props {
  presets: ConstraintPreset[];
  presetId: string | null;
  constraints: Constraints;
  /** presetId is null once the traveller customises a preset */
  onChange: (constraints: Constraints, presetId: string | null) => void;
}

const INPUT =
  "mt-1 h-11 w-full rounded-xl bg-white px-3 text-base ring-1 ring-zinc-300 dark:bg-zinc-900 dark:ring-zinc-700";

export function ConstraintEditor({ presets, presetId, constraints, onChange }: Props) {
  const [advanced, setAdvanced] = useState(false);
  const update = (patch: Partial<Constraints>) => onChange({ ...constraints, ...patch }, null);

  function toggleMode(mode: Mode) {
    const on = constraints.allowed_modes.includes(mode);
    const next = on
      ? constraints.allowed_modes.filter((m) => m !== mode)
      : [...constraints.allowed_modes, mode];
    if (next.length) update({ allowed_modes: next });
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {presets.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={presetId === p.id}
            onClick={() => onChange(p.constraints, p.id)}
            className={cx(
              "rounded-xl p-3 text-left ring-1 transition",
              presetId === p.id
                ? "bg-blue-50 ring-2 ring-blue-600 dark:bg-blue-950/60"
                : "bg-white ring-zinc-200 hover:ring-zinc-300 dark:bg-zinc-900 dark:ring-zinc-800",
            )}
          >
            <span className="block text-sm font-bold">{p.label}</span>
            <span className="mt-0.5 line-clamp-2 block text-xs text-zinc-500">{p.description}</span>
          </button>
        ))}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-zinc-500">
          허용할 이동수단{presetId === null && " · 직접 조정함"}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {SELECTABLE_MODES.map((mode) => (
            <Chip key={mode} active={constraints.allowed_modes.includes(mode)} onClick={() => toggleMode(mode)}>
              <ModeIcon mode={mode} className="size-4" />
              {MODE_META[mode].label}
            </Chip>
          ))}
        </div>
      </div>

      <div>
        <button
          type="button"
          onClick={() => setAdvanced(!advanced)}
          aria-expanded={advanced}
          className="flex items-center gap-1.5 text-sm font-semibold text-blue-700 dark:text-blue-400"
        >
          <Settings2 className="size-4" />
          세부 조건
          <ChevronDown className={cx("size-4 transition-transform", advanced && "rotate-180")} />
        </button>
        {advanced && (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              한 번에 걷는 최대 거리(m)
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={100}
                value={constraints.max_walk_m}
                onChange={(e) => update({ max_walk_m: Number(e.target.value) || 0 })}
                className={INPUT}
              />
            </label>
            <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              환승 최소 여유(분)
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={constraints.min_transfer_minutes}
                onChange={(e) => update({ min_transfer_minutes: Number(e.target.value) || 0 })}
                className={INPUT}
              />
            </label>
            <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              하루 이동 시작
              <input
                type="time"
                value={constraints.day_start.slice(0, 5)}
                onChange={(e) => e.target.value && update({ day_start: e.target.value })}
                className={INPUT}
              />
            </label>
            <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              하루 이동 종료
              <input
                type="time"
                value={constraints.day_end.slice(0, 5)}
                onChange={(e) => e.target.value && update({ day_end: e.target.value })}
                className={INPUT}
              />
            </label>
            <label className="col-span-2 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              구간당 최대 환승 횟수 (비우면 제한 없음)
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={constraints.max_transfers ?? ""}
                onChange={(e) =>
                  update({ max_transfers: e.target.value === "" ? null : Number(e.target.value) })
                }
                className={INPUT}
              />
            </label>
          </div>
        )}
      </div>
    </div>
  );
}
