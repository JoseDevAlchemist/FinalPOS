"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { onWebOrdersChanged } from "@/lib/orders/events";

/**
 * "Orders" in the POS and manager navigation, with the number of website
 * orders staff still have to act on. The count reloads when the layout's
 * Realtime connection reports a change and when the tab regains focus.
 */
export function OpenOrdersLink({ className }: { className: string }) {
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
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
        if (!cancelled && typeof count === "number" && Number.isInteger(count) && count >= 0) setOpen(count);
      } catch { /* The link works without a count; the next change retries. */ }
    }

    const onFocus = () => { void load(); };
    void load();
    const stop = onWebOrdersChanged(() => { void load(); });
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      controller?.abort();
      stop();
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const label = open === null ? "Orders" : `Orders, ${open} open`;

  return (
    <Link href="/pos/orders" aria-label={label} className={`inline-flex items-center gap-2 ${className}`}>
      Orders
      {open ? (
        <span
          aria-hidden="true"
          className="inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs leading-5 font-semibold text-cream tabular-nums"
        >
          {open > 99 ? "99+" : open}
        </span>
      ) : null}
    </Link>
  );
}
