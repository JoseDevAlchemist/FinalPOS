"use client";

import { useSyncExternalStore } from "react";

import { BrandMark } from "@/components/brand-mark";

/* A minute-resolution clock for the counter. Staff glance at it to confirm the
   till's time before opening a shift; it is read through an external store so
   the server render shows nothing rather than a time that is wrong by the time
   it hydrates. */
function subscribeToMinute(onChange: () => void) {
  const id = window.setInterval(onChange, 15_000);
  return () => window.clearInterval(id);
}

function currentMinute() {
  return Math.floor(Date.now() / 60_000);
}

const timeFormat = new Intl.DateTimeFormat("en-KE", { hour: "2-digit", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat("en-KE", { weekday: "long", day: "numeric", month: "long" });

function CounterClock() {
  const minute = useSyncExternalStore(subscribeToMinute, currentMinute, () => null);
  if (minute === null) return <div className="h-[4.5rem]" aria-hidden="true" />;

  const now = new Date(minute * 60_000);
  return (
    <div>
      <p className="font-serif text-5xl leading-none font-semibold tabular-nums text-cream">
        <time dateTime={now.toISOString()}>{timeFormat.format(now)}</time>
      </p>
      <p className="mt-2 text-sm text-cream/70">{dateFormat.format(now)}</p>
    </div>
  );
}

export function BrandPanel() {
  return (
    <section className="relative hidden overflow-hidden bg-primary-dark text-cream lg:flex lg:flex-col">
      {/* Saddle stitching inset from the edge, the way it runs along a belt. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-5 rounded-[1.75rem] border-2 border-dashed border-accent/25"
      />

      <div className="relative flex flex-1 flex-col justify-between p-14 xl:p-16">
        <p className="text-xs font-semibold tracking-[0.24em] text-accent-ink uppercase">
          Staff only
        </p>

        <div className="flex flex-col items-start gap-8">
          <BrandMark size={112} className="rounded-full ring-4 ring-accent/30" />
          <div>
            <h2 className="font-serif text-5xl leading-[1.05] font-semibold text-cream xl:text-6xl">
              Pedigree Leather
            </h2>
            <p className="mt-4 max-w-sm text-base leading-relaxed text-cream/75">
              Point of sale and stock room for the shop floor. Sales,
              returns and inventory, kept in step with the website.
            </p>
          </div>
        </div>

        <CounterClock />
      </div>
    </section>
  );
}
