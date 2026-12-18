import {
  customerDisplaySettingsSchema,
  type CustomerDisplaySettings,
} from "@/lib/validation/customer-display";

/*
 * Which customer display this till has. It is a property of the device, not
 * of the shop, so it lives in this browser's localStorage only. Storage can be
 * blocked or wiped (private windows, cleared site data); every read falls back
 * to the default, and a failed save only means choosing again next time.
 */
const STORAGE_KEY = "pedigree-pos:customer-display:v1";

export const DEFAULT_DISPLAY_SETTINGS: CustomerDisplaySettings = { kind: "text", baudRate: 2400 };

export function readDisplaySettings(): CustomerDisplaySettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_DISPLAY_SETTINGS;
    const parsed = customerDisplaySettingsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_DISPLAY_SETTINGS;
  } catch {
    return DEFAULT_DISPLAY_SETTINGS;
  }
}

export function saveDisplaySettings(settings: CustomerDisplaySettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(customerDisplaySettingsSchema.parse(settings)));
  } catch { /* Storage unavailable: the display still works for this visit. */ }
}
