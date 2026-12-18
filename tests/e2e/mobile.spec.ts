import { loadEnvFile } from "node:process";
import { test, expect, type Page } from "@playwright/test";

/*
 * Phone layout checks at 375 px (iPhone 12/13 mini width) with touch, so
 * `pointer: coarse` rules apply. Needs local Supabase with the seed data and
 * the app on :3000, like the other E2E specs. Nothing is sold or changed.
 */
loadEnvFile(".env.local");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
  throw new Error("Mobile checks require a local Supabase URL.");
}

const PHONE = { width: 375, height: 812 };
test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

async function login(page: Page) {
  await page.goto("/login");
  for (const digit of ["4", "8", "2", "6"]) await page.getByRole("button", { name: digit, exact: true }).click();
  await expect(page).toHaveURL(/\/manager$/, { timeout: 60_000 });
}

/**
 * Elements sticking out past the left or right edge of the viewport, other
 * than inside a container that scrolls or clips them on purpose (a table
 * wrapper, the category chips). `overflow-x: clip` on <html> hides sideways
 * page scrolling, so this measures layout rather than the scrollbar.
 */
async function overflowing(page: Page) {
  return page.evaluate(() => {
    const width = window.innerWidth;
    const offenders: string[] = [];
    for (const element of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (element.closest("dialog:not([open]), [hidden], .sr-only")) continue;
      let contained = false;
      for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const overflow = getComputedStyle(parent).overflowX;
        if (overflow !== "visible") { contained = true; break; }
      }
      if (contained) continue;
      if (rect.right > width + 1 || rect.left < -1) {
        offenders.push(`${element.tagName.toLowerCase()}.${String(element.className).slice(0, 60)} [${Math.round(rect.left)}–${Math.round(rect.right)}]`);
      }
    }
    return offenders.slice(0, 8);
  });
}

const PAGES = [
  "/pos", "/pos/orders", "/manager", "/manager/dashboard", "/manager/products", "/manager/products/new",
  "/manager/inventory", "/manager/returns", "/manager/staff", "/manager/settings",
];

test("every page fits 375 px with no sideways overflow", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await login(page);
  const firstProduct = await page.goto("/manager/products").then(() =>
    page.locator('a[href^="/manager/products/"]:not([href$="/new"])').first().getAttribute("href"));
  const routes = firstProduct ? [...PAGES, firstProduct] : PAGES;
  const failures: string[] = [];
  for (const route of routes) {
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: testInfo.outputPath(`375${route.replace(/\//g, "_")}.png`), fullPage: true });
    const offenders = await overflowing(page);
    if (offenders.length) failures.push(`${route}: ${offenders.join(", ")}`);
  }
  expect(failures).toEqual([]);
});

test("till: sticky search, two-column grid, bottom bar, cart sheet, full-screen checkout", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await login(page);
  await page.goto("/pos");

  const aside = page.locator("aside");
  await expect(aside).toBeHidden();
  const bar = page.locator("[data-cart-bar]");
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("0 items");

  const cards = page.locator("article");
  await expect(cards.first()).toBeVisible();
  const [first, second] = await Promise.all([cards.nth(0).boundingBox(), cards.nth(1).boundingBox()]);
  expect(first && second && Math.abs(first.y - second.y) < 2, "first two products share a row").toBe(true);

  const add = cards.first().getByRole("button", { name: "Add to cart" });
  expect((await add.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  // The search card stays pinned after scrolling the catalogue.
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(300);
  const search = page.getByRole("textbox", { name: "Search by product name or code" });
  const searchBox = await search.boundingBox();
  expect(searchBox && searchBox.y >= 0 && searchBox.y < 80, "search stays at the top").toBe(true);
  expect(await search.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(16);

  // The last product is not hidden behind the bar.
  await page.mouse.wheel(0, 100_000);
  await page.waitForTimeout(300);
  const lastCard = await cards.last().boundingBox();
  const barBox = await bar.boundingBox();
  expect(lastCard && barBox && lastCard.y + lastCard.height <= barBox.y + 1, "bar never covers the last product").toBe(true);

  // Add the first in-stock product without sizes.
  await page.mouse.wheel(0, -100_000);
  const addable = page.locator("article").filter({ hasNot: page.locator("select") })
    .getByRole("button", { name: "Add to cart" }).and(page.locator(":enabled")).first();
  await addable.click();
  await expect(bar).toContainText("1 item");

  await bar.getByRole("button", { name: "View cart" }).click();
  const sheet = page.getByRole("dialog", { name: /Cart/ });
  await expect(sheet).toBeVisible();
  const increase = sheet.getByRole("button", { name: /^Increase / });
  const size = await increase.boundingBox();
  expect(size && size.width >= 44 && size.height >= 44, "quantity buttons are 44×44").toBe(true);
  await expect(sheet.getByRole("button", { name: /^Charge / })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("375-cart-sheet.png") });
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  await bar.getByRole("button", { name: "View cart" }).click();
  await sheet.getByRole("button", { name: "Close cart" }).click();
  await expect(sheet).toBeHidden();

  await bar.getByRole("button", { name: "View cart" }).click();
  await sheet.getByRole("button", { name: /^Charge / }).click();
  const checkout = page.getByRole("dialog", { name: "Checkout" });
  await expect(checkout).toBeVisible();
  const dialogBox = await checkout.boundingBox();
  expect(dialogBox && dialogBox.width >= PHONE.width - 1 && dialogBox.height >= PHONE.height - 1, "checkout is full screen").toBe(true);
  const complete = checkout.getByRole("button", { name: "Complete sale" });
  const completeBox = await complete.boundingBox();
  expect(completeBox && completeBox.y + completeBox.height > PHONE.height - 60, "Complete sale is pinned to the bottom").toBe(true);
  const cash = checkout.getByLabel("Cash tendered");
  await expect(cash).toHaveAttribute("inputmode", "numeric");
  expect(await cash.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(16);
  await page.screenshot({ path: testInfo.outputPath("375-checkout.png") });
  await checkout.getByRole("button", { name: "Close checkout" }).click();

  // Empty the cart again so nothing is left behind.
  await bar.getByRole("button", { name: "View cart" }).click();
  await sheet.getByRole("button", { name: /^Remove / }).first().click();
  await expect(bar).toContainText("0 items");
});

test("menu: hamburger replaces the link row and holds links, status and sign-out", async ({ page }, testInfo) => {
  await login(page);
  await expect(page.getByRole("navigation", { name: "Manager navigation" })).toBeHidden();
  const menu = page.getByRole("button", { name: /^Menu/ });
  await expect(menu).toBeVisible();
  await menu.click();
  const panel = page.getByRole("dialog", { name: "Menu" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("link", { name: /^Orders/ })).toBeVisible();
  await expect(panel.getByText(/Web orders|Web order alerts/)).toBeVisible();
  await expect(panel.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("375-menu.png") });
  await panel.getByRole("link", { name: "Inventory", exact: true }).click();
  await expect(page).toHaveURL(/\/manager\/inventory$/);
  await expect(panel).toBeHidden();

  await page.goto("/pos/orders");
  const tabs = page.getByRole("tablist", { name: "Order status" });
  // A POS-only local stack has no storefront orders tables to list.
  const unavailable = page.getByText("Could not load website orders.");
  await expect(tabs.or(unavailable)).toBeVisible();
  if (await unavailable.isVisible()) {
    test.info().annotations.push({ type: "not checked", description: "Orders tabs: storefront orders tables are not in this database." });
    return;
  }
  const tabsBox = await tabs.boundingBox();
  expect(tabsBox && tabsBox.x + tabsBox.width <= PHONE.width + 1, "tabs scroll inside their own box").toBe(true);
});

test.describe("desktop is unchanged", () => {
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

  test("sidebar cart, link row, no phone bar or menu", async ({ page }, testInfo) => {
    await login(page);
    await expect(page.getByRole("navigation", { name: "Manager navigation" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Menu/ })).toBeHidden();
    await page.goto("/pos");
    await expect(page.locator("aside")).toBeVisible();
    await expect(page.locator("[data-cart-bar]")).toBeHidden();
    await expect(page.getByRole("button", { name: /^Charge / })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("1280-pos.png") });
  });
});
