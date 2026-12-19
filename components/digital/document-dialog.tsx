"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { DocumentTemplate } from "@/components/digital/document-template";
import { inputClass, primaryButtonClass } from "@/components/manager/form-styles";
import { createDigitalReceipt, createQuotation } from "@/lib/digital/actions";
import { documentPdfPath, pdfAttachedMessage, whatsappLink } from "@/lib/digital/links";
import type { DigitalDocument, DigitalKind } from "@/lib/validation/digital";

interface QuoteLine { product_id: string; color_id: string; quantity: number }
export function DocumentDialog({ kind, saleId, items, onClose }: {
  kind: DigitalKind; saleId?: string; items?: QuoteLine[]; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const attempt = useRef<{ clientUuid: string; customerName: string; customerPhone: string; items: QuoteLine[]; saleId: string } | null>(null);
  const emailAttempt = useRef<{ to: string; id: string } | null>(null);
  const [document, setDocument] = useState<DigitalDocument | null>(null);
  const [error, setError] = useState("");
  const [emailStatus, setEmailStatus] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [pdf, setPdf] = useState<{ file: File | null; shareable: boolean; failed: boolean }>({ file: null, shareable: false, failed: false });
  const [pdfSent, setPdfSent] = useState(false);
  const [shareStatus, setShareStatus] = useState("");
  const [pending, startTransition] = useTransition();
  useEffect(() => { const element = dialog.current; const previous = window.document.activeElement; element?.showModal();
    return () => { element?.close(); if (previous instanceof HTMLElement) previous.focus(); }; }, []);
  // navigator.share must run within the tap's short user activation, so the PDF is fetched before the tap.
  useEffect(() => {
    if (!document) return;
    const controller = new AbortController();
    const filename = `Pedigree-Leather-${document.kind === "quotation" ? "Quotation" : "Receipt"}.pdf`;
    fetch(documentPdfPath(document), { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("pdf_unavailable");
        const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? filename;
        const file = new File([await response.blob()], name, { type: "application/pdf" });
        const shareable = typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
        setPdf({ file, shareable, failed: false });
      })
      .catch(() => { if (!controller.signal.aborted) setPdf({ file: null, shareable: false, failed: true }); });
    return () => controller.abort();
  }, [document]);
  async function sharePdf(current: DigitalDocument, file: File) {
    setShareStatus("");
    try {
      await navigator.share({ files: [file], text: pdfAttachedMessage(current) });
      setPdfSent(true);
    } catch (shareError) {
      if (shareError instanceof DOMException && shareError.name === "AbortError") return;
      setShareStatus("Sharing did not open. Use Download PDF and attach it in WhatsApp instead.");
    }
  }
  return createPortal(<div className="digital-print-root">
    <dialog ref={dialog} aria-label={kind === "quotation" ? "Digital quotation" : "Digital receipt"}
      onCancel={(event) => { if (pending) event.preventDefault(); else onClose(); }}
      className="fixed inset-0 m-auto max-h-[95dvh] w-[calc(100%-1rem)] max-w-5xl overflow-auto rounded-3xl border border-border bg-background p-3 text-foreground shadow-overlay backdrop:bg-foreground/50 sm:p-6">
      <header className="no-print mb-5 flex items-center justify-between gap-4"><h2 className="font-serif text-2xl font-semibold">{kind === "quotation" ? "Create Quote" : "Digital Receipt"}</h2><button type="button" disabled={pending} onClick={onClose} className="rounded-lg border border-border px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent">Close document</button></header>
      {!document ? <form onSubmit={(event) => { event.preventDefault(); const fields = new FormData(event.currentTarget);
        attempt.current ??= { clientUuid: crypto.randomUUID(), customerName: String(fields.get("customerName") ?? ""), customerPhone: String(fields.get("customerPhone") ?? ""), items: items ?? [], saleId: saleId ?? "" };
        const request = attempt.current; setError("");
        startTransition(async () => { try {
          const form = new FormData();
          form.set("request", JSON.stringify(request));
          const result = kind === "quotation" ? await createQuotation(form) : await createDigitalReceipt(form);
          if (result.ok) { setDocument(result.document); setUncertain(false); }
          else { setError(result.error); setUncertain(result.uncertain); if (!result.uncertain) attempt.current = null; }
        } catch { setError("Confirmation unavailable. Retry the same details."); setUncertain(true); } });
      }} className="mx-auto max-w-xl space-y-5 rounded-2xl border border-border bg-card p-6">
        <p className="text-sm text-muted">Prepare a personal {kind === "quotation" ? "quotation" : "receipt"} to share with your customer.</p>
        <fieldset disabled={pending || uncertain} className="space-y-4">
          <label className="block space-y-2 text-sm font-semibold">Customer Name<input autoFocus name="customerName" required maxLength={200} className={inputClass} /></label>
          <label className="block space-y-2 text-sm font-semibold">Customer Phone<input name="customerPhone" type="tel" required maxLength={24} placeholder="0712 345 678" className={inputClass} /></label>
        </fieldset>
        <button type="submit" disabled={pending} className={primaryButtonClass}>{pending ? "Preparing…" : uncertain ? "Retry same document" : "Prepare document"}</button>
      </form> : <>
        <DocumentTemplate document={document} />
        <div className="no-print mx-auto mt-6 max-w-4xl space-y-4 rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap gap-3">
            {pdf.file && pdf.shareable ? <button type="button" onClick={() => { if (pdf.file) void sharePdf(document, pdf.file); }} className={`${primaryButtonClass} inline-flex items-center`}>Share PDF</button> : null}
            <a href={documentPdfPath(document)} download onClick={() => setPdfSent(true)} className="inline-flex h-10 items-center rounded-lg border border-primary px-4 text-sm font-semibold text-primary focus-visible:outline-2 focus-visible:outline-accent">Download PDF</a>
            <a href={whatsappLink(document, window.location.origin, { pdfAttached: pdfSent })} target="_blank" rel="noopener noreferrer"
              className={pdf.file && pdf.shareable ? "inline-flex h-10 items-center rounded-lg border border-primary px-4 text-sm font-semibold text-primary focus-visible:outline-2 focus-visible:outline-accent" : `${primaryButtonClass} inline-flex items-center`}>Send to WhatsApp</a>
          </div>
          <p className="text-xs text-muted">{pdf.shareable ? "Share PDF opens the share sheet: pick WhatsApp and the customer’s chat. "
            : "Download PDF, then attach it to the customer’s chat in WhatsApp. "}{pdfSent ? "Send to WhatsApp now opens the chat with a short message about the attached PDF."
            : "Send to WhatsApp opens the chat with the customer’s number and a link. Anyone with the link can view the document."}</p>
          {!pdf.file && !pdf.failed ? <p role="status" className="text-xs text-muted">Preparing PDF…</p> : null}
          {pdf.failed ? <p role="status" className="text-xs text-muted">The PDF could not be prepared for sharing. Download PDF may still work; otherwise send the link.</p> : null}
          {shareStatus ? <p role="status" className="text-sm text-muted">{shareStatus}</p> : null}
          <form onSubmit={(event) => { event.preventDefault(); const to = String(new FormData(event.currentTarget).get("email") ?? "");
            if (emailAttempt.current?.to !== to) emailAttempt.current = { to, id: crypto.randomUUID() };
            const requestUuid = emailAttempt.current.id; setEmailStatus("");
            startTransition(async () => { try {
              const response = await fetch("/api/receipts/email", { method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ kind: document.kind, documentId: document.id, to, requestUuid }) });
              if (!response.ok) { setEmailStatus(response.status === 503 ? "Email service is not configured yet. Use WhatsApp to share this document." : "Email was not confirmed. Retry to check the same request."); return; }
              setEmailStatus("Email accepted for delivery."); emailAttempt.current = null;
            } catch { setEmailStatus("Email confirmation unavailable. Retry the same address."); } });
          }} className="flex flex-wrap items-end gap-3">
            <label className="min-w-0 flex-1 space-y-2 text-sm font-semibold">Customer Email<input name="email" type="email" required maxLength={254} className={inputClass} /></label>
            <button type="submit" disabled={pending} className="h-10 rounded-lg border border-primary px-4 text-sm font-semibold text-primary focus-visible:outline-2 focus-visible:outline-accent">{pending ? "Sending…" : "Send via Email"}</button>
          </form>
          {emailStatus ? <p role="status" className="text-sm text-muted">{emailStatus}</p> : null}
        </div>
      </>}
      {error ? <p role="alert" className="mx-auto mt-4 max-w-xl text-sm text-danger">{error}</p> : null}
    </dialog>
  </div>, window.document.body);
}
