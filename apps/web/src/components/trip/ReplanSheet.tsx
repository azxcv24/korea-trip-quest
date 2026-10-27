"use client";

import { LocateFixed, Shuffle, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";

import { ModeBadge } from "@/components/ModeBadge";
import { PlaceSearch } from "@/components/PlaceSearch";
import { TimingBadge } from "@/components/TimingBadge";
import { Button, Chip, Sheet } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtDuration, fmtTime, fmtTimeRange, fromKstInput, toKstInput } from "@/lib/format";
import type { ConstraintPreset, Disruption, Place, Plan, ReplanRequest, Segment } from "@/lib/types";

const REASONS: { id: Disruption; label: string; hint: string }[] = [
  { id: "missed", label: "놓쳤어요", hint: "같은 노선 다음 편이나 다른 경로로 남은 일정을 다시 맞춰요." },
  { id: "cancelled", label: "결행·운휴", hint: "이용할 수 없는 노선·편을 빼고 다시 찾아요." },
  { id: "delayed", label: "지연", hint: "실제로 움직일 수 있는 시각부터 이후 일정을 다시 맞춰요." },
  { id: "closed", label: "경유지 못 감", hint: "갈 수 없는 경유지를 건너뛰고 다시 계획해요." },
  { id: "manual", label: "직접 조정", hint: "지금 위치와 시각에서 남은 일정을 다시 짜요." },
];

const INPUT =
  "h-11 w-full rounded-xl bg-white px-3 text-base ring-1 ring-zinc-300 dark:bg-zinc-900 dark:ring-zinc-700";

interface FormProps {
  plan: Plan;
  currentIndex: number;
  online: boolean;
  busy: boolean;
  onSubmit: (request: ReplanRequest) => void;
  onSelectBackup: (itineraryId: string) => void;
}

export function ReplanSheet({ open, onClose, ...form }: FormProps & { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="문제 발생 · 재계획">
      {/* mounted only while open so every visit starts from a fresh form */}
      {open && <ReplanForm {...form} />}
    </Sheet>
  );
}

function ReplanForm({ plan, currentIndex, online, busy, onSubmit, onSelectBackup }: FormProps) {
  const segment: Segment | undefined = plan.segments[currentIndex];
  const origin = segment?.origin ?? plan.segments.at(-1)?.destination ?? plan.request.start;
  const lines = cancellableLines(segment);
  const skippable = plan.segments.slice(currentIndex, -1).map((s) => s.destination.name);

  const [reason, setReason] = useState<Disruption>("missed");
  const [where, setWhere] = useState<"origin" | "other">("origin");
  const [other, setOther] = useState<Place | null>(null);
  // Replanning before the trip has started must not pull the schedule earlier than planned.
  const [now, setNow] = useState(() =>
    toKstInput(new Date(Math.max(Date.now(), segment ? Date.parse(segment.earliest_depart_at) : 0))),
  );
  const [exclude, setExclude] = useState<string[]>([]);
  const [skip, setSkip] = useState<string[]>([]);
  const [presets, setPresets] = useState<ConstraintPreset[]>([]);
  const [relaxTo, setRelaxTo] = useState("");

  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    api.presets().then(
      (list) => !cancelled && setPresets(list),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [online]);

  const current = where === "origin" ? origin : other;
  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  function chooseReason(next: Disruption) {
    setReason(next);
    if (next === "cancelled") setExclude(lines.filter((l) => l.run).map((l) => l.value));
  }

  function submit() {
    if (!current) return;
    onSubmit({
      current,
      now: fromKstInput(now),
      next_segment_index: currentIndex,
      disruption: reason,
      exclude_lines: reason === "cancelled" ? exclude : [],
      skip_waypoints: skip,
      constraints: presets.find((p) => p.id === relaxTo)?.constraints ?? null,
    });
  }

  return (
    <div className="space-y-6">
      {segment && segment.backups.length > 0 && (
        <section>
          <h3 className="flex items-center gap-1.5 text-sm font-bold">
            <Shuffle className="size-4" />
            미리 준비한 백업 경로
          </h3>
          <p className="mt-0.5 mb-2 text-xs text-zinc-500">연결이 없어도 바로 전환할 수 있어요.</p>
          <ul className="space-y-2">
            {segment.backups.map((b) => (
              <li key={b.id} className="flex items-center gap-3 rounded-xl bg-zinc-50 p-3 dark:bg-zinc-800/60">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold tabular-nums">
                    {fmtTimeRange(b.depart_at, b.arrive_at)} · {fmtDuration(b.duration_min)}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {b.legs
                      .filter((leg) => leg.mode !== "walk")
                      .map((leg, i) => (
                        <ModeBadge key={i} mode={leg.mode} label={leg.trip_ref ?? leg.line} />
                      ))}
                    <TimingBadge timing={b.timing} />
                  </div>
                </div>
                <Button size="sm" onClick={() => onSelectBackup(b.id)} disabled={busy}>
                  전환
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3 className="mb-2 text-sm font-bold">무슨 일이 있었나요?</h3>
        <div className="flex flex-wrap gap-1.5">
          {REASONS.map((r) => (
            <Chip key={r.id} active={reason === r.id} onClick={() => chooseReason(r.id)}>
              {r.label}
            </Chip>
          ))}
        </div>
        <p className="mt-2 text-xs text-zinc-500">{REASONS.find((r) => r.id === reason)?.hint}</p>
      </section>

      {reason === "cancelled" && lines.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-bold">이용할 수 없는 노선·편</h3>
          <div className="flex flex-wrap gap-1.5">
            {lines.map((line) => (
              <Chip
                key={line.value}
                active={exclude.includes(line.value)}
                onClick={() => setExclude(toggle(exclude, line.value))}
              >
                {line.label}
              </Chip>
            ))}
          </div>
        </section>
      )}

      <section>
        <h3 className="mb-2 text-sm font-bold">지금 어디에 있나요?</h3>
        <div className="mb-2 flex flex-wrap gap-1.5">
          <Chip active={where === "origin"} onClick={() => setWhere("origin")}>
            {origin.name} (이번 구간 출발지)
          </Chip>
          <Chip active={where === "other"} onClick={() => setWhere("other")}>
            <LocateFixed className="size-4" />
            다른 곳
          </Chip>
        </div>
        {where === "other" && (
          <PlaceSearch value={other} onChange={setOther} placeholder="장소 검색 또는 현재 위치" allowGps />
        )}
      </section>

      <section>
        <label className="block text-sm font-bold">
          언제부터 움직일 수 있나요?
          <input
            type="datetime-local"
            value={now}
            onChange={(e) => e.target.value && setNow(e.target.value)}
            className={`mt-2 font-normal ${INPUT}`}
          />
        </label>
      </section>

      {skippable.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-bold">건너뛸 경유지{reason === "closed" ? "" : " (선택)"}</h3>
          <div className="flex flex-wrap gap-1.5">
            {skippable.map((name) => (
              <Chip key={name} active={skip.includes(name)} onClick={() => setSkip(toggle(skip, name))}>
                {name}
              </Chip>
            ))}
          </div>
        </section>
      )}

      {presets.length > 0 && (
        <section>
          <label className="block text-sm font-bold">
            제약 완화 (선택)
            <select
              value={relaxTo}
              onChange={(e) => setRelaxTo(e.target.value)}
              className={`mt-2 font-normal ${INPUT}`}
            >
              <option value="">지금 제약 유지</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} — {p.description}
                </option>
              ))}
            </select>
          </label>
        </section>
      )}

      <div className="sticky bottom-0 -mx-5 border-t border-zinc-200 bg-white px-5 pt-3 pb-safe dark:border-zinc-800 dark:bg-zinc-900">
        {!online && (
          <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            <WifiOff className="size-4 shrink-0" />새 경로 탐색은 온라인에서만 돼요. 위 백업 경로로 전환해 보세요.
          </p>
        )}
        <Button size="lg" className="w-full" onClick={submit} disabled={!online || busy || !current}>
          남은 일정 다시 계획하기
        </Button>
      </div>
    </div>
  );
}

/**
 * Exclusion keys the API understands: a train number, a single bus run ("750번@08:26"), or a whole
 * line. Single runs are pre-selected for 결행; whole-line chips are there for 운휴.
 */
function cancellableLines(segment: Segment | undefined): { value: string; label: string; run: boolean }[] {
  const runs = new Map<string, string>();
  const lines = new Map<string, string>();
  for (const leg of segment?.primary?.legs ?? []) {
    if (leg.mode === "walk") continue;
    const time = fmtTime(leg.depart_at);
    if (leg.trip_ref) runs.set(leg.trip_ref, `${leg.trip_ref} (${time})`);
    else if (leg.line) runs.set(`${leg.line}@${time}`, `${leg.line} ${time}편`);
    if (leg.line) lines.set(leg.line, `${leg.line} 전체 운휴`);
  }
  return [
    ...[...runs].map(([value, label]) => ({ value, label, run: true })),
    ...[...lines].map(([value, label]) => ({ value, label, run: false })),
  ];
}
