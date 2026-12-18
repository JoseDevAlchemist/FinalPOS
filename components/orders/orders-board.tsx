"use client";

import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";

import { OrderCard } from "@/components/orders/order-card";
import { PackingSlip } from "@/components/orders/packing-slip";
import { useToast } from "@/components/ui/toast";
import { advanceWebOrder, cancelWebOrder } from "@/lib/orders/actions";
import { onWebOrdersChanged } from "@/lib/orders/events";
import { TAB_STATUSES, statusLabel, type OrderStatus, type OrderTab, type StaffRole } from "@/lib/orders/status";
import { webOrderRowSchema, type WebOrder } from "@/lib/validation/web-orders";

const TABS: { id: OrderTab; label: string }[] = [
  { id: "new", label: "New" },
  { id: "preparing", label: "Preparing" },
  { id: "ready", label: "Ready" },
  { id: "completed", label: "Completed" },
];

/* A minute clock for "12 min ago". The server snapshot is null, so the first
   render shows the absolute time and hydration never compares two clocks. */
function subscribeMinute(callback: () => void) {
  const timer = window.setInterval(callback, 30_000);
  return () => window.clearInterval(timer);
}
const minuteNow = () => Math.floor(Date.now() / 60_000) * 60_000;
const noClock = () => null;

function parseList(body: unknown): { orders: WebOrder[]; skipped: number } | null {
  if (typeof body !== "object" || body === null || !("orders" in body) || !Array.isArray(body.orders)) return null;
  const orders: WebOrder[] = [];
  let skipped = "skipped" in body && typeof body.skipped === "number" ? body.skipped : 0;
  for (const row of body.orders) {
    const parsed = webOrderRowSchema.safeParse(row);
    if (parsed.success) orders.push(parsed.data);
    else skipped += 1;
  }
  return { orders, skipped };
}

export function OrdersBoard({
  initialOrders,
  initialSkipped,
  role,
}: {
  initialOrders: WebOrder[];
  initialSkipped: number;
  role: StaffRole;
}) {
  const toast = useToast();
  const [orders, setOrders] = useState(initialOrders);
  const [skipped, setSkipped] = useState(initialSkipped);
  const [tab, setTab] = useState<OrderTab>("new");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [slip, setSlip] = useState<WebOrder | null>(null);
  const [loadState, setLoadState] = useState<"idle" | "loading" | "failed">("idle");
  const [, startTransition] = useTransition();
  const now = useSyncExternalStore(subscribeMinute, minuteNow, noClock);
  const controller = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setLoadState("loading");
    try {
      const response = await fetch("/api/pos/orders", {
        cache: "no-store", credentials: "same-origin", signal: current.signal,
      });
      const list = response.ok ? parseList(await response.json()) : null;
      if (current.signal.aborted) return;
      if (!list) {
        setLoadState("failed");
        return;
      }
      setOrders(list.orders);
      setSkipped(list.skipped);
      setLoadState("idle");
    } catch {
      if (!current.signal.aborted) setLoadState("failed");
    }
  }, []);

  // Realtime announces every insert and update; bursts collapse into one reload.
  useEffect(() => {
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void reload(); }, 300);
    };
    const stop = onWebOrdersChanged(schedule);
    window.addEventListener("focus", schedule);
    return () => {
      stop();
      window.removeEventListener("focus", schedule);
      window.clearTimeout(timer);
      controller.current?.abort();
    };
  }, [reload]);

  const advance = (order: WebOrder, to: OrderStatus) => {
    setBusyId(order.id);
    startTransition(async () => {
      const result = await advanceWebOrder({ orderId: order.id, from: order.status, to });
      setBusyId(null);
      if (result.ok) {
        toast.success(`${order.order_number}: ${statusLabel(to, order.delivery_method)}`);
      } else {
        toast.error("Order not updated", result.error);
      }
      await reload();
    });
  };

  const cancel = async (order: WebOrder, reason: string): Promise<boolean> => {
    setBusyId(order.id);
    try {
      const result = await cancelWebOrder({ orderId: order.id, from: order.status, reason });
      if (result.ok) toast.success(`${order.order_number} cancelled`);
      else toast.error("Order not cancelled", result.error);
      return result.ok;
    } finally {
      setBusyId(null);
      await reload();
    }
  };

  const finishPrint = useCallback(() => setSlip(null), []);

  const counts = Object.fromEntries(
    TABS.map(({ id }) => [id, orders.filter((order) => TAB_STATUSES[id].includes(order.status)).length]),
  ) as Record<OrderTab, number>;
  const visible = orders.filter((order) => TAB_STATUSES[tab].includes(order.status));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Order status" className="flex max-w-full flex-wrap gap-1 rounded-xl border border-border bg-card p-1 max-md:flex-nowrap max-md:overflow-x-auto max-md:scrollbar-none">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`orders-tab-${id}`}
              aria-selected={tab === id}
              aria-controls="orders-panel"
              onClick={() => setTab(id)}
              className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-semibold whitespace-nowrap pointer-coarse:h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                tab === id ? "bg-primary text-cream" : "text-muted hover:bg-primary/10 hover:text-foreground"
              }`}
            >
              {label}
              <span className="tabular-nums opacity-80">{counts[id]}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => { void reload(); }}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-semibold text-foreground pointer-coarse:h-11 hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <RefreshCw aria-hidden="true" className={`size-4 ${loadState === "loading" ? "motion-safe:animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      <p role="status" className="min-h-5 text-xs text-muted">
        {loadState === "failed"
          ? "Could not refresh the orders. The list may be out of date; try Refresh."
          : skipped > 0
            ? `${skipped} order${skipped === 1 ? "" : "s"} could not be shown because of unexpected data. Check them on the website admin.`
            : tab === "completed"
              ? "Delivered, collected and cancelled orders from the last 7 days."
              : ""}
      </p>

      <section id="orders-panel" role="tabpanel" aria-labelledby={`orders-tab-${tab}`}>
        {visible.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted">
            {tab === "new" ? "No new website orders." : `No orders in ${TABS.find((entry) => entry.id === tab)?.label}.`}
          </p>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visible.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                role={role}
                now={now}
                busy={busyId === order.id}
                onAdvance={advance}
                onCancel={cancel}
                onPrint={setSlip}
              />
            ))}
          </ul>
        )}
      </section>

      {slip ? <PackingSlip order={slip} onDone={finishPrint} /> : null}
    </div>
  );
}
