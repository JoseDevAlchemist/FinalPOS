"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";

/* How far, or how fast, a downward drag must go before the sheet closes. */
const DISMISS_DISTANCE_PX = 96;
const DISMISS_VELOCITY_PX_PER_MS = 0.6;

/**
 * A modal sheet for phones: a full-height panel rising from the bottom, or a
 * menu sliding in from the right.
 *
 * Built on <dialog>.showModal(), so the browser makes the rest of the page
 * inert (focus cannot leave the sheet), Escape closes it and the top layer
 * keeps it above sticky headers. Focus returns to whatever opened it. The
 * bottom sheet can also be dragged down by its handle to close.
 */
export function Sheet({
  open,
  onClose,
  title,
  side = "bottom",
  closeLabel,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  side?: "bottom" | "right";
  closeLabel: string;
  /** Pinned below the scrolling body, above the home indicator. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ y: number; t: number; dy: number } | null>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element || !open) return;
    const previous = document.activeElement;
    element.showModal();
    // A modal dialog does not stop the page behind it scrolling on iOS.
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = overflow;
      element.style.transform = "";
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);

  function startDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (side !== "bottom" || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { y: event.clientY, t: event.timeStamp, dy: 0 };
  }

  function moveDrag(event: React.PointerEvent<HTMLDivElement>) {
    const state = drag.current;
    const element = dialog.current;
    if (!state || !element) return;
    state.dy = Math.max(0, event.clientY - state.y);
    element.style.transform = state.dy ? `translateY(${state.dy}px)` : "";
  }

  function endDrag(event: React.PointerEvent<HTMLDivElement>) {
    const state = drag.current;
    drag.current = null;
    if (!state) return;
    const velocity = state.dy / Math.max(1, event.timeStamp - state.t);
    if (state.dy > DISMISS_DISTANCE_PX || (state.dy > 24 && velocity > DISMISS_VELOCITY_PX_PER_MS)) {
      onClose();
    } else if (dialog.current) {
      dialog.current.style.transform = "";
    }
  }

  const placement = side === "bottom"
    ? "inset-x-0 top-auto bottom-0 h-[calc(100dvh-env(safe-area-inset-top)-0.75rem)] w-full rounded-t-2xl border-t sheet-up"
    : "inset-y-0 right-0 left-auto h-dvh w-[min(20rem,calc(100vw-3rem))] border-l panel-in";

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      // A click on the dialog element itself is a click on the backdrop.
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className={`fixed m-0 hidden max-h-none max-w-none flex-col overflow-hidden border-border bg-card p-0 text-foreground shadow-overlay backdrop:bg-foreground/40 open:flex ${placement}`}
    >
      {side === "bottom" ? (
        <div
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="flex shrink-0 cursor-grab touch-none justify-center pt-2 pb-1"
          aria-hidden="true"
        >
          <span className="h-1.5 w-10 rounded-full bg-border" />
        </div>
      ) : null}
      <header className={`flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 pb-2 ${
        side === "bottom" ? "pt-1" : "pt-[max(0.5rem,env(safe-area-inset-top))]"
      }`}>
        <h2 id={titleId} className="font-serif text-xl font-semibold">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="grid size-11 place-items-center rounded-lg text-muted hover:bg-primary/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{children}</div>
      {footer ? (
        <div className="shrink-0 border-t border-border bg-card px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          {footer}
        </div>
      ) : null}
    </dialog>
  );
}
