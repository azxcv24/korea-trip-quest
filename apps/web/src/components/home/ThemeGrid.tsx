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
        <Alert tone="warning">API 서버에 연결할 수 없어요. apps/api가 실행 중인지 확인하세요.</Alert>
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
      {health?.providers.includes("mock") && (
        <p className="mt-4 text-xs text-zinc-500">
          지금은 모의 교통 데이터로 동작합니다. API 키를 설정하면 실제 시간표로 경로를 찾습니다.
        </p>
      )}
    </section>
  );
}
