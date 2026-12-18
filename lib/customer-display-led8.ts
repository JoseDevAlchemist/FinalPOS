/**
 * 8-digit numeric LED customer display ("PD-LED8" / "LED8 客显") over Web
 * Serial. The device shows only digits and decimal points, right-aligned,
 * plus four status lamps (unit price, total, received, change).
 *
 * Protocol (ASCII), 8N1 at 2400 baud by default (9600 on some units):
 *   ESC @          initialise
 *   CLR (0x0C)     clear
 *   ESC Q A d… CR  show up to 8 digits / '.'
 *   ESC s n        lamps: '0' off, '1' price, '2' total, '3' received, '4' change
 *
 * The byte builders are pure and unit-tested. The connection keeps one serial
 * write in flight and one replaceable pending frame, like lib/customer-display.ts:
 * a slow or unplugged display never queues stale amounts or blocks a sale.
 */

import type { Led8BaudRate } from "@/lib/validation/customer-display";

const ESC = 0x1b;
const CR = 0x0d;
const CLR = 0x0c;

export const LED8_MAX_KES = 99_999_999;

export type Led8Lamp = "off" | "price" | "total" | "received" | "change";

const LAMP_CODES: Record<Led8Lamp, number> = {
  off: 0x30, // '0'
  price: 0x31, // '1'
  total: 0x32, // '2'
  received: 0x33, // '3'
  change: 0x34, // '4'
};

export function led8InitBytes(): Uint8Array {
  return Uint8Array.of(ESC, 0x40);
}

export function led8ClearBytes(): Uint8Array {
  return Uint8Array.of(CLR);
}

/** Whole KES as display digits: negatives and non-numbers show 0, overflow shows 99999999. */
export function led8Digits(kes: number): string {
  if (!Number.isFinite(kes) || kes <= 0) return "0";
  return String(Math.min(Math.floor(kes), LED8_MAX_KES));
}

export function led8NumberBytes(kes: number): Uint8Array {
  const digits = led8Digits(kes);
  const bytes = new Uint8Array(digits.length + 4);
  bytes.set([ESC, 0x51, 0x41]);
  for (let index = 0; index < digits.length; index += 1) bytes[index + 3] = digits.charCodeAt(index);
  bytes[bytes.length - 1] = CR;
  return bytes;
}

export function led8LampBytes(lamp: Led8Lamp): Uint8Array {
  return Uint8Array.of(ESC, 0x73, LAMP_CODES[lamp]);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

/** One complete screen: the number, then its lamp. */
export function led8FrameBytes(kes: number, lamp: Led8Lamp): Uint8Array {
  return concat(led8NumberBytes(kes), led8LampBytes(lamp));
}

/* ---------------------------------------------------------------------------
   Web Serial connection.

   TypeScript's DOM library has no Web Serial types, so the small surface used
   here is declared locally. Chrome 89+ (including 109 on Windows 7) has it.
   --------------------------------------------------------------------------- */

interface SerialPortInfoLike {
  usbVendorId?: number;
  usbProductId?: number;
}

interface SerialPortLike extends EventTarget {
  open(options: {
    baudRate: number;
    dataBits: number;
    stopBits: number;
    parity: "none";
    flowControl: "none";
  }): Promise<void>;
  close(): Promise<void>;
  readonly writable: WritableStream<Uint8Array> | null;
  getInfo(): SerialPortInfoLike;
}

interface SerialLike extends EventTarget {
  requestPort(): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
}

function serialApi(): SerialLike | null {
  if (typeof window === "undefined" || !window.isSecureContext || !("serial" in navigator)) return null;
  // `serial` exists (checked above); only its type is missing from lib.dom.
  return (navigator as Navigator & { serial: SerialLike }).serial;
}

export interface Led8State {
  status: "disconnected" | "connecting" | "connected";
}

const initialState: Led8State = { status: "disconnected" };
let state = initialState;
const listeners = new Set<() => void>();

let port: SerialPortLike | null = null;
let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
let latestFrame = led8FrameBytes(0, "off");
let pendingFrame: Uint8Array | null = latestFrame;
let draining = false;
let watchingDisconnects = false;

function setState(next: Led8State) {
  if (next.status === state.status) return;
  state = next;
  for (const listener of listeners) listener();
}

export function getLed8State() { return state; }
export function getServerLed8State() { return initialState; }
export function subscribeLed8(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function releasePort(lost: SerialPortLike, lostWriter: WritableStreamDefaultWriter<Uint8Array> | null) {
  try { lostWriter?.releaseLock(); } catch { /* Already released. */ }
  await lost.close().catch(() => undefined);
}

function markLost(lost: SerialPortLike): Promise<void> {
  if (port !== lost) return Promise.resolve();
  const lostWriter = writer;
  port = null;
  writer = null;
  // The device is re-initialised on reconnect, then shows the latest amount.
  pendingFrame = latestFrame;
  setState({ status: "disconnected" });
  return releasePort(lost, lostWriter);
}

async function drain() {
  if (draining) return;
  draining = true;
  try {
    while (writer && port && state.status === "connected" && pendingFrame !== null) {
      const current = port;
      const frame = pendingFrame;
      pendingFrame = null;
      try {
        await writer.write(frame);
      } catch {
        void markLost(current);
        break;
      }
    }
  } finally {
    draining = false;
    if (pendingFrame !== null && state.status === "connected") void drain();
  }
}

async function openPort(candidate: SerialPortLike, baudRate: Led8BaudRate): Promise<SerialPortInfoLike> {
  const serial = serialApi();
  if (serial && !watchingDisconnects) {
    watchingDisconnects = true;
    // Fired at the unplugged SerialPort and bubbled to navigator.serial.
    serial.addEventListener("disconnect", (event) => {
      if (port && event.target === port) void markLost(port);
    });
  }
  await candidate.open({ baudRate, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
  const stream = candidate.writable;
  if (!stream) {
    await candidate.close().catch(() => undefined);
    throw new Error("The display port is not writable.");
  }
  port = candidate;
  writer = stream.getWriter();
  pendingFrame = concat(led8InitBytes(), led8ClearBytes(), latestFrame);
  setState({ status: "connected" });
  void drain();
  return candidate.getInfo();
}

/** Asks the browser for a port (needs a click), then opens it. Returns its USB ids, if any. */
export async function connectLed8(baudRate: Led8BaudRate): Promise<SerialPortInfoLike> {
  if (state.status !== "disconnected") return port?.getInfo() ?? {};
  const serial = serialApi();
  if (!serial) throw new Error("Web Serial requires Chrome or Edge, over HTTPS or localhost.");
  setState({ status: "connecting" });
  try {
    return await openPort(await serial.requestPort(), baudRate);
  } catch (error) {
    setState({ status: "disconnected" });
    if (error instanceof DOMException && error.name === "NotFoundError") throw new Error("No display port was chosen.");
    if (error instanceof DOMException && error.name === "InvalidStateError") throw new Error("That port is already open, possibly by the text display. Choose the display's own port.");
    throw error;
  }
}

/**
 * Reopens a port this site was already granted, without a prompt. A port
 * matches when its USB ids equal the saved ones (a COM port has none); with
 * no single match nothing is opened and staff connect by hand.
 */
export async function reconnectLed8(baudRate: Led8BaudRate, saved: SerialPortInfoLike): Promise<boolean> {
  const serial = serialApi();
  if (!serial || state.status !== "disconnected") return false;
  const matches = (await serial.getPorts()).filter((candidate) => {
    const info = candidate.getInfo();
    return info.usbVendorId === saved.usbVendorId && info.usbProductId === saved.usbProductId;
  });
  if (matches.length !== 1) return false;
  setState({ status: "connecting" });
  try {
    await openPort(matches[0], baudRate);
    return true;
  } catch {
    setState({ status: "disconnected" });
    return false;
  }
}

/** Closes the port and waits, so it can be reopened straight away. */
export async function disconnectLed8(): Promise<void> {
  if (port) await markLost(port);
}

function show(kes: number, lamp: Led8Lamp) {
  latestFrame = led8FrameBytes(kes, lamp);
  pendingFrame = latestFrame;
  void drain();
}

/* ---------------------------------------------------------------------------
   What the till shows. A "base" screen (idle, total, or cash received) plus
   short "flashes" (an item's unit price, the change due) that return to
   whatever the base is by then.
   --------------------------------------------------------------------------- */

let base: { kes: number; lamp: Led8Lamp } = { kes: 0, lamp: "off" };
let flashTimer: ReturnType<typeof setTimeout> | null = null;

export function setLed8Base(kes: number, lamp: Led8Lamp): void {
  if (base.kes === kes && base.lamp === lamp) return;
  base = { kes, lamp };
  if (flashTimer === null) show(kes, lamp);
}

export function flashLed8(kes: number, lamp: Led8Lamp, milliseconds: number): void {
  if (flashTimer !== null) clearTimeout(flashTimer);
  show(kes, lamp);
  flashTimer = setTimeout(() => {
    flashTimer = null;
    show(base.kes, base.lamp);
  }, milliseconds);
}
