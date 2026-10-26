import { CalendarCheck, Clock, FlaskConical } from "lucide-react";

import { cx } from "@/components/ui";
import type { Timing } from "@/lib/types";

const META: Record<Timing, { label: string; hint: string; className: string; icon: typeof Clock }> = {
  scheduled: {
    label: "시간표",
    hint: "운영사 시간표(TAGO 등) 기준 시각",
    className: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
    icon: CalendarCheck,
  },
  estimated: {
    label: "추정",
    hint: "경로·소요 시간은 실제 데이터지만 출발 시각은 배차 간격으로 추정",
    className: "bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
    icon: Clock,
  },
  synthetic: {
    label: "모의",
    hint: "API 키가 없어 만든 모의 시각 — 실제 운행과 다릅니다",
    className: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400",
    icon: FlaskConical,
  },
};

export function TimingBadge({ timing, className }: { timing: Timing | undefined; className?: string }) {
  // Plans saved before this field existed have no timing; they came from the mock network.
  const meta = META[timing ?? "synthetic"];
  const Icon = meta.icon;
  return (
    <span
      title={meta.hint}
      className={cx(
        "inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold",
        meta.className,
        className,
      )}
    >
      <Icon className="size-3" aria-hidden />
      {meta.label}
    </span>
  );
}
