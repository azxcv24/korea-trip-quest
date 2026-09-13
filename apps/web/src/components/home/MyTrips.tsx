"use client";

import { ChevronRight, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { ModeIcon } from "@/components/ModeBadge";
import { fmtMonthDay } from "@/lib/format";
import { currentSegmentIndex, planTitle } from "@/lib/plan";
import { deletePlan, listPlans } from "@/lib/storage";
import type { Plan } from "@/lib/types";

export function MyTrips() {
  const [plans, setPlans] = useState<Plan[] | null>(null);

  useEffect(() => {
    listPlans().then(setPlans, () => setPlans([]));
  }, []);

  async function remove(plan: Plan) {
    if (!window.confirm(`"${planTitle(plan)}" 계획을 삭제할까요?`)) return;
    await deletePlan(plan.id);
    setPlans((list) => list?.filter((p) => p.id !== plan.id) ?? []);
  }

  return (
    <section className="mt-10">
      <h2 className="mb-3 text-lg font-bold">내 여행</h2>
      {plans === null ? (
        <div className="h-24 animate-pulse rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
      ) : plans.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-700">
          아직 만든 여행이 없어요. 아래 테마로 시작해 보세요.
        </p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {plans.map((plan) => {
            const done = currentSegmentIndex(plan);
            const total = plan.segments.length;
            return (
              <li
                key={plan.id}
                className="flex overflow-hidden rounded-2xl bg-white ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800"
              >
                <Link
                  href={`/trip?id=${plan.id}`}
                  className="flex min-w-0 flex-1 items-center gap-3 p-4 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold">{planTitle(plan)}</p>
                    <p className="mt-0.5 text-sm text-zinc-500">
                      {fmtMonthDay(plan.request.depart_at)} 출발 · {total}구간
                      {plan.version > 1 && ` · 재계획 ${plan.version - 1}회`}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                        <div
                          className="h-full rounded-full bg-blue-600"
                          style={{ width: `${total ? (Math.min(done, total) / total) * 100 : 0}%` }}
                        />
                      </div>
                      <span className="text-xs text-zinc-500 tabular-nums">
                        {Math.min(done, total)}/{total}
                      </span>
                    </div>
                    <div className="mt-2 flex gap-1 text-zinc-400">
                      {plan.request.constraints.allowed_modes.map((m) => (
                        <ModeIcon key={m} mode={m} className="size-4" />
                      ))}
                    </div>
                  </div>
                  <ChevronRight className="size-5 shrink-0 text-zinc-400" />
                </Link>
                <button
                  type="button"
                  onClick={() => remove(plan)}
                  aria-label={`${planTitle(plan)} 삭제`}
                  className="border-l border-zinc-100 px-3 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:border-zinc-800 dark:hover:bg-rose-950"
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
