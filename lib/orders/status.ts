/**
 * Website order status rules for the POS Orders page.
 *
 * The storefront owns `orders.status` and its check constraint, so the POS uses
 * the storefront's values and only relabels them. There is no `collected`
 * status: a picked-up order is `delivered`, shown as "Collected".
 *
 * These rules are mirrored in `pos_set_web_order_status` and
 * `pos_cancel_web_order` (docs/sql/pos-web-orders.review.sql). The database is
 * the authority; this module drives the buttons and is what the tests cover.
 */

export const ORDER_STATUSES = [
  "pending_payment",
  "paid",
  "preparing",
  "ready_for_delivery",
  "out_for_delivery",
  "delivered",
  "cancelled",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type DeliveryMethod = "delivery" | "pickup";
export type StaffRole = "cashier" | "manager";

export type OrderTab = "new" | "preparing" | "ready" | "completed";

export const TAB_STATUSES: Record<OrderTab, readonly OrderStatus[]> = {
  new: ["pending_payment", "paid"],
  preparing: ["preparing"],
  ready: ["ready_for_delivery", "out_for_delivery"],
  completed: ["delivered", "cancelled"],
};

/** Orders staff still have to act on: the nav badge counts these. */
export const OPEN_STATUSES: readonly OrderStatus[] = [
  "paid",
  "preparing",
  "ready_for_delivery",
  "out_for_delivery",
];

/** Completed orders stay listed this long after their last change. */
export const COMPLETED_WINDOW_DAYS = 7;

export function isOrderStatus(value: string): value is OrderStatus {
  return (ORDER_STATUSES as readonly string[]).includes(value);
}

export function tabFor(status: OrderStatus): OrderTab {
  for (const [tab, statuses] of Object.entries(TAB_STATUSES) as [OrderTab, readonly OrderStatus[]][]) {
    if (statuses.includes(status)) return tab;
  }
  return "new";
}

/**
 * The one forward step staff can take, or null.
 *
 * `pending_payment` has none: payment is confirmed by the provider callback,
 * never by a button. Pickup skips `out_for_delivery`; an order the storefront
 * already moved there can still be finished.
 */
export function nextStatus(status: OrderStatus, method: DeliveryMethod): OrderStatus | null {
  switch (status) {
    case "paid":
      return "preparing";
    case "preparing":
      return method === "pickup" ? "ready_for_delivery" : "out_for_delivery";
    case "ready_for_delivery":
      return method === "pickup" ? "delivered" : "out_for_delivery";
    case "out_for_delivery":
      return "delivered";
    default:
      return null;
  }
}

/** Only the single forward step is allowed: no skipping ahead, no going back. */
export function isAllowedTransition(from: OrderStatus, to: OrderStatus, method: DeliveryMethod): boolean {
  return nextStatus(from, method) === to;
}

/**
 * Matches `website_cancel_order`: a cashier (the storefront's worker) may
 * cancel before preparation starts; a manager (owner) until it leaves the shop.
 */
export function canCancel(status: OrderStatus, role: StaffRole): boolean {
  if (status === "pending_payment" || status === "paid") return true;
  return role === "manager" && (status === "preparing" || status === "ready_for_delivery");
}

const LABELS: Record<OrderStatus, string> = {
  pending_payment: "Awaiting payment",
  paid: "Paid",
  preparing: "Preparing",
  ready_for_delivery: "Ready",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export function statusLabel(status: OrderStatus, method: DeliveryMethod): string {
  if (method === "pickup") {
    if (status === "ready_for_delivery") return "Ready for pickup";
    if (status === "out_for_delivery" || status === "delivered") return "Collected";
  }
  return LABELS[status];
}

/** The label on the button that moves an order to `to`. */
export function actionLabel(to: OrderStatus, method: DeliveryMethod): string {
  switch (to) {
    case "preparing":
      return "Start preparing";
    case "ready_for_delivery":
      return method === "pickup" ? "Ready for pickup" : "Ready to ship";
    case "out_for_delivery":
      return "Out for delivery";
    case "delivered":
      return method === "pickup" ? "Mark collected" : "Mark delivered";
    default:
      return statusLabel(to, method);
  }
}
