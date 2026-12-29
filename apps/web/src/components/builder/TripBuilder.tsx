"use client";

import { ArrowDown, ArrowLeft, ArrowUp, LoaderCircle, PenLine, Route, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { ConstraintEditor } from "@/components/builder/ConstraintEditor";
import { MapView } from "@/components/map/MapView";
import type { MapLine, MapMarker } from "@/components/map/types";
import { PlaceSearch } from "@/components/PlaceSearch";
import { ThemeIcon } from "@/components/ThemeIcon";
import { Alert, Button, Chip, Switch, cx } from "@/components/ui";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { api } from "@/lib/api";
import { defaultDeparture, fmtDuration, fromKstInput } from "@/lib/format";
import { savePlan } from "@/lib/storage";
import type { ConstraintPreset, Constraints, Place, Theme } from "@/lib/types";

const STAY_OPTIONS = [0, 30, 60, 120, 180, 240];
const INPUT =
  "h-12 w-full rounded-xl bg-white px-3 text-base ring-1 ring-zinc-300 dark:bg-zinc-900 dark:ring-zinc-700";

export default function TripBuilder() {
  const router = useRouter();
  const themeParam = useSearchParams().get("theme");
  const wide = useMediaQuery("(min-width: 1024px)");

  const [themes, setThemes] = useState<Theme[]>([]);
  const [presets, setPresets] = useState<ConstraintPreset[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [themeId, setThemeId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [start, setStart] = useState<Place | null>(null);
  const [waypoints, setWaypoints] = useState<Place[]>([]);
  const [end, setEnd] = useState<Place | null>(null);
  const [roundTrip, setRoundTrip] = useState(false);
  const [optimize, setOptimize] = useState(true);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [constraints, setConstraints] = useState<Constraints | null>(null);
  const [departAt, setDepartAt] = useState(defaultDeparture);
  const [stay, setStay] = useState(60);
  const [backups, setBackups] = useState(2);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyTheme = useCallback((theme: Theme, presetList: ConstraintPreset[]) => {
    const [first, ...rest] = theme.places;
    setThemeId(theme.id);
    setTitle(theme.title);
    setStart(first);
    setRoundTrip(theme.round_trip);
    setWaypoints(theme.round_trip ? rest : rest.slice(0, -1));
    setEnd(theme.round_trip ? null : (rest.at(-1) ?? null));
    setOptimize(false); // themes are already in a sensible geographic order
    const preset = presetList.find((p) => p.id === theme.preset_id);
    if (preset) {
      setPresetId(preset.id);
      setConstraints(preset.constraints);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.themes(), api.presets()]).then(
      ([themeList, presetList]) => {
        if (cancelled) return;
        setThemes(themeList);
        setPresets(presetList);
        const fallback = presetList.find((p) => p.id === "all_transit") ?? presetList[0];
        if (fallback) {
          setPresetId(fallback.id);
          setConstraints(fallback.constraints);
        }
        const initial = themeList.find((t) => t.id === themeParam);
        if (initial) applyTheme(initial, presetList);
      },
      (e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [themeParam, applyTheme]);

  function startCustom() {
    setThemeId(null);
    setTitle("");
    setStart(null);
    setWaypoints([]);
    setEnd(null);
    setRoundTrip(false);
    setOptimize(true);
  }

  function move(index: number, delta: -1 | 1) {
    setWaypoints((list) => {
      const target = index + delta;
      if (target < 0 || target >= list.length) return list;
      const next = [...list];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  const stops = useMemo(
    () => [start, ...waypoints, roundTrip ? start : end].filter((p): p is Place => p !== null),
    [start, waypoints, end, roundTrip],
  );
  const segmentCount = Math.max(0, stops.length - 1);

  const previewLines = useMemo<MapLine[]>(
    () =>
      stops.length < 2
        ? []
        : [{ id: "preview", path: stops.map((p) => [p.lat, p.lng]), color: "#2563eb", dashed: true, weight: 3 }],
    [stops],
  );
  const previewMarkers = useMemo<MapMarker[]>(() => {
    const visible = roundTrip ? stops.slice(0, -1) : stops;
    return visible.map((p, i) => ({
      id: `${i}`,
      lat: p.lat,
      lng: p.lng,
      label: p.name,
      kind: i === 0 ? "start" : !roundTrip && i === visible.length - 1 ? "end" : "stop",
    }));
  }, [stops, roundTrip]);

  const canSubmit = !!start && !!constraints && segmentCount > 0 && !submitting;

  async function submit() {
    if (!start || !constraints) return;
    setSubmitting(true);
    setError(null);
    try {
      const plan = await api.createPlan({
        title: title.trim() || null,
        theme_id: themeId,
        preset_id: presetId,
        start,
        end: roundTrip ? null : end,
        round_trip: roundTrip,
        waypoints,
        optimize_order: optimize,
        depart_at: fromKstInput(departAt),
        constraints,
        stay_minutes: stay,
        backups_per_segment: backups,
      });
      await savePlan(plan);
      router.push(`/trip?id=${plan.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSubmitting(false);
    }
  }

  const map = <MapView lines={previewLines} markers={previewMarkers} interactive={wide} />;

  return (
    <div className="mx-auto flex min-h-dvh max-w-7xl lg:gap-6 lg:px-6">
      <main className="flex min-w-0 flex-1 flex-col px-4 md:px-8 lg:max-w-2xl lg:px-0">
        <header className="flex items-center gap-1 pt-[max(env(safe-area-inset-top),1rem)] pb-1">
          <Link
            href="/"
            aria-label="홈으로"
            className="-ml-2 rounded-full p-2 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
          >
            <ArrowLeft className="size-5" />
          </Link>
          <h1 className="text-xl font-bold">새 여행 만들기</h1>
        </header>

        {loadError && (
          <div className="mt-3">
            <Alert tone="error">테마와 제약 목록을 불러오지 못했어요 — {loadError}</Alert>
          </div>
        )}

        <Section step={1} title="어떤 여행을 할까요?">
          <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0">
            <ThemeButton
              active={themeId === null}
              onClick={startCustom}
              icon={<PenLine className="size-5" />}
              title="직접 만들기"
              description="출발지와 경유지를 직접 골라요"
            />
            {themes.map((t) => (
              <ThemeButton
                key={t.id}
                active={themeId === t.id}
                onClick={() => applyTheme(t, presets)}
                icon={<ThemeIcon id={t.id} className="size-5" />}
                title={t.title}
                description={t.description}
                meta={`${t.places.length}곳${t.round_trip ? " · 일주" : ""}`}
              />
            ))}
          </div>
        </Section>

        <Section step={2} title="경로">
          <div className="space-y-4">
            <Field label="출발">
              <PlaceSearch value={start} onChange={setStart} placeholder="출발지 검색" allowGps />
            </Field>

            <Field label={`경유지 ${waypoints.length}곳`}>
              {waypoints.length > 0 && (
                <ol className="mb-2 space-y-1.5">
                  {waypoints.map((p, i) => (
                    <li
                      key={`${p.name}-${i}`}
                      className="flex h-11 items-center gap-1 rounded-xl bg-white pr-1 pl-3 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800"
                    >
                      <span className="w-6 text-xs font-semibold text-zinc-400 tabular-nums">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
                      {!optimize && (
                        <>
                          <IconButton label="위로" onClick={() => move(i, -1)} disabled={i === 0}>
                            <ArrowUp className="size-4" />
                          </IconButton>
                          <IconButton
                            label="아래로"
                            onClick={() => move(i, 1)}
                            disabled={i === waypoints.length - 1}
                          >
                            <ArrowDown className="size-4" />
                          </IconButton>
                        </>
                      )}
                      <IconButton
                        label={`${p.name} 빼기`}
                        onClick={() => setWaypoints((list) => list.filter((_, j) => j !== i))}
                      >
                        <X className="size-4" />
                      </IconButton>
                    </li>
                  ))}
                </ol>
              )}
              <PlaceSearch
                value={null}
                onChange={(p) => p && setWaypoints((list) => [...list, p])}
                placeholder="경유지 추가"
                clearOnSelect
              />
            </Field>

            <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
              <Switch
                checked={optimize}
                onChange={setOptimize}
                label="방문 순서 자동 최적화"
                description="끄면 입력한 순서대로 이동해요"
              />
              <Switch checked={roundTrip} onChange={setRoundTrip} label="출발지로 돌아오기" description="일주 여행" />
            </div>

            {!roundTrip && (
              <Field label="도착">
                <PlaceSearch value={end} onChange={setEnd} placeholder="도착지 (비우면 마지막 경유지에서 끝)" />
              </Field>
            )}

            {!wide && (
              <div className="h-56 overflow-hidden rounded-2xl ring-1 ring-zinc-200 dark:ring-zinc-800">{map}</div>
            )}
          </div>
        </Section>

        <Section step={3} title="이동 제약">
          {constraints ? (
            <ConstraintEditor
              presets={presets}
              presetId={presetId}
              constraints={constraints}
              onChange={(next, id) => {
                setConstraints(next);
                setPresetId(id);
              }}
            />
          ) : (
            <div className="h-40 animate-pulse rounded-2xl bg-zinc-200 dark:bg-zinc-800" />
          )}
        </Section>

        <Section step={4} title="일정">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="출발 일시 (한국 시간)">
              <input
                type="datetime-local"
                value={departAt}
                onChange={(e) => e.target.value && setDepartAt(e.target.value)}
                className={INPUT}
              />
            </Field>
            <Field label="제목 (선택)">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="예: 시내버스 전국일주"
                className={INPUT}
              />
            </Field>
          </div>
          <Field label="경유지마다 머무는 시간" className="mt-4">
            <div className="flex flex-wrap gap-1.5">
              {STAY_OPTIONS.map((m) => (
                <Chip key={m} active={stay === m} onClick={() => setStay(m)}>
                  {m === 0 ? "바로 이동" : fmtDuration(m)}
                </Chip>
              ))}
            </div>
          </Field>
          <Field label="구간마다 준비할 백업 경로" className="mt-4">
            <div className="flex gap-1.5">
              {[1, 2, 3].map((n) => (
                <Chip key={n} active={backups === n} onClick={() => setBackups(n)}>
                  {n}개
                </Chip>
              ))}
            </div>
          </Field>
        </Section>

        <div className="sticky bottom-0 z-10 -mx-4 mt-auto border-t border-zinc-200 bg-zinc-50/95 px-4 pt-3 pb-safe backdrop-blur md:-mx-8 md:px-8 lg:mx-0 lg:px-0 dark:border-zinc-800 dark:bg-zinc-950/95">
          {error && (
            <div className="mb-2">
              <Alert tone="error">{error}</Alert>
            </div>
          )}
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 text-sm text-zinc-600 dark:text-zinc-400">
              {segmentCount > 0 ? (
                <>
                  <b className="text-zinc-900 dark:text-zinc-100">{segmentCount}개 구간</b> · 구간마다 백업 {backups}개
                </>
              ) : (
                "출발지와 목적지를 채워 주세요"
              )}
            </p>
            <Button size="lg" onClick={submit} disabled={!canSubmit}>
              {submitting ? <LoaderCircle className="size-5 animate-spin" /> : <Route className="size-5" />}
              {submitting ? "경로 찾는 중" : "계획 세우기"}
            </Button>
          </div>
        </div>
      </main>

      {wide && (
        <aside className="sticky top-0 h-dvh flex-1 py-6">
          <div className="size-full overflow-hidden rounded-2xl ring-1 ring-zinc-200 dark:ring-zinc-800">{map}</div>
        </aside>
      )}
    </div>
  );
}

function Section({ step, title, children }: { step: number; title: string; children: ReactNode }) {
  return (
    <section className="border-b border-zinc-200 py-6 last-of-type:border-0 dark:border-zinc-800">
      <h2 className="mb-4 flex items-center gap-2 text-base font-bold">
        <span className="flex size-6 items-center justify-center rounded-full bg-blue-600 text-xs text-white">
          {step}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Field({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={className}>
      <p className="mb-1.5 text-xs font-semibold text-zinc-500">{label}</p>
      {children}
    </div>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 dark:hover:bg-zinc-800"
    >
      {children}
    </button>
  );
}

function ThemeButton({
  active,
  onClick,
  icon,
  title,
  description,
  meta,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  title: string;
  description: string;
  meta?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        "flex w-44 shrink-0 snap-start flex-col items-start gap-1 rounded-2xl p-3 text-left ring-1 transition md:w-auto",
        active
          ? "bg-blue-50 ring-2 ring-blue-600 dark:bg-blue-950/60"
          : "bg-white ring-zinc-200 hover:ring-zinc-300 dark:bg-zinc-900 dark:ring-zinc-800",
      )}
    >
      <span
        className={cx(
          "flex size-9 items-center justify-center rounded-xl",
          active ? "bg-blue-600 text-white" : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
        )}
      >
        {icon}
      </span>
      <span className="mt-1 text-sm font-bold">{title}</span>
      <span className="line-clamp-2 text-xs text-zinc-500">{description}</span>
      {meta && <span className="text-xs font-medium text-blue-700 dark:text-blue-400">{meta}</span>}
    </button>
  );
}
