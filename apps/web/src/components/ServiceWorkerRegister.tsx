"use client";

import { useEffect } from "react";

import { BASE_PATH } from "@/lib/paths";

export function ServiceWorkerRegister() {
  useEffect(() => {
    // Dev builds change chunk names constantly; caching them only causes stale-page confusion.
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register(`${BASE_PATH}/sw.js`, { scope: `${BASE_PATH}/`, updateViaCache: "none" })
      .catch((err) => console.warn("service worker registration failed", err));
  }, []);
  return null;
}
