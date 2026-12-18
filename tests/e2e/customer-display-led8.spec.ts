import { loadEnvFile } from "node:process";
import { test, expect, type Page } from "@playwright/test";

/*
 * The till driving an 8-digit LED customer display, end to end, against a
 * fake Web Serial port that records every byte. No hardware is needed. One
 * local cash sale is recorded. Requires local Supabase and the app on :3000.
 */
loadEnvFile(".env.local");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
  throw new Error("LED display checks require a local Supabase URL.");
}

declare global {
  interface Window { __led8Writes: number[][]; __led8Open: unknown }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // A previously granted COM port (no USB ids) and this device's saved choice.
    window.__led8Writes = [];
    const port = Object.assign(new EventTarget(), {
      getInfo: () => ({}),
      open: async (options: unknown) => { window.__led8Open = options; },
      close: async () => undefined,
      writable: new WritableStream<Uint8Array>({ write(chunk) { window.__led8Writes.push(Array.from(chunk)); } }),
    });
    const serial = Object.assign(new EventTarget(), { getPorts: async () => [port], requestPort: async () => port });
    Object.defineProperty(navigator, "serial", { value: serial, configurable: true });
    localStorage.setItem("pedigree-pos:customer-display:v1", JSON.stringify({ kind: "led8", baudRate: 2400 }));
  });
});

const LAMPS: Record<number, string> = { 0x30: "off", 0x31: "price", 0x32: "total", 0x33: "received", 0x34: "change" };

/** The screens sent so far, as "amount/lamp" (e.g. "12500/price"). */
async function screens(page: Page): Promise<string[]> {
  const writes = await page.evaluate(() => window.__led8Writes);
  const out: string[] = [];
  for (const bytes of writes) {
    let number = "";
    for (let index = 0; index < bytes.length; index += 1) {
      if (bytes[index] === 0x1b && bytes[index + 1] === 0x51 && bytes[index + 2] === 0x41) {
        const end = bytes.indexOf(0x0d, index);
        number = String.fromCharCode(...bytes.slice(index + 3, end));
        index = end;
      } else if (bytes[index] === 0x1b && bytes[index + 1] === 0x73) {
        out.push(`${number}/${LAMPS[bytes[index + 2]] ?? "?"}`);
        index += 2;
      }
    }
  }
  return out;
}

const lastScreen = async (page: Page) => (await screens(page)).at(-1);

test("LED8: idle, unit price then total, cash received, change for 10 s, M-Pesa total", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/login");
  for (const digit of ["4", "8", "2", "6"]) await page.getByRole("button", { name: digit, exact: true }).click();
  await expect(page).toHaveURL(/\/manager$/, { timeout: 60_000 });
  await page.goto("/pos");

  // Reconnected silently on load: 8N1 at the saved baud, initialise, clear, idle.
  await expect.poll(() => page.evaluate(() => window.__led8Open)).toEqual(
    { baudRate: 2400, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
  const first = await page.evaluate(() => window.__led8Writes[0]);
  expect(first.slice(0, 3)).toEqual([0x1b, 0x40, 0x0c]);
  await expect.poll(() => lastScreen(page)).toBe("0/off");
  await expect(page.getByRole("button", { name: "Display connected" })).toBeVisible();

  const card = page.locator("article").filter({ hasNot: page.locator("select") })
    .filter({ has: page.getByRole("button", { name: "Add to cart", disabled: false }) }).first();
  const priceText = await card.locator("p").filter({ hasText: /^Ksh/ }).first().textContent();
  const price = Number((priceText ?? "").replace(/\D/g, ""));
  expect(price).toBeGreaterThan(0);

  await card.getByRole("button", { name: "Add to cart" }).click();
  await expect.poll(() => lastScreen(page)).toBe(`${price}/price`);
  await page.waitForTimeout(1_000);
  expect(await lastScreen(page), "unit price holds for 2 s").toBe(`${price}/price`);
  await expect.poll(() => lastScreen(page), { timeout: 4_000 }).toBe(`${price}/total`);

  // Cash: the amount tendered shows as it is typed, with the received lamp.
  await page.getByRole("button", { name: /^Charge / }).click();
  const checkout = page.getByRole("dialog", { name: "Checkout" });
  const tendered = Math.ceil((price + 1) / 1000) * 1000;
  await checkout.getByLabel("Cash tendered").pressSequentially(String(tendered));
  await expect.poll(() => lastScreen(page)).toBe(`${tendered}/received`);
  expect(await screens(page)).toContain(`${String(tendered)[0]}/received`);

  await checkout.getByRole("button", { name: "Complete sale", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Receipt" })).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => lastScreen(page)).toBe(`${tendered - price}/change`);
  await page.waitForTimeout(8_000);
  expect(await lastScreen(page), "change holds for 10 s").toBe(`${tendered - price}/change`);
  await expect.poll(() => lastScreen(page), { timeout: 5_000 }).toBe("0/off");
  await page.getByRole("button", { name: "Close receipt" }).click();

  // M-Pesa: the total, with the total lamp, while the payment is pending.
  await card.getByRole("button", { name: "Add to cart" }).click();
  await expect.poll(() => lastScreen(page), { timeout: 5_000 }).toBe(`${price}/total`);
  await page.getByRole("button", { name: /^Charge / }).click();
  await checkout.getByRole("button", { name: "M-Pesa" }).click();
  await page.waitForTimeout(500);
  expect(await lastScreen(page)).toBe(`${price}/total`);
  await checkout.getByRole("button", { name: "Close checkout" }).click();

  await page.getByRole("button", { name: /^Remove / }).first().click();
  await expect.poll(() => lastScreen(page)).toBe("0/off");
});
