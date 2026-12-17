import "server-only";

import { io } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { COMPLETED_WINDOW_DAYS, OPEN_STATUSES } from "@/lib/orders/status";
import { webOrderRowSchema, type WebOrder } from "@/lib/validation/web-orders";

const ORDER_SELECT = [
  "id", "order_number", "customer_name", "customer_phone", "delivery_method", "delivery_address",
  "zone_name", "notes", "subtotal", "delivery_fee", "discount_total", "total", "status",
  "payment_status", "payment_method", "created_at", "updated_at", "order_items(*)",
].join(",");

/** Enough for a shop's working week; older open orders still show (see filter). */
const LIST_LIMIT = 300;

/**
 * Website orders for the Orders page, newest first, read with the staff
 * session so RLS decides what is visible. Open orders of any age, plus
 * delivered and cancelled orders changed in the last seven days.
 *
 * A row that does not match the expected shape is left out rather than
 * failing the page: the storefront owns this table and may add values.
 */
export async function listWebOrders(): Promise<{ orders: WebOrder[]; skipped: number }> {
  await io();
  const since = new Date(Date.now() - COMPLETED_WINDOW_DAYS * 86_400_000).toISOString();
  const client = await createClient();
  const { data, error } = await client
    .from("orders")
    .select(ORDER_SELECT)
    .or(
      `status.in.(pending_payment,paid,preparing,ready_for_delivery,out_for_delivery),` +
        `and(status.in.(delivered,cancelled),updated_at.gte.${since})`,
    )
    .order("created_at", { ascending: false })
    .limit(LIST_LIMIT);

  if (error) throw new Error("Could not load website orders. Check your connection and try again.");

  const orders: WebOrder[] = [];
  let skipped = 0;
  for (const row of Array.isArray(data) ? data : []) {
    const parsed = webOrderRowSchema.safeParse(row);
    if (parsed.success) orders.push(parsed.data);
    else skipped += 1;
  }
  return { orders, skipped };
}

/** Orders staff still have to act on, for the navigation badge. */
export async function countOpenWebOrders(): Promise<number> {
  const client = await createClient();
  const { count, error } = await client
    .from("orders")
    .select("id", { count: "exact", head: true })
    .in("status", [...OPEN_STATUSES]);
  if (error) throw new Error("Could not count open website orders.");
  return count ?? 0;
}
