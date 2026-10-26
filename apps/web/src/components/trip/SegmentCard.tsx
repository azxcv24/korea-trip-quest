"use client";

import { ArrowRight, Check, ChevronDown, CircleAlert, Moon, Shuffle, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { ModeBadge } from "@/components/ModeBadge";
import { TimingBadge } from "@/components/TimingBadge";
import { Button, cx } from "@/components/ui";
import { fmtDuration, fmtMonthDay, fmtTime, fmtWon } from "@/lib/format";
import { routeSignature } from "@/lib/plan";
import type { Itinerary, Segment } from "@/lib/types";

import { LegTimeline } from "./LegTimeline";

interface Props {
  segment: Segment;
  current: boolean;
  expanded: boolean;
  busy: boolean;
  onToggle: () => void;
  onSelectBackup: (itineraryId: string) => void;
}

export function SegmentCard({ segment: s, current, expanded, busy, onToggle, onSelectBackup }: Props) {
  const it = s.primary;
  const done = s.status === "done";
  const notes = [...s.notes, ...(it?.notes ?? [])];
  return (
    <article
      className={cx(
        "overflow-hidden rounded-2xl bg-white ring-1 dark:bg-zinc-900",
        current ? "ring-2 ring-blue-500" : "ring-zinc-200 dark:ring-zinc-800",
      )}
    >
      {s.overnight_before && (
        <div className="flex items-center gap-2 bg-indigo-50 px-4 py-1.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
          <Moon className="size-3.5" />
          {s.origin.name}에서 숙박
        </div>
      )}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className={cx("flex w-full items-start gap-3 p-4 text-left", done && "opacity-60")}
      >
        <span
          className={cx(
            "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-bold",
            done
              ? "bg-emerald-600 text-white"
              : current
                ? "bg-blue-600 text-white"
                : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
          )}
        >
          {done ? <Check className="size-4" /> : s.index + 1}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 font-semibold">
            <span className="truncate">{s.origin.name}</span>
            <ArrowRight className="size-4 shrink-0 text-zinc-400" />
            <span className="truncate">{s.destination.name}</span>
          </span>
          {it ? (
            <>
              <span className="mt-0.5 block text-sm text-zinc-600 tabular-nums dark:text-zinc-400">
                {fmtMonthDay(it.depart_at)} {fmtTime(it.depart_at)}–{fmtTime(it.arrive_at)} · {fmtDuration(it.duration_min)}
              </span>
              <span className="mt-2 flex flex-wrap items-center gap-1">
                {it.modes.map((m) => (
                  <ModeBadge key={m} mode={m} />
                ))}
                <TimingBadge timing={it.timing} />
                {it.transfers > 0 && <span className="text-xs text-zinc-500">환승 {it.transfers}회</span>}
              </span>
            </>
          ) : (
            <span className="mt-1 flex items-center gap-1 text-sm font-medium text-rose-600">
              <TriangleAlert className="size-4" />
              제약 안에서 경로 없음
            </span>
          )}
        </span>
        <span className="flex flex-col items-end gap-1">
          {it && <span className="text-sm font-semibold tabular-nums">{fmtWon(it.fare_krw)}</span>}
          <ChevronDown className={cx("size-5 text-zinc-400 transition-transform", expanded && "rotate-180")} />
        </span>
      </button>

      {expanded && (
        <div className="border-t border-zinc-100 p-4 dark:border-zinc-800">
          {notes.length > 0 && (
            <ul className="mb-3 space-y-1">
              {notes.map((note, i) => (
                <li key={i} className="flex gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                  <CircleAlert className="mt-px size-3.5 shrink-0" />
                  {note}
                </li>
              ))}
            </ul>
          )}
          {it && <LegTimeline itinerary={it} />}
          {s.backups.length > 0 && (
            <section className="mt-2">
              <h4 className="mb-2 flex items-center gap-1.5 text-sm font-bold">
                <Shuffle className="size-4" />
                백업 경로 {s.backups.length}개
              </h4>
              <ul className="space-y-2">
                {s.backups.map((b) => (
                  <BackupRow
                    key={b.id}
                    backup={b}
                    primary={it}
                    disabled={busy || done}
                    onSelect={() => onSelectBackup(b.id)}
                  />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </article>
  );
}

function BackupRow({
  backup,
  primary,
  disabled,
  onSelect,
}: {
  backup: Itinerary;
  primary: Itinerary | null;
  disabled: boolean;
  onSelect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const sameRoute = primary !== null && routeSignature(primary) === routeSignature(backup);
  return (
    <li className="rounded-xl bg-zinc-50 p-3 dark:bg-zinc-800/60">
      <div className="flex items-start gap-3">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="min-w-0 flex-1 text-left">
          <span className="block text-xs font-semibold text-blue-700 dark:text-blue-400">
            {sameRoute ? "놓쳤을 때 · 같은 노선 다음 편" : "결행·만석일 때 · 다른 노선"}
          </span>
          <span className="block text-sm tabular-nums">
            {fmtTime(backup.depart_at)}–{fmtTime(backup.arrive_at)} · {fmtDuration(backup.duration_min)} ·{" "}
            {fmtWon(backup.fare_krw)}
          </span>
          <span className="mt-1 flex flex-wrap gap-1">
            {backup.modes.map((m) => (
              <ModeBadge key={m} mode={m} />
            ))}
            <TimingBadge timing={backup.timing} />
          </span>
        </button>
        <Button size="sm" variant="secondary" onClick={onSelect} disabled={disabled}>
          이 경로로
        </Button>
      </div>
      {open && (
        <div className="mt-3">
          <LegTimeline itinerary={backup} />
        </div>
      )}
    </li>
  );
}
