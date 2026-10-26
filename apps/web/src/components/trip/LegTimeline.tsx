import { Moon } from "lucide-react";
import { Fragment } from "react";

import { ModeBadge } from "@/components/ModeBadge";
import { TimingBadge } from "@/components/TimingBadge";
import { cx } from "@/components/ui";
import { fmtDistance, fmtDuration, fmtMonthDay, fmtTime, fmtWon, kstDate } from "@/lib/format";
import { MODE_META } from "@/lib/modes";
import type { Itinerary } from "@/lib/types";

const ROW = "grid grid-cols-[3rem_1rem_1fr] gap-x-2";

export function LegTimeline({ itinerary }: { itinerary: Itinerary }) {
  const last = itinerary.legs[itinerary.legs.length - 1];
  return (
    <ol>
      {itinerary.legs.map((leg, i) => {
        const prev = itinerary.legs[i - 1];
        const overnight = i > 0 && kstDate(prev.arrive_at) !== kstDate(leg.depart_at);
        const walk = leg.mode === "walk";
        const color = MODE_META[leg.mode].color;
        return (
          <Fragment key={i}>
            {overnight && (
              <li className="my-2 flex items-center gap-2 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                <Moon className="size-3.5" />
                {prev.destination.name}에서 숙박 · {fmtMonthDay(leg.depart_at)} 다시 출발
              </li>
            )}
            <li className={ROW}>
              <time className="pt-px text-right text-sm font-semibold tabular-nums">{fmtTime(leg.depart_at)}</time>
              <div className="flex flex-col items-center">
                <span className="mt-1 size-3 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                <span
                  className={cx("my-0.5 flex-1", walk ? "border-l-2 border-dotted border-zinc-400" : "w-1 rounded-full")}
                  style={walk ? undefined : { backgroundColor: color }}
                />
              </div>
              <div className="min-w-0 pb-4">
                <p className="truncate text-sm font-medium">{leg.origin.name}</p>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                  <ModeBadge mode={leg.mode} label={walk ? null : leg.line} />
                  {leg.trip_ref && <span className="font-medium">{leg.trip_ref}</span>}
                  <span>{fmtDuration(leg.duration_min)}</span>
                  {leg.distance_m > 0 && <span>{fmtDistance(leg.distance_m)}</span>}
                  {leg.stop_count ? <span>{leg.stop_count}개 역·정류장</span> : null}
                  {!walk && leg.fare_krw != null && <span>{fmtWon(leg.fare_krw)}</span>}
                  {!walk && leg.timing !== itinerary.timing && <TimingBadge timing={leg.timing} />}
                </div>
              </div>
            </li>
          </Fragment>
        );
      })}
      <li className={ROW}>
        <time className="text-right text-sm font-semibold tabular-nums">{fmtTime(last.arrive_at)}</time>
        <div className="flex justify-center">
          <span className="mt-1 size-3 rounded-full bg-zinc-900 ring-2 ring-zinc-300 dark:bg-zinc-100 dark:ring-zinc-600" />
        </div>
        <p className="truncate text-sm font-semibold">{last.destination.name}</p>
      </li>
    </ol>
  );
}
