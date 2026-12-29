"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { ThemeIcon } from "@/components/ThemeIcon";
import { Alert } from "@/components/ui";
import { api } from "@/lib/api";
import type { Health, Theme } from "@/lib/types";

export function ThemeGrid() {
  const [themes, setThemes] = useState<Theme[] | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.themes().then(setThemes, () => setFailed(true));
    api.health().then(setHealth, () => setFailed(true));
  }, []);

  return (
    <section className="mt-10">
      <h2 className="mb-3 text-lg font-bold">테마로 시작하기</h2>
      {failed ? (
        <Alert tone="warning">테마 목록을 불러오지 못했어요. 페이지를 새로 고쳐 보세요.</Alert>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {themes === null
            ? [0, 1, 2].map((i) => <li key={i} className="h-28 animate-pulse rounded-2xl bg-zinc-200 dark:bg-zinc-800" />)
            : themes.map((t) => (
                <li key={t.id}>
                  <Link
                    href={`/new?theme=${t.id}`}
                    className="flex h-full gap-3 rounded-2xl bg-white p-4 ring-1 ring-zinc-200 transition hover:ring-blue-400 dark:bg-zinc-900 dark:ring-zinc-800 dark:hover:ring-blue-600"
                  >
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                      <ThemeIcon id={t.id} className="size-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block font-bold">{t.title}</span>
                      <span className="mt-0.5 block text-sm text-zinc-500">{t.description}</span>
                      <span className="mt-1 block text-xs font-medium text-blue-700 dark:text-blue-400">
                        {t.places.length}곳{t.round_trip && " · 일주"}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
        </ul>
      )}
      {health && <DataSources health={health} />}
    </section>
  );
}

function DataSources({ health }: { health: Health }) {
  const sources = health.sources ?? [];
  const live = sources.filter((s) => s.live);
  const offline = sources.filter((s) => !s.live);
  // 경로선(OSRM)은 키 없이도 켜져 있으니, 시각·경로·검색이 실제 데이터인지로 판단한다
  if (!live.some((s) => s.role !== "shapes")) {
    return (
      <p className="mt-4 text-xs leading-relaxed text-zinc-500">
        지금은 API 키 없이 동작합니다. 노선(철도·고속·시외버스·여객선·제주 간선버스)은 실제 노선망 기준이지만
        <b className="font-semibold"> 시각과 요금은 모의 데이터</b>라 실제와 다릅니다.{" "}
        <Link href="/settings" className="font-semibold text-blue-700 hover:underline dark:text-blue-400">
          직접 발급한 키
        </Link>
        를 넣으면 열차·버스 시간표(TAGO), 도시 안 경로(ODsay·TMAP), 장소 검색(카카오)이 실제 데이터로 바뀝니다.
      </p>
    );
  }
  return (
    <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
      <span className="font-semibold text-zinc-600 dark:text-zinc-400">데이터</span>
      {live.map((s) => (
        <span key={s.id} className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
          {s.label}
        </span>
      ))}
      {offline.map((s) => (
        <span key={s.id} className="rounded-full bg-zinc-100 px-2 py-0.5 dark:bg-zinc-800">
          {s.label}
        </span>
      ))}
    </div>
  );
}
