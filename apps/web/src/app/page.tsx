import { ArrowRight, KeyRound, Route } from "lucide-react";
import Link from "next/link";

import { MyTrips } from "@/components/home/MyTrips";
import { ThemeGrid } from "@/components/home/ThemeGrid";

export default function Home() {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-[max(env(safe-area-inset-top),0.5rem)] pb-16 md:px-8">
      <header className="flex items-center justify-between py-3">
        <Link href="/" className="flex items-center gap-2 font-extrabold">
          <span className="flex size-8 items-center justify-center rounded-lg bg-blue-600 text-white">
            <Route className="size-5" />
          </span>
          Trip Quest
        </Link>
        <nav className="flex items-center gap-1">
          <Link
            href="/settings"
            className="flex items-center gap-1 rounded-xl px-3 py-2 text-sm font-semibold text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <KeyRound className="size-4" />
            API 키
          </Link>
          <Link href="/new" className="rounded-xl px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950">
            새 여행
          </Link>
        </nav>
      </header>

      <section className="mt-2 rounded-3xl bg-linear-to-br from-blue-600 to-sky-500 p-6 text-white md:p-10">
        <h1 className="text-2xl leading-tight font-extrabold md:text-4xl">
          시내버스만으로 전국일주,
          <br />
          기차만으로 해안선 일주
        </h1>
        <p className="mt-3 max-w-xl text-sm text-blue-50 md:text-base">
          허용할 이동수단과 하루 이동 시간을 정하면 구간마다 주 경로와 백업 경로를 준비해 둡니다. 버스를
          놓치거나 열차가 결행되면 그 자리에서 남은 일정을 다시 계획하세요.
        </p>
        <Link
          href="/new"
          className="mt-6 inline-flex h-12 items-center gap-2 rounded-xl bg-white px-5 font-bold text-blue-700 shadow-sm hover:bg-blue-50"
        >
          새 여행 만들기
          <ArrowRight className="size-5" />
        </Link>
      </section>

      <MyTrips />
      <ThemeGrid />
    </main>
  );
}
