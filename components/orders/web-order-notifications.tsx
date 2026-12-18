"use client";

import { useEffect } from "react";

import { ordersConnectionLabel, publishOrdersConnection, useOrdersConnection } from "@/hooks/use-orders-connection";
import { useRealtimeOrders } from "@/hooks/use-realtime-orders";

/** Owns the tab's single Realtime connection. Mount exactly once per layout. */
export function WebOrderNotifications() {
  const connection = useRealtimeOrders();
  useEffect(() => { publishOrdersConnection(connection); }, [connection]);
  return <p role="status" className="text-xs text-muted">{ordersConnectionLabel(connection)}</p>;
}

/** The same status, read-only, for the phone menu. */
export function WebOrdersStatus() {
  return <p className="text-xs text-muted">{ordersConnectionLabel(useOrdersConnection())}</p>;
}
