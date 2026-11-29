"use client";

import { ArrowLeft, Check, CircleAlert, Flag, LoaderCircle, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { MapView } from "@/components/map/MapView";
import { ModeIcon } from "@/components/ModeBadge";
import { Alert, Button, PageSpinner } from "@/components/ui";
import { useOnline } from "@/hooks/useOnline";
import { api } from "@/lib/api";
import { fmtDistance, fmtMonthDay, fmtTime, fmtWon } from "@/lib/format";
import { MODE_META } from "@/lib/modes";
import {
  currentSegmentIndex,
  markSegmentDone,
  planLines,
  planMarkers,
  planSummary,
  planTitle,
  swapBackupLocally,
} from "@/lib/plan";
import { applyShapes, shapeSegment } from "@/lib/shapes";
import { loadPlan, savePlan } from "@/lib/storage";
import type { Constraints, Plan, ReplanRequest } from "@/lib/types";

import { ReplanSheet } from "./ReplanSheet";
import { SegmentCard } from "./SegmentCard";

export default function TripView() {
  const id = useSearchParams().get("id");
  const online = useOnline();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [replanOpen, setReplanOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    loadPlan(id).then((stored) => {
      if (cancelled) return;
      setPlan(stored ?? null);
      if (stored) setExpanded(currentSegmentIndex(stored));
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Real street shapes for walking/bus legs: the open segment first, then the rest in the
  // background. Saved into the plan, so the map keeps them offline.
  // planRef always holds the newest plan (commit() updates it synchronously), so a shape result that
  // arrives late is applied on top of whatever the traveller changed meanwhile.
  const planRef = useRef<Plan | null>(null);
  const expandedRef = useRef(expanded);
  useEffect(() => {
    planRef.current = plan;
    expandedRef.current = expanded;
  }, [plan, expanded]);
  const planId = plan?.id;
  const planVersion = plan?.version;
  useEffect(() => {
    const start = planRef.current;
    if (!start || !online) return;
    let cancelled = false;
    const first = expandedRef.current ?? currentSegmentIndex(start);
    const order = [...new Set([first, ...start.segments.map((s) => s.index)])];
    void (async () => {
      for (const index of order) {
        if (cancelled) return;
        let patches;
        try {
          patches = await shapeSegment(planRef.current ?? start, index);
        } catch {
          return; // API unreachable: keep straight lines
        }
        if (cancelled) return; // left the trip (or it was replaced): don't write it back
        const latest = planRef.current;
        if (!latest || latest.id !== start.id || !patches.length) continue;
        const next = applyShapes(latest, patches);
        planRef.current = next;
        setPlan(next);
        await savePlan(next);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [planId, planVersion, online]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  const lines = useMemo(() => (plan ? planLines(plan, expanded) : []), [plan, expanded]);
  const markers = useMemo(() => (plan ? planMarkers(plan) : []), [plan]);

  const commit = useCallback(async (next: Plan, message?: string) => {
    planRef.current = next;
    setPlan(next);
    await savePlan(next);
    if (message) setToast(message);
  }, []);

  if (!id || (loaded && !plan)) return <Missing />;
  if (!plan) return <PageSpinner />;

  const total = plan.segments.length;
  const current = currentSegmentIndex(plan);
  const finished = current >= total;
  const summary = planSummary(plan);

  async function run(action: (p: Plan) => Promise<Plan>, message: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await commit(await action(plan!), message);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function selectBackup(segmentIndex: number, itineraryId: string) {
    if (!online) {
      void commit(swapBackupLocally(plan!, segmentIndex, itineraryId), "오프라인에서 백업 경로로 바꿨어요");
      return;
    }
    void run((p) => api.selectBackup(p, segmentIndex, itineraryId), "백업 경로로 바꾸고 이후 일정을 다시 맞췄어요");
  }

  async function replan(request: ReplanRequest) {
    if (await run((p) => api.replan(p, request), "남은 일정을 다시 계획했어요")) {
      setReplanOpen(false);
      setExpanded(request.next_segment_index);
    }
  }

  function arrive() {
    if (finished) return;
    void commit(markSegmentDone(plan!, current), `${plan!.segments[current].destination.name} 도착`);
    setExpanded(current + 1 < total ? current + 1 : null);
  }

  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <div className="relative h-[38dvh] shrink-0 md:order-2 md:h-full md:flex-1">
        <MapView lines={lines} markers={markers} />
        <Link
          href="/"
          aria-label="홈으로"
          className="absolute top-[max(env(safe-area-inset-top),0.75rem)] left-3 z-[1000] flex size-10 items-center justify-center rounded-full bg-white/95 shadow-md md:hidden dark:bg-zinc-900/95"
        >
          <ArrowLeft className="size-5" />
        </Link>
      </div>

      <aside className="flex min-h-0 flex-1 flex-col md:order-1 md:w-[420px] md:flex-none md:border-r md:border-zinc-200 lg:w-[460px] dark:md:border-zinc-800">
        <header className="border-b border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center gap-2">
            <Link
              href="/"
              aria-label="홈으로"
              className="-ml-2 hidden rounded-full p-2 hover:bg-zinc-100 md:block dark:hover:bg-zinc-800"
            >
              <ArrowLeft className="size-5" />
            </Link>
            <h1 className="min-w-0 flex-1 truncate text-lg font-bold">{planTitle(plan)}</h1>
            {plan.version > 1 && (
              <span className="shrink-0 rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                재계획 {plan.version - 1}회
              </span>
            )}
          </div>
          <dl className="mt-2 grid grid-cols-3 gap-2">
            <Stat label="진행" value={`${Math.min(current, total)} / ${total} 구간`} />
            <Stat
              label="도착 예정"
              value={summary.arriveAt ? `${fmtMonthDay(summary.arriveAt)} ${fmtTime(summary.arriveAt)}` : "-"}
            />
            <Stat label="교통비" value={fmtWon(summary.fare)} />
          </dl>
          <ConstraintSummary constraints={plan.request.constraints} />
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-zinc-50 p-4 dark:bg-zinc-950">
          {summary.unreachable.map((s) => (
            <Alert key={s.index} tone="warning">
              {s.origin.name} → {s.destination.name}: 허용된 이동수단으로는 경로가 없어요
            </Alert>
          ))}
          {error && <Alert tone="error">{error}</Alert>}
          {plan.segments.map((s) => (
            <SegmentCard
              key={`${s.index}-${s.primary?.id ?? "none"}`}
              segment={s}
              current={s.index === current}
              expanded={expanded === s.index}
              busy={busy}
              onToggle={() => setExpanded(expanded === s.index ? null : s.index)}
              onSelectBackup={(itineraryId) => selectBackup(s.index, itineraryId)}
            />
          ))}
          {finished && (
            <div className="flex flex-col items-center gap-2 rounded-2xl bg-emerald-50 p-6 text-center text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
              <Flag className="size-8" />
              <p className="font-bold">모든 구간을 완주했어요</p>
            </div>
          )}
        </div>

        <footer className="flex gap-2 border-t border-zinc-200 bg-white px-4 pt-3 pb-safe dark:border-zinc-800 dark:bg-zinc-900">
          <Button variant="secondary" className="flex-1" onClick={() => setReplanOpen(true)} disabled={busy || finished}>
            <RefreshCw className="size-4" />
            문제 발생
          </Button>
          <Button className="flex-[1.4] overflow-hidden" onClick={arrive} disabled={busy || finished}>
            <Check className="size-4" />
            <span className="truncate">
              {finished ? "완주" : `${plan.segments[current].destination.name} 도착`}
            </span>
          </Button>
        </footer>
      </aside>

      <ReplanSheet
        open={replanOpen}
        onClose={() => setReplanOpen(false)}
        plan={plan}
        currentIndex={current}
        online={online}
        busy={busy}
        onSubmit={replan}
        onSelectBackup={(itineraryId) => {
          selectBackup(current, itineraryId);
          setReplanOpen(false);
        }}
      />

      {busy && (
        <div className="fixed inset-0 z-[1300] flex items-center justify-center bg-black/30">
          <div className="flex items-center gap-3 rounded-2xl bg-white px-5 py-4 font-semibold shadow-xl dark:bg-zinc-900">
            <LoaderCircle className="size-5 animate-spin text-blue-600" />
            경로를 다시 찾는 중…
          </div>
        </div>
      )}
      {toast && (
        <div
          role="status"
          className="fixed inset-x-0 bottom-24 z-[1200] mx-auto w-fit max-w-[90vw] rounded-full bg-zinc-900 px-4 py-2 text-sm font-medium text-white shadow-lg dark:bg-zinc-100 dark:text-zinc-900"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-zinc-50 px-2.5 py-1.5 dark:bg-zinc-800/60">
      <dt className="text-[11px] text-zinc-500">{label}</dt>
      <dd className="truncate text-[13px] font-bold tabular-nums sm:text-sm">{value}</dd>
    </div>
  );
}

function ConstraintSummary({ constraints: c }: { constraints: Constraints }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
      <span className="flex items-center gap-1" aria-label="허용 수단">
        {c.allowed_modes.map((m) => (
          <span key={m} title={MODE_META[m].label} style={{ color: MODE_META[m].color }}>
            <ModeIcon mode={m} className="size-4" />
          </span>
        ))}
      </span>
      <span>
        {c.day_start.slice(0, 5)}–{c.day_end.slice(0, 5)} 이동
      </span>
      <span>도보 ≤ {fmtDistance(c.max_walk_m)}</span>
    </div>
  );
}

function Missing() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <CircleAlert className="size-10 text-zinc-400" />
      <p className="font-semibold">이 기기에 저장된 여행 계획을 찾을 수 없어요</p>
      <Link href="/" className="font-semibold text-blue-600">
        홈으로
      </Link>
    </main>
  );
}
