/**
 * One Realtime connection per tab lives in the layout (useRealtimeOrders).
 * It announces order changes here so the Orders page and the nav badge can
 * reload without opening connections of their own.
 */
const EVENT = "pos:web-orders-changed";

export function announceWebOrdersChanged(): void {
  window.dispatchEvent(new Event(EVENT));
}

export function onWebOrdersChanged(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
