"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";

import { formatKes } from "@/lib/currency";
import { statusLabel } from "@/lib/orders/status";
import { printReceipt } from "@/lib/print-receipt";
import { formatEatDateTime } from "@/lib/time";
import type { WebOrder } from "@/lib/validation/web-orders";

export const PACKING_SLIP_ID = "packing-slip-print-area";

/**
 * An 80 mm packing slip, printed with the receipt helper so the page is
 * exactly as long as the slip. It is rendered off-screen rather than hidden:
 * the helper measures its height, and a hidden element measures zero.
 * Printing is optional; a printer error never changes the order.
 */
export function PackingSlip({ order, onDone }: { order: WebOrder; onDone: () => void }) {
  useEffect(() => {
    const finish = () => onDone();
    window.addEventListener("afterprint", finish);
    const frame = window.requestAnimationFrame(() => {
      try {
        printReceipt(PACKING_SLIP_ID);
      } catch {
        finish();
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", finish);
    };
  }, [onDone]);

  const pickup = order.delivery_method === "pickup";

  return createPortal(
    <div className="print-root fixed top-0 -left-[10000px] w-[80mm]">
      <article
        id={PACKING_SLIP_ID}
        className="box-border w-[80mm] bg-white px-[4mm] py-4 text-[11px] leading-5 text-black"
        style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}
      >
        <header className="text-center">
          <p className="text-[15px] font-bold tracking-[0.18em] uppercase">Pedigree Leather</p>
          <p className="mt-1 font-bold">PACKING SLIP · {pickup ? "PICKUP" : "DELIVERY"}</p>
        </header>

        <div className="my-3 border-t border-dashed border-black" />

        <dl className="grid grid-cols-[auto_1fr] gap-x-3">
          <dt>Order</dt>
          <dd className="text-right font-bold">{order.order_number}</dd>
          <dt>Placed</dt>
          <dd className="text-right">{formatEatDateTime(order.created_at)}</dd>
          <dt>Status</dt>
          <dd className="text-right">{statusLabel(order.status, order.delivery_method)}</dd>
          <dt>Payment</dt>
          <dd className="text-right uppercase">{order.payment_status}</dd>
        </dl>

        <div className="my-3 border-t border-dashed border-black" />

        <p className="font-bold">{order.customer_name}</p>
        {order.customer_phone ? <p>{order.customer_phone}</p> : null}
        {!pickup ? (
          <>
            {order.zone_name ? <p>Zone: {order.zone_name}</p> : null}
            {order.delivery_address ? <p className="whitespace-pre-line">{order.delivery_address}</p> : null}
          </>
        ) : null}
        {order.notes ? <p className="mt-1 whitespace-pre-line">Note: {order.notes}</p> : null}

        <div className="my-3 border-t border-dashed border-black" />

        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-black text-left">
              <th scope="col" className="font-normal">Item</th>
              <th scope="col" className="w-10 text-center font-normal">Qty</th>
              <th scope="col" className="w-6 text-center font-normal">✓</th>
            </tr>
          </thead>
          <tbody>
            {order.order_items.map((item) => (
              <tr key={item.id} className="align-top">
                <td className="py-1.5 pr-2">
                  <span className="block font-semibold">{item.product_name}</span>
                  <span className="block text-[10px]">
                    {item.color_name}
                    {item.size_label ? ` · ${item.size_system ? `${item.size_system} ` : ""}${item.size_label}` : ""}
                  </span>
                </td>
                <td className="py-1.5 text-center tabular-nums">{item.quantity}</td>
                <td className="py-1.5 text-center">☐</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="my-3 border-t border-dashed border-black" />

        <dl className="grid grid-cols-[1fr_auto] gap-x-3">
          <dt>Items</dt>
          <dd className="text-right tabular-nums">{order.order_items.reduce((sum, item) => sum + item.quantity, 0)}</dd>
          <dt className="font-bold">Order total</dt>
          <dd className="text-right font-bold tabular-nums">{formatKes(order.total)}</dd>
        </dl>
      </article>
    </div>,
    document.body,
  );
}
