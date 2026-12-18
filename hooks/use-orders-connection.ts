"use client";

import { useSyncExternalStore } from "react";

import type { OrdersConnection } from "@/hooks/use-realtime-orders";

/*
 * The Realtime connection must exist once per tab, so only
 * WebOrderNotifications calls useRealtimeOrders(). It publishes the state
 * here so the phone menu can show the same status without a second
 * connection (which would also play every alert twice).
 */
let connection: OrdersConnection = "connecting";
const listeners = new Set<() => void>();

export function publishOrdersConnection(next: OrdersConnection): void {
  if (next === connection) return;
  connection = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useOrdersConnection(): OrdersConnection {
  return useSyncExternalStore(subscribe, () => connection, () => "connecting");
}

export function ordersConnectionLabel(state: OrdersConnection): string {
  return state === "connected" ? "Web orders: live"
    : state === "connecting" ? "Web orders: connecting…"
      : "Web order alerts unavailable — check connection";
}
