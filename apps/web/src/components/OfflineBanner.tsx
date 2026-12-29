"use client";

import { WifiOff } from "lucide-react";

import { useOnline } from "@/hooks/useOnline";

export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div
      role="status"
      className="fixed top-[max(env(safe-area-inset-top),0.5rem)] left-1/2 z-[1100] flex -translate-x-1/2 items-center gap-2 rounded-full bg-amber-400 px-4 py-1.5 text-sm font-semibold whitespace-nowrap text-amber-950 shadow-lg"
    >
      <WifiOff className="size-4" />
      오프라인 · 계획과 재계획은 내장 노선망으로 계속돼요
    </div>
  );
}
