// Mirrors the thermal receipt footer in components/pos/receipt.tsx.
export const SHOP_ADDRESS_LINES = ["Rosslyn Riviera Mall, Annex 2, Shop RLM 48", "Limuru Road, Nairobi"] as const;
export const SHOP_PHONE = "+254 791 004 004";
export const SHOP_WEBSITE = "pedigreeleather.co.ke";

export function paymentMethodLabel(method: "cash" | "mpesa" | "card"): string {
  return method === "mpesa" ? "M-Pesa" : method === "card" ? "Card" : "Cash";
}
