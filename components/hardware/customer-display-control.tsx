"use client";

import { Monitor, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { useToast } from "@/components/ui/toast";
import { useCustomerDisplay } from "@/hooks/use-customer-display";
import { useLed8Display } from "@/hooks/use-led8-display";
import {
  connectCustomerDisplay, disconnectCustomerDisplay, getConnectedTextDisplay, reconnectCustomerDisplay,
} from "@/lib/customer-display";
import { connectLed8, disconnectLed8, reconnectLed8 } from "@/lib/customer-display-led8";
import { readDisplaySettings, saveDisplaySettings } from "@/lib/customer-display-settings";
import {
  LED8_BAUD_RATES, type CustomerDisplayKind, type Led8BaudRate,
} from "@/lib/validation/customer-display";

const KIND_LABELS: Record<CustomerDisplayKind, string> = {
  text: "Text display (2×20)",
  led8: "Numeric LED (8-digit)",
};

/**
 * The till's customer display button. Staff pick the display type (and, for
 * the numeric LED, its baud rate) once per device; the choice is remembered
 * in this browser and the display is reopened silently on the next visit.
 * Nothing here can block a sale: every failure is reported and ignored.
 */
export function CustomerDisplayControl() {
  const toast = useToast();
  const text = useCustomerDisplay();
  const led8 = useLed8Display();
  const dialog = useRef<HTMLDialogElement>(null);
  const formId = useId();
  const [kind, setKind] = useState<CustomerDisplayKind>("text");
  const [baudRate, setBaudRate] = useState<Led8BaudRate>(2400);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Reopen a previously granted port without prompting. Silent on failure:
  // the button still shows "Connect Display".
  useEffect(() => {
    const saved = readDisplaySettings();
    if (saved.kind === "led8") {
      void reconnectLed8(saved.baudRate, { usbVendorId: saved.usbVendorId, usbProductId: saved.usbProductId });
    } else if (saved.usbVendorId !== undefined && saved.usbProductId !== undefined) {
      void reconnectCustomerDisplay({ vendorId: saved.usbVendorId, productId: saved.usbProductId });
    }
  }, []);

  const activeKind: CustomerDisplayKind | null =
    led8.status !== "disconnected" ? "led8" : text.status !== "disconnected" ? "text" : null;
  const status = activeKind === "led8" ? led8.status : text.status;
  const label = status === "connected" ? "Display connected" : status === "connecting" ? "Connecting…" : "Connect Display";

  function openSettings() {
    const saved = readDisplaySettings();
    setKind(activeKind ?? saved.kind);
    setBaudRate(saved.baudRate);
    setError("");
    dialog.current?.showModal();
  }

  async function connect() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      // Close whatever is open first, so a new type or baud rate takes effect.
      // Closing a port is quick; the port prompt below still runs within the
      // click's user activation, which Chrome keeps for about five seconds.
      await Promise.all([disconnectLed8(), disconnectCustomerDisplay()]);
      if (kind === "led8") {
        const info = await connectLed8(baudRate);
        saveDisplaySettings({ kind, baudRate, usbVendorId: info.usbVendorId, usbProductId: info.usbProductId });
      } else {
        await connectCustomerDisplay();
        const device = getConnectedTextDisplay();
        saveDisplaySettings({ kind, baudRate, ...(device ? { usbVendorId: device.vendorId, usbProductId: device.productId } : {}) });
      }
      dialog.current?.close();
      toast.success("Display connected", KIND_LABELS[kind]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The display could not be opened.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    await Promise.all([disconnectLed8(), disconnectCustomerDisplay()]);
    dialog.current?.close();
  }

  return (
    <>
      <button
        type="button"
        onClick={openSettings}
        aria-haspopup="dialog"
        className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-border px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent max-sm:w-11 max-sm:px-0"
      >
        <Monitor aria-hidden="true" className="size-4" />
        <span className="max-sm:sr-only">{label}</span>
      </button>
      <span role="status" className="sr-only">Customer display {status}</span>

      <dialog
        ref={dialog}
        aria-labelledby={`${formId}-title`}
        className="fixed inset-0 m-auto h-fit max-h-[90dvh] w-[calc(100%-2rem)] max-w-sm overflow-auto rounded-2xl border border-border bg-card p-5 text-foreground shadow-overlay backdrop:bg-foreground/40"
      >
        <header className="flex items-center justify-between gap-3">
          <h2 id={`${formId}-title`} className="font-serif text-xl font-semibold">Customer display</h2>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label="Close display settings"
            className="rounded p-2 focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:p-3"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </header>

        <p className="mt-1 text-sm text-muted">
          {status === "connected" && activeKind ? `${KIND_LABELS[activeKind]} connected.` : "Saved on this device only."}
        </p>

        <fieldset className="mt-4 space-y-2" disabled={busy}>
          <legend className="mb-2 text-sm font-semibold">Display type</legend>
          {(Object.keys(KIND_LABELS) as CustomerDisplayKind[]).map((option) => (
            <label key={option} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10">
              <input
                type="radio"
                name={`${formId}-kind`}
                value={option}
                checked={kind === option}
                onChange={() => setKind(option)}
                className="size-4 accent-primary"
              />
              {KIND_LABELS[option]}
            </label>
          ))}
        </fieldset>

        {kind === "led8" ? (
          <label className="mt-4 block space-y-2 text-sm font-semibold">
            Baud rate
            <select
              value={baudRate}
              disabled={busy}
              onChange={(event) => {
                const next = LED8_BAUD_RATES.find((rate) => String(rate) === event.target.value);
                if (next) setBaudRate(next);
              }}
              className="h-11 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {LED8_BAUD_RATES.map((rate) => (
                <option key={rate} value={rate}>{rate}{rate === 2400 ? " (default)" : ""}</option>
              ))}
            </select>
            <span className="block text-xs font-normal text-muted">8 data bits, no parity, 1 stop bit. Try 9600 if the display shows nothing.</span>
          </label>
        ) : null}

        {error ? <p role="alert" className="mt-4 rounded-lg bg-danger-soft p-3 text-sm text-foreground">{error}</p> : null}

        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void connect()}
            disabled={busy}
            className="inline-flex h-11 flex-1 items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-cream hover:bg-primary-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
          >
            {busy ? "Connecting…" : status === "connected" ? "Reconnect" : "Connect"}
          </button>
          {status === "connected" ? (
            <button
              type="button"
              onClick={() => void disconnect()}
              className="h-11 rounded-lg border border-border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Disconnect
            </button>
          ) : null}
        </div>
      </dialog>
    </>
  );
}
