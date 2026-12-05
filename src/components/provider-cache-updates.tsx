"use client";

import { useEffect, useSyncExternalStore } from "react";

export function useProviderCacheUpdates(onUpdate: (revision: number | null) => void) {
  useEffect(() => {
    const stream = new EventSource("/api/provider-cache?stream=1");
    stream.onmessage = (event: MessageEvent<string>) => {
      onUpdate(event.data === "null" ? null : Number(event.data));
    };
    return () => stream.close();
  }, [onUpdate]);
}

let timestamp = 0;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    timestamp = Date.now();
    timer = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      timestamp = Date.now();
      for (const update of listeners) update();
    }, 30_000);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

export function useQuotaClock() {
  return useSyncExternalStore(subscribe, () => timestamp, () => 0);
}

export function SnapshotAge({ updatedAt }: { updatedAt: number | null }) {
  const now = useQuotaClock();
  if (updatedAt === null) return <span>Waiting for the first quota snapshot</span>;
  const minutes = Math.max(0, Math.floor(((now || updatedAt) - updatedAt) / 60_000));
  return <span>{minutes ? `Updated ${minutes} min ago` : "Updated just now"}</span>;
}
