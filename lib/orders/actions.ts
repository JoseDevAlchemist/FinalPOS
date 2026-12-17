"use server";

import { revalidatePath } from "next/cache";

import { requireStaff } from "@/lib/auth/session";
import { canCancel, isAllowedTransition } from "@/lib/orders/status";
import { createClient } from "@/lib/supabase/server";
import { advanceWebOrderSchema, cancelWebOrderSchema } from "@/lib/validation/web-orders";

type ActionResult = { ok: true } | { ok: false; error: string };

type RpcError = { code?: string; message: string };

function messageFor(error: RpcError): string {
  if (error.code === "PGRST202" || error.code === "42883") {
    return "Order updates are not installed yet. A manager must apply docs/sql/pos-web-orders.review.sql.";
  }
  if (/web_order_status_changed/.test(error.message)) {
    return "Someone else changed this order. The list has been refreshed; check it and try again.";
  }
  if (/web_order_transition_not_allowed|web_order_cancel_ineligible|website_cancel_ineligible/.test(error.message)) {
    return "This order cannot be moved to that status from where it is now.";
  }
  if (/web_order_not_found|website_cancel_order_not_found/.test(error.message)) return "This order no longer exists.";
  if (error.code === "42501") return "Only active staff can update website orders. Sign in again.";
  if (/website_cancel_stock_unavailable/.test(error.message)) {
    return "The order's reserved stock could not be released. Check its inventory, then try again.";
  }
  return "The order was not updated. Check your connection and try again.";
}

/**
 * Moves a website order one step forward. The database re-checks the staff
 * row, the current status and the allowed step under a row lock; the check
 * here only saves a round trip for a request the UI should never send.
 */
export async function advanceWebOrder(input: unknown): Promise<ActionResult> {
  await requireStaff();
  const parsed = advanceWebOrderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That status change is not valid." };
  const { orderId, from, to } = parsed.data;
  if (!isAllowedTransition(from, to, "pickup") && !isAllowedTransition(from, to, "delivery")) {
    return { ok: false, error: "Orders only move forward one step at a time." };
  }

  try {
    const client = await createClient();
    const { error } = await client.rpc("pos_set_web_order_status", {
      p_order_id: orderId, p_from_status: from, p_to_status: to,
    });
    if (error) return { ok: false, error: messageFor(error) };
  } catch {
    return { ok: false, error: "Could not confirm the change. Refresh the list before trying again." };
  }

  revalidatePath("/pos/orders");
  return { ok: true };
}

export async function cancelWebOrder(input: unknown): Promise<ActionResult> {
  const staff = await requireStaff();
  const parsed = cancelWebOrderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the cancellation." };
  const { orderId, from, reason } = parsed.data;
  if (!canCancel(from, staff.role)) {
    return {
      ok: false,
      error: staff.role === "cashier"
        ? "Cashiers can cancel only before preparation starts. Ask a manager."
        : "This order can no longer be cancelled.",
    };
  }

  try {
    const client = await createClient();
    const { error } = await client.rpc("pos_cancel_web_order", {
      p_order_id: orderId, p_from_status: from, p_reason: reason,
    });
    if (error) return { ok: false, error: messageFor(error) };
  } catch {
    return { ok: false, error: "Could not confirm the cancellation. Refresh the list before trying again." };
  }

  revalidatePath("/pos/orders");
  return { ok: true };
}
