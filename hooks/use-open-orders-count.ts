"use client";

import { useSyncExternalStore } from "react";

import { onWebOrdersChanged } from "@/lib/orders/events";

/*
 * The number of website orders staff still have to act on, shared by every
 * badge on the page (the desktop Orders link, and the phone menu button and
 * panel) so they make one request per change instead of one each. It
 * reloads when the layout's Realtime connection reports a change and when
 * the tab regains focus, and stops when the last badge unmounts.
 */
let open: number | null = null;
const listeners = new Set<() => void>();
let stop: (() => void) | null = null;

function start(): () => void {
  let cancelled = false;
  let controller: AbortController | undefined;

  async function load() {
    controller?.abort();
    controller = new AbortController();
    try {
      const response = await fetch("/api/pos/orders/count", {
        cache: "no-store", credentials: "same-origin", signal: controller.signal,
      });
      if (!response.ok) return;
      const body: unknown = await response.json();
      const count = typeof body === "object" && body !== null && "open" in body ? body.open : null;
      if (!cancelled && typeof count === "number" && Number.isInteger(count) && count >= 0 && count !== open) {
        open = count;
        for (const listener of listeners) listener();
      }
    } catch { /* The links work without a count; the next change retries. */ }
  }

  const onFocus = () => { void load(); };
  void load();
  const unsubscribe = onWebOrdersChanged(() => { void load(); });
  window.addEventListener("focus", onFocus);
  return () => {
    cancelled = true;
    controller?.abort();
    unsubscribe();
    window.removeEventListener("focus", onFocus);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  stop ??= start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stop?.();
      stop = null;
    }
  };
}

export function useOpenOrdersCount(): number | null {
  return useSyncExternalStore(subscribe, () => open, () => null);
}
