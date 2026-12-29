"use client";

// The traveller's own API keys, kept in this browser's localStorage only. They are sent straight
// from the browser to each provider; nothing is stored or relayed by the site itself.

import { useSyncExternalStore } from "react";

import { type EngineKeys, NO_KEYS } from "@/engine/services";

export interface Settings extends EngineKeys {
  /** 지도를 카카오 지도로 (기본은 오프라인에서도 보이는 OpenStreetMap 지도) */
  kakaoMap: boolean;
}

export const DEFAULT_SETTINGS: Settings = { ...NO_KEYS, kakaoMap: false };

const STORAGE_KEY = "ktq:keys:v1";
const EVENT = "ktq:keys";

let cached: { raw: string | null; value: Settings } | null = null;

function parse(raw: string | null): Settings {
  if (!raw) return DEFAULT_SETTINGS;
  try {
    const data = JSON.parse(raw) as Partial<Record<keyof Settings, unknown>>;
    const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 500) : "");
    return {
      kakaoJsKey: text(data.kakaoJsKey),
      odsayKey: text(data.odsayKey),
      tmapKey: text(data.tmapKey),
      tagoKey: text(data.tagoKey),
      tagoRelayUrl: text(data.tagoRelayUrl),
      osrm: data.osrm !== false,
      kakaoMap: data.kakaoMap === true,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function loadSettings(): Settings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // storage blocked (private mode on some browsers): run keyless
  }
  if (!cached || cached.raw !== raw) cached = { raw, value: parse(raw) };
  return cached.value;
}

export function saveSettings(settings: Settings): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  window.dispatchEvent(new Event(EVENT));
}

export function clearSettings(): void {
  window.localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, loadSettings, () => DEFAULT_SETTINGS);
}

/** Only that a key is set, never its value (for labels). */
export const hasKey = (value: string): boolean => value.trim().length > 0;
