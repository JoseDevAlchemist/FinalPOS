/**
 * Thermal receipt printing.
 *
 * Browsers ignore `@page { size: 80mm auto }` (a page cannot have an "auto"
 * height), drop the rule and fall back to A4. Instead we measure the receipt
 * just before printing and set the page to exactly 80 mm wide by the
 * receipt's real height, so a roll printer feeds only what was printed and
 * the cutter cuts straight after the last line.
 */

const STYLE_ID = "receipt-page-size";
const PX_PER_MM = 96 / 25.4;
/** Paper fed after the last line so the cutter does not clip the footer. */
const TAIL_FEED_MM = 6;

export function printReceipt(elementId: string): void {
  const element = document.getElementById(elementId);
  const heightMm = element
    ? Math.ceil(element.getBoundingClientRect().height / PX_PER_MM) + TAIL_FEED_MM
    : 200;

  document.getElementById(STYLE_ID)?.remove();
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `@media print { @page { size: 80mm ${heightMm}mm; margin: 0; } }`;
  document.head.appendChild(style);

  const cleanup = () => {
    document.getElementById(STYLE_ID)?.remove();
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);

  try {
    window.print();
  } catch {
    cleanup();
  }
}
