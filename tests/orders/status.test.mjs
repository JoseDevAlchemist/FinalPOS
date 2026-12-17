import assert from "node:assert/strict";
import test from "node:test";
import {
  ORDER_STATUSES,
  OPEN_STATUSES,
  TAB_STATUSES,
  canCancel,
  isAllowedTransition,
  nextStatus,
  statusLabel,
  tabFor,
} from "../../lib/orders/status.ts";

test("pickup moves paid → preparing → ready for pickup → collected", () => {
  assert.equal(nextStatus("paid", "pickup"), "preparing");
  assert.equal(nextStatus("preparing", "pickup"), "ready_for_delivery");
  assert.equal(nextStatus("ready_for_delivery", "pickup"), "delivered");
  assert.equal(statusLabel("delivered", "pickup"), "Collected");
  assert.equal(statusLabel("ready_for_delivery", "pickup"), "Ready for pickup");
});

test("delivery moves paid → preparing → out for delivery → delivered", () => {
  assert.equal(nextStatus("paid", "delivery"), "preparing");
  assert.equal(nextStatus("preparing", "delivery"), "out_for_delivery");
  assert.equal(nextStatus("out_for_delivery", "delivery"), "delivered");
  // The storefront may park a delivery at "ready to ship"; it can still go out.
  assert.equal(nextStatus("ready_for_delivery", "delivery"), "out_for_delivery");
});

test("staff cannot mark an order paid: payment is confirmed by the provider", () => {
  for (const method of ["pickup", "delivery"]) {
    assert.equal(nextStatus("pending_payment", method), null);
    assert.equal(isAllowedTransition("pending_payment", "paid", method), false);
  }
});

test("finished orders have no next step", () => {
  for (const method of ["pickup", "delivery"]) {
    assert.equal(nextStatus("delivered", method), null);
    assert.equal(nextStatus("cancelled", method), null);
  }
});

test("no backward moves, no skipping, no cancel through the forward path", () => {
  for (const method of ["pickup", "delivery"]) {
    for (const from of ORDER_STATUSES) {
      for (const to of ORDER_STATUSES) {
        const fromIndex = ORDER_STATUSES.indexOf(from);
        const toIndex = ORDER_STATUSES.indexOf(to);
        if (toIndex <= fromIndex) assert.equal(isAllowedTransition(from, to, method), false, `${from}→${to}`);
      }
      assert.equal(isAllowedTransition(from, "cancelled", method), false);
    }
    assert.equal(isAllowedTransition("paid", "delivered", method), false);
    assert.equal(isAllowedTransition("paid", "out_for_delivery", method), false);
  }
  assert.equal(isAllowedTransition("preparing", "delivered", "pickup"), false);
  assert.equal(isAllowedTransition("preparing", "ready_for_delivery", "delivery"), false);
});

test("cashiers cancel only before preparation; managers until it leaves the shop", () => {
  for (const status of ["pending_payment", "paid"]) {
    assert.equal(canCancel(status, "cashier"), true);
    assert.equal(canCancel(status, "manager"), true);
  }
  for (const status of ["preparing", "ready_for_delivery"]) {
    assert.equal(canCancel(status, "cashier"), false);
    assert.equal(canCancel(status, "manager"), true);
  }
  for (const status of ["out_for_delivery", "delivered", "cancelled"]) {
    assert.equal(canCancel(status, "cashier"), false);
    assert.equal(canCancel(status, "manager"), false);
  }
});

test("every status belongs to exactly one tab", () => {
  for (const status of ORDER_STATUSES) {
    const tabs = Object.entries(TAB_STATUSES).filter(([, statuses]) => statuses.includes(status));
    assert.equal(tabs.length, 1, status);
    assert.equal(tabFor(status), tabs[0][0]);
  }
});

test("the badge counts orders staff must act on, not unpaid or finished ones", () => {
  assert.deepEqual([...OPEN_STATUSES].sort(), ["out_for_delivery", "paid", "preparing", "ready_for_delivery"]);
});

test("time since placed reads in minutes, hours, then days", async () => {
  const { formatSince } = await import("../../lib/time.ts");
  const placed = "2026-12-18T09:00:00.000Z";
  const at = (iso) => Date.parse(iso);
  assert.equal(formatSince(placed, at("2026-12-18T09:00:30Z")), "Just now");
  assert.equal(formatSince(placed, at("2026-12-18T09:12:00Z")), "12 min ago");
  assert.equal(formatSince(placed, at("2026-12-18T12:05:00Z")), "3 h ago");
  assert.equal(formatSince(placed, at("2026-12-20T10:00:00Z")), "2 d ago");
  assert.equal(formatSince(placed, at("2026-12-18T08:00:00Z")), "Just now");
  assert.equal(formatSince("not a date", at("2026-12-18T09:00:00Z")), "");
});
