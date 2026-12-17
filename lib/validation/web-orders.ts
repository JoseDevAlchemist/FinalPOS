import { z } from "zod";

export const ordersTokenSchema = z.object({
  accessToken: z.string().min(1),
  expiresAt: z.number().int().positive(),
});

// Realtime change events carry the whole row. Only id, status and paid_at are
// needed to decide on an alert; the list itself is reloaded from the server.
export const webOrderChangeSchema = z.object({
  id: z.string().uuid(),
  order_number: z.string().trim().min(1).max(100),
  customer_name: z.string().trim().min(1).max(300),
  total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  status: z.string().max(40),
  paid_at: z.string().nullish(),
});

const orderStatusSchema = z.enum([
  "pending_payment", "paid", "preparing", "ready_for_delivery", "out_for_delivery", "delivered", "cancelled",
]);

// Size columns exist only once the shared size migration is installed.
export const webOrderItemSchema = z.object({
  id: z.string().uuid(),
  product_name: z.string().max(300),
  color_name: z.string().max(120),
  size_label: z.string().max(40).nullish(),
  size_system: z.string().max(20).nullish(),
  quantity: z.number().int().positive(),
  line_total: z.number().int().nonnegative(),
});

export const webOrderRowSchema = z.object({
  id: z.string().uuid(),
  order_number: z.string().trim().min(1).max(100),
  customer_name: z.string().max(300),
  customer_phone: z.string().max(40).nullish(),
  delivery_method: z.enum(["delivery", "pickup"]),
  delivery_address: z.string().max(1000).nullish(),
  zone_name: z.string().max(200).nullish(),
  notes: z.string().max(2000).nullish(),
  subtotal: z.number().int().nonnegative(),
  delivery_fee: z.number().int().nonnegative(),
  discount_total: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  status: orderStatusSchema,
  payment_status: z.string().max(20),
  payment_method: z.string().max(40).nullish(),
  created_at: z.string(),
  updated_at: z.string(),
  order_items: z.array(webOrderItemSchema),
});

export type WebOrder = z.infer<typeof webOrderRowSchema>;
export type WebOrderItem = z.infer<typeof webOrderItemSchema>;

export const advanceWebOrderSchema = z.object({
  orderId: z.string().uuid(),
  from: orderStatusSchema,
  to: orderStatusSchema,
});

export const cancelWebOrderSchema = z.object({
  orderId: z.string().uuid(),
  from: orderStatusSchema,
  reason: z.string().trim().min(3, "Give a reason of at least 3 characters.").max(500),
});
