"use client";

import Link from "next/link";

import { useOpenOrdersCount } from "@/hooks/use-open-orders-count";

/**
 * "Orders" in the POS and manager navigation, with the number of website
 * orders staff still have to act on (see useOpenOrdersCount).
 */
export function OpenOrdersLink({ className, onNavigate }: { className: string; onNavigate?: () => void }) {
  const open = useOpenOrdersCount();
  const label = open === null ? "Orders" : `Orders, ${open} open`;

  return (
    <Link href="/pos/orders" aria-label={label} onClick={onNavigate} className={`inline-flex items-center gap-2 ${className}`}>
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
