"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { ReturnForm } from "@/components/returns/return-form";
import { inputClass, primaryButtonClass } from "@/components/manager/form-styles";
import { phoneActions, phoneFill, phoneFullScreen } from "@/components/ui/dialog-styles";
import { lookupReturnReceipt, loadCashierReturnSale } from "@/lib/returns/pin-actions";
import type { ReturnSale } from "@/lib/validation/returns";
import { formatKes } from "@/lib/currency";
import { formatEatDateTime } from "@/lib/time";

type Matches = { id: string; staff_name: string; total: number; created_at: string }[];
export function ReturnDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [sales, setSales] = useState<Matches>([]);
  const [sale, setSale] = useState<ReturnSale | null>(null);
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);
  const [pending, startTransition] = useTransition();
  useEffect(() => { const element = dialog.current; const previous = document.activeElement; element?.showModal();
    return () => { element?.close(); if (previous instanceof HTMLElement) previous.focus(); }; }, []);
  return createPortal(<dialog ref={dialog} aria-label="Return with manager approval" onCancel={(event) => { if (locked || pending) event.preventDefault(); else onClose(); }}
    className={`fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-3xl overflow-auto rounded-2xl border border-border bg-card p-6 text-foreground shadow-overlay backdrop:bg-foreground/40 ${phoneFullScreen}`}>
    <header className="mb-5 flex items-center justify-between gap-4 phone:mb-4"><h2 className="font-serif text-2xl font-semibold phone:text-xl">Return with Manager Approval</h2><button type="button" disabled={locked || pending} onClick={onClose} className="rounded-lg border border-border px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-11">Close</button></header>
    {!sale ? <div className={`${phoneFill} phone:order-2`}>
      <form onSubmit={(event) => { event.preventDefault(); const receipt = new FormData(event.currentTarget).get("receipt"); setError(""); startTransition(async () => {
        try { const result = await lookupReturnReceipt(receipt); if (!result.ok) setError(result.error); else { setSales(result.sales); if (!result.sales.length) setError("No paid sale matches this receipt."); } }
        catch { setError("Receipt lookup unavailable. Try again."); }
      }); }} className="space-y-3 phone:contents">
        <label className="block space-y-2 text-sm font-semibold">Receipt Number<input autoFocus name="receipt" required maxLength={36} className={inputClass} /></label>
        <div className={`${phoneActions} phone:order-last`}><button type="submit" disabled={pending} className={`${primaryButtonClass} phone:w-full`}>{pending ? "Loading…" : "Find receipt"}</button></div>
      </form>
      <ul className="mt-4 divide-y divide-border">{sales.map((item) => <li key={item.id}><button type="button" disabled={pending} onClick={() => startTransition(async () => {
        try { const result = await loadCashierReturnSale(item.id); if (result.ok) setSale(result.sale); else setError(result.error); }
        catch { setError("Could not load this receipt."); }
      })} className="min-h-11 w-full rounded-lg px-2 py-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-accent">{item.id.slice(0, 8).toUpperCase()} · {formatEatDateTime(item.created_at)} · {formatKes(item.total)} · {item.staff_name}</button></li>)}</ul>
    </div> : <div className={`${phoneFill} phone:order-2`}><p className="mb-4 text-sm text-muted">Receipt {sale.id.slice(0, 8).toUpperCase()} · {formatKes(sale.total)}</p><ReturnForm sale={sale} requirePin onLockChange={setLocked} pinActions /></div>}
    {/* On phones these sit above the content, so the pinned action stays last. */}
    {error ? <p role="alert" className="mt-4 text-sm text-danger phone:order-1 phone:mt-0 phone:mb-3">{error}</p> : null}
    {locked ? <p className="mt-4 text-xs text-muted phone:order-1 phone:mt-0 phone:mb-3">Confirm this return or retry the same request before closing.</p> : null}
  </dialog>, document.body);
}
