"use client";

import { MapPin, Phone, Printer, Store, Truck } from "lucide-react";
import { useId, useState } from "react";

import { formatKes } from "@/lib/currency";
import { actionLabel, canCancel, nextStatus, statusLabel, type OrderStatus, type StaffRole } from "@/lib/orders/status";
import { formatEatDateTime, formatSince } from "@/lib/time";
import type { WebOrder } from "@/lib/validation/web-orders";

const STATUS_TONE: Record<OrderStatus, string> = {
  pending_payment: "border-dashed border-border text-muted",
  paid: "border-success/40 bg-success-soft text-foreground",
  preparing: "border-primary/40 bg-primary/10 text-foreground",
  ready_for_delivery: "border-accent/50 bg-accent/10 text-foreground",
  out_for_delivery: "border-accent/50 bg-accent/10 text-foreground",
  delivered: "border-border text-muted",
  cancelled: "border-danger/30 bg-danger-soft text-foreground",
};

type OrderCardProps = {
  order: WebOrder;
  role: StaffRole;
  now: number | null;
  busy: boolean;
  onAdvance: (order: WebOrder, to: OrderStatus) => void;
  onCancel: (order: WebOrder, reason: string) => Promise<boolean>;
  onPrint: (order: WebOrder) => void;
};

export function OrderCard({ order, role, now, busy, onAdvance, onCancel, onPrint }: OrderCardProps) {
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const reasonId = useId();

  const method = order.delivery_method;
  const next = nextStatus(order.status, method);
  const cancellable = canCancel(order.status, role);
  const phoneHref = order.customer_phone ? `tel:${order.customer_phone.replace(/[^+\d]/g, "")}` : null;

  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-mono text-base font-semibold text-foreground">{order.order_number}</h3>
          <p className="text-xs text-muted">
            <time dateTime={order.created_at} title={formatEatDateTime(order.created_at)}>
              {now === null ? formatEatDateTime(order.created_at) : formatSince(order.created_at, now)}
            </time>
          </p>
        </div>
        <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${STATUS_TONE[order.status]}`}>
          {statusLabel(order.status, method)}
        </span>
      </header>

      <div className="flex flex-col gap-1 text-sm">
        <p className="font-semibold text-foreground">{order.customer_name}</p>
        {phoneHref && order.customer_phone ? (
          <a
            href={phoneHref}
            className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded text-primary md:min-h-0 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <Phone aria-hidden="true" className="size-3.5" />
            {order.customer_phone}
          </a>
        ) : null}
        <p className="inline-flex items-center gap-1.5 text-foreground">
          {method === "pickup" ? <Store aria-hidden="true" className="size-3.5" /> : <Truck aria-hidden="true" className="size-3.5" />}
          {method === "pickup" ? "Pickup" : `Delivery${order.zone_name ? ` · ${order.zone_name}` : ""}`}
        </p>
        {method === "delivery" && order.delivery_address ? (
          <p className="flex items-start gap-1.5 text-muted">
            <MapPin aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span className="whitespace-pre-line">{order.delivery_address}</span>
          </p>
        ) : null}
        {order.notes ? <p className="text-muted">Note: {order.notes}</p> : null}
      </div>

      <ul className="flex flex-col divide-y divide-border border-y border-border text-sm">
        {order.order_items.map((item) => (
          <li key={item.id} className="flex items-baseline justify-between gap-3 py-1.5">
            <span className="min-w-0">
              <span className="font-medium text-foreground">{item.product_name}</span>
              <span className="block text-xs text-muted">
                {item.color_name}
                {item.size_label ? ` · Size ${item.size_system ? `${item.size_system} ` : ""}${item.size_label}` : ""}
              </span>
            </span>
            <span className="shrink-0 tabular-nums text-foreground">× {item.quantity}</span>
          </li>
        ))}
      </ul>

      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted">
          Payment: <span className="font-semibold text-foreground capitalize">{order.payment_status}</span>
          {order.payment_method ? ` · ${order.payment_method.replace(/_/g, " ")}` : ""}
        </span>
        <span className="font-semibold tabular-nums text-foreground">{formatKes(order.total)}</span>
      </div>

      {order.status === "pending_payment" ? (
        <p className="text-xs text-muted">Waiting for the payment to be confirmed. Do not prepare it yet.</p>
      ) : null}

      {confirming ? (
        <form
          className="flex flex-col gap-2 rounded-lg border border-danger/30 bg-danger-soft p-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (await onCancel(order, reason)) setConfirming(false);
          }}
        >
          <p className="text-sm font-semibold text-foreground">Cancel order {order.order_number}?</p>
          <p className="text-xs text-muted">
            The customer is not refunded automatically. Settle any payment separately.
          </p>
          <label htmlFor={reasonId} className="text-xs font-semibold text-foreground">Reason</label>
          <input
            id={reasonId}
            autoFocus
            required
            minLength={3}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="h-10 rounded-lg border border-border bg-card px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy || reason.trim().length < 3}
              className="h-10 rounded-lg bg-danger px-4 text-sm font-semibold text-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            >
              Cancel order
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="h-10 rounded-lg border border-border bg-card px-4 text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Keep order
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {next ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onAdvance(order, next)}
              // Below md the status step is the card's last, full-width row.
              className="h-10 rounded-lg bg-primary px-4 max-md:order-last max-md:h-11 max-md:w-full text-sm font-semibold text-cream transition-colors hover:bg-primary-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-wait disabled:opacity-60"
            >
              {actionLabel(next, method)}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onPrint(order)}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-semibold text-foreground pointer-coarse:h-11 hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <Printer aria-hidden="true" className="size-4" />
            Packing slip
          </button>
          {cancellable ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => { setReason(""); setConfirming(true); }}
              className="ml-auto h-10 rounded-lg px-3 pointer-coarse:h-11 text-sm font-semibold text-danger hover:bg-danger-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            >
              Cancel…
            </button>
          ) : null}
        </div>
      )}
    </li>
  );
}
