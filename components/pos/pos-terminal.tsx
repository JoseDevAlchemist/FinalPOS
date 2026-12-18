"use client";

import {
  Minus,
  Plus,
  ScanBarcode,
  Search,
  ShoppingBag,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";


import { useRouter } from "next/navigation";
import { ReturnDialog } from "@/components/pos/return-dialog";
import { DocumentDialog } from "@/components/digital/document-dialog";
import { CheckoutDialog } from "@/components/pos/checkout-dialog";
import { ProductVisual } from "@/components/pos/product-visual";
import { ReceiptModal } from "@/components/receipts/receipt-modal";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { CustomerDisplayControl } from "@/components/hardware/customer-display-control";
import { useCustomerDisplay } from "@/hooks/use-customer-display";
import { flashLed8, setLed8Base, type Led8Lamp } from "@/lib/customer-display-led8";
import { useBarcodeScanner } from "@/hooks/use-barcode-scanner";
import { formatKes, priceAfterDiscount } from "@/lib/currency";
import { createSaleAction } from "@/lib/sales/actions";
import { availableVariantStock, buildCartItems, cartLineKey, selectedProductColor, type CartLine } from "@/lib/sales/cart";
import {
  colorPrimaryImage,
  categoryLabel,
  PRODUCT_CATEGORIES,
  type CatalogueProduct,
} from "@/lib/products/types";
import type { SaleRecord } from "@/lib/validation/sales";

/** How long the numeric LED shows an item's unit price, and the change due. */
const ITEM_PRICE_MS = 2_000;
const CHANGE_MS = 10_000;

export function PosTerminal({ products, cardEnabled }: { products: CatalogueProduct[]; cardEnabled: boolean }) {
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [selectedColors, setSelectedColors] = useState<Record<string, string>>({});
  const [selectedSizes, setSelectedSizes] = useState<Record<string, string>>({});
  const [category, setCategory] = useState("all");
  const attempt = useRef<{ uuid: string; payload: string } | null>(null);
  const busy = useRef(false);
  const [, startTransition] = useTransition();
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [cashTendered, setCashTendered] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<SaleRecord | null>(null);
  const toast = useToast();
  const router = useRouter();
  const [paymentLocked, setPaymentLocked] = useState(false);
  function finishMpesa(sale: SaleRecord) {
    setCheckoutOpen(false); setCart([]); setCashTendered(""); setPaymentLocked(false); setReceipt(sale);
    router.refresh();
  }

  const byId = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  );

  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return products.filter(
      (product) =>
        (category === "all" || product.category === category) &&
        (!term || product.name.toLocaleLowerCase().includes(term) ||
        !!product.barcode?.toLocaleLowerCase().includes(term)),
    );
  }, [products, search, category]);

  const subtotal = cart.reduce((total, line) => {
    const product = byId.get(line.productId);
    if (!product) return total;
    return (
      total +
      priceAfterDiscount(product.basePrice, product.discountPercent) *
        line.quantity
    );
  }, 0);

  const total = subtotal;
  // Text VFD: always the running total, as before.
  const { paint } = useCustomerDisplay();
  useEffect(() => { paint(total); }, [total, paint]);

  /* Numeric LED: what it rests on between flashes. Idle (0, lamps off) with
     an empty cart; the cash received while the cashier types it; otherwise
     the total (including throughout M-Pesa and card payments). Writes are
     dropped while no LED display is connected. */
  const [payMethod, setPayMethod] = useState<"cash" | "mpesa" | "card">("cash");
  const tenderedKes = /^\d+$/.test(cashTendered) ? Number(cashTendered) : null;
  const ledBase: { kes: number; lamp: Led8Lamp } = cart.length === 0 && !paymentLocked
    ? { kes: 0, lamp: "off" }
    : checkoutOpen && payMethod === "cash" && tenderedKes !== null
      ? { kes: tenderedKes, lamp: "received" }
      : { kes: total, lamp: "total" };
  useEffect(() => { setLed8Base(ledBase.kes, ledBase.lamp); }, [ledBase.kes, ledBase.lamp]);

  function addToCart(product: CatalogueProduct, quantity = 1) {
    if (paymentLocked) { toast.error("Payment unresolved", "Reopen checkout to resolve the existing payment before changing this cart."); return; }
    const color = selectedProductColor(product, selectedColors[product.id]);
    if (!color) return;
    const sizeId = product.stockTrackingMode === "size" ? selectedSizes[color.id] : undefined;
    if (product.stockTrackingMode === "size" && !sizeId) {
      toast.error("Choose a size", `Select a size for ${product.name}.`);
      return;
    }
    const stock = availableVariantStock(product, color, sizeId);
    if (stock <= 0) {
      toast.error("Out of stock", "Select a variant with available stock.");
      return;
    }
    const newLine = { productId: product.id, colorId: color.id, sizeId, quantity };
    const key = cartLineKey(newLine);
    const existing = cart.find((line) => cartLineKey(line) === key);
    if ((existing?.quantity ?? 0) + quantity > stock) {
      toast.error("Not enough stock", `${product.name} (${color.name}) has ${stock} available.`);
      return;
    }
    setCart((current) => {
      const line = current.find((entry) => cartLineKey(entry) === key);
      if (!line) return [...current, newLine];
      return current.map((entry) =>
        cartLineKey(entry) === key
          ? { ...entry, quantity: Math.min(stock, entry.quantity + quantity) }
          : entry,
      );
    });
    flashLed8(priceAfterDiscount(product.basePrice, product.discountPercent), "price", ITEM_PRICE_MS);
    toast.success("Added to cart", `${product.name} · ${color.name}`);
  }

  function setQuantity(line: CartLine, quantity: number) {
    const key = cartLineKey(line);
    if (paymentLocked) return;
    if (quantity <= 0) {
      setCart((current) => current.filter((entry) => cartLineKey(entry) !== key));
      return;
    }
    const product = byId.get(line.productId);
    const color = product?.colors.find((entry) => entry.id === line.colorId);
    if (!product || !color) return;
    const stock = availableVariantStock(product, color, line.sizeId);
    if (quantity > stock) {
      toast.error("Not enough stock", `${product.name} (${color.name}) has ${stock} available.`);
      return;
    }
    setCart((current) => current.map((line) =>
      cartLineKey(line) === key ? { ...line, quantity } : line,
    ));
    flashLed8(priceAfterDiscount(product.basePrice, product.discountPercent), "price", ITEM_PRICE_MS);
  }

  function handleScan(code: string) {
    const product = products.find((entry) => entry.barcode === code);
    if (!product) {
      toast.error("Barcode not found", `No loaded product uses ${code}.`);
      return;
    }
    if (product.stockTrackingMode === "size") {
      setCategory("all");
      setSearch(code);
      toast.success("Product found", "Select the colour and size to add it.");
      return;
    }
    addToCart(product);
  }

  useBarcodeScanner({ onScan: handleScan, minLength: 3, paused: checkoutOpen || !!receipt || returnOpen || quoteOpen });

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const term = search.trim();
    if (!term) return;

    const exact = products.find((product) => product.barcode === term)
      ?? products.find((product) => product.name.toLocaleLowerCase() === term.toLocaleLowerCase());

    if (exact) {
      if (exact.stockTrackingMode === "size") { setCategory("all"); return; }
      addToCart(exact);
      setSearch("");
      return;
    }

  }

  async function completeSale() {
    if (paymentLocked) { toast.error("Payment unresolved", "Resolve M-Pesa before charging cash."); return; }
    if (busy.current || cart.length === 0) return;
    const tendered = Number(cashTendered);
    if (!Number.isSafeInteger(tendered) || tendered < total) {
      toast.error("Insufficient cash", "Enter a whole KES amount covering the total.");
      return;
    }
    let cartItems: ReturnType<typeof buildCartItems>;
    try {
      cartItems = buildCartItems(cart, byId);
    } catch (error) {
      toast.error("Stock changed", error instanceof Error ? error.message : "Review the selected colours and quantities.");
      return;
    }
    const details = {
      payment_method: "cash",
      cash_tendered: tendered,
      total_kes: total,
      cart_items: cartItems,
    };
    const fingerprint = JSON.stringify(details);
    if (attempt.current && attempt.current.payload !== fingerprint) {
      toast.error("Checkout awaiting confirmation", "Retry the original cart and tendered amount before changing this sale.");
      return;
    }
    attempt.current ??= { uuid: crypto.randomUUID(), payload: fingerprint };
    busy.current = true;
    setSubmitting(true);
    try {
      const result = await createSaleAction({ ...details, client_uuid: attempt.current.uuid });
      if (!result.ok) {
        if (result.code === "rejected") attempt.current = null;
        toast.error("Sale failed", result.error);
        return;
      }
      attempt.current = null;
      // The change holds for 10 s; the emptied cart then returns it to idle.
      flashLed8(tendered - total, "change", CHANGE_MS);
      setCheckoutOpen(false);
      setCart([]);
      setCashTendered("");
      setReceipt(result.data);
      toast.success("Sale completed", `Receipt ${result.data.id.slice(0, 8).toUpperCase()}`);
    } catch {
      toast.error("Confirmation unavailable", "Retry with the same cart and cash amount to safely check this sale.");
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }


  const itemCount = cart.reduce((totalItems, line) => totalItems + line.quantity, 0);

  // Leaving phone width with the sheet open would strand it over the sidebar.
  useEffect(() => {
    if (!cartOpen) return;
    const wide = window.matchMedia("(min-width: 64rem)");
    const close = () => { if (wide.matches) setCartOpen(false); };
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, [cartOpen]);

  /* The cart's lines and summary, shown in the desktop sidebar and, below lg,
     in the bottom sheet. Only one is ever on screen. */
  const lockedNote = paymentLocked
    ? <p role="status" className="mt-3 text-sm text-muted">A payment is awaiting confirmation. Open Resolve payment to check its status.</p>
    : null;
  const cartLines = cart.length === 0 ? (
    <p className="mt-4 rounded-xl border border-dashed border-border p-4 text-sm leading-6 text-muted">
      Scan a barcode or add a product to start a sale.
    </p>
  ) : (
    <ul className="mt-4 flex flex-col gap-3">
      {cart.map((line) => {
        const product = byId.get(line.productId);
        if (!product) return null;
        const color = product.colors.find((entry) => entry.id === line.colorId);
        const size = color?.sizes.find((entry) => entry.id === line.sizeId);
        const variant = [color?.name ?? "Colour unavailable", size && `${size.system} ${size.label}`].filter(Boolean).join(" · ");
        const price = priceAfterDiscount(product.basePrice, product.discountPercent);

        return (
          <li key={cartLineKey(line)} className="rounded-xl border border-border bg-background p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{product.name}</p>
                <p className="mt-0.5 text-xs text-muted">{variant} · {formatKes(price)} each</p>
              </div>
              <button
                type="button"
                onClick={() => setQuantity(line, 0)}
                aria-label={`Remove ${product.name} — ${variant}`}
                className="shrink-0 rounded-md p-1 text-muted transition-colors hover:bg-danger-soft hover:text-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent pointer-coarse:grid pointer-coarse:size-11 pointer-coarse:place-items-center"
              >
                <Trash2 aria-hidden="true" className="size-4" />
              </button>
            </div>

            <div className="mt-3 flex items-center justify-between gap-2">
              <div className="inline-flex items-center rounded-lg border border-border bg-card">
                <button
                  type="button"
                  onClick={() => setQuantity(line, line.quantity - 1)}
                  aria-label={`Decrease ${product.name} — ${variant}`}
                  className="grid size-8 place-items-center text-muted transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent pointer-coarse:size-11"
                >
                  <Minus aria-hidden="true" className="size-4" />
                </button>
                <span className="w-8 text-center text-sm font-semibold text-foreground tabular-nums">
                  {line.quantity}
                </span>
                <button
                  type="button"
                  onClick={() => setQuantity(line, line.quantity + 1)}
                  aria-label={`Increase ${product.name} — ${variant}`}
                  className="grid size-8 place-items-center text-muted transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent pointer-coarse:size-11"
                >
                  <Plus aria-hidden="true" className="size-4" />
                </button>
              </div>
              <p className="text-sm font-semibold text-foreground">
                {formatKes(price * line.quantity)}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );

  const cartSummary = (
    <>
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold text-muted">Subtotal</span>
        <span className="text-xl font-semibold text-foreground">{formatKes(subtotal)}</span>
      </div>
      <div className="mt-2 flex justify-between font-semibold text-foreground"><span>Total</span><span>{formatKes(total)}</span></div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={submitting || paymentLocked} onClick={() => { setCartOpen(false); setReturnOpen(true); }} className="h-10 flex-1 rounded-lg border border-border px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 pointer-coarse:h-11">Return</button>
        <button type="button" disabled={!cart.length || submitting || paymentLocked} onClick={() => { setCartOpen(false); setQuoteOpen(true); }} className="h-10 flex-1 rounded-lg border border-primary px-3 text-sm font-semibold text-primary focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 pointer-coarse:h-11">Create Quote</button>
      </div>
      <button
        type="button"
        disabled={cart.length === 0 && !paymentLocked}
        onClick={() => { setCartOpen(false); setCheckoutOpen(true); }}
        className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-cream transition-colors hover:bg-primary-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60 pointer-coarse:h-12"
      >
        {paymentLocked ? "Resolve payment" : `Charge ${formatKes(total)}`}
      </button>
    </>
  );

  return (
    // Below lg the cart lives in a bottom bar and sheet; the bottom padding
    // keeps the last products clear of that bar and the home indicator.
    <div className="grid gap-4 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:grid-cols-[minmax(0,1fr)_360px] lg:pb-0">
      <section className="flex min-w-0 flex-col gap-4">
        <div className="z-20 rounded-2xl border border-border bg-card p-3 shadow-card max-lg:sticky max-lg:top-[env(safe-area-inset-top)] sm:p-4">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <CustomerDisplayControl />
            <div className="relative min-w-0 flex-1">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
              />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                form="pos-search-form"
                placeholder="Search by product name or code"
                aria-label="Search by product name or code"
                className="h-11 w-full rounded-lg border border-border bg-background pr-3 pl-9 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            </div>

            <button
              type="submit"
              form="pos-search-form"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-cream transition-colors hover:bg-primary-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <Search aria-hidden="true" className="size-4" />
              Find
            </button>
          </div>

          <form id="pos-search-form" onSubmit={submitSearch} />

          <div className="mt-3 hidden items-center gap-2 text-xs font-semibold text-muted sm:flex">
            <ScanBarcode aria-hidden="true" className="size-4" />
            Scanner ready — scan anywhere outside the search field.
          </div>
        </div>

        <div className="flex gap-2 max-lg:-my-1 max-lg:overflow-x-auto max-lg:scrollbar-none max-lg:p-1" aria-label="Product categories">
          {[["all", "All products"], ...PRODUCT_CATEGORIES.map((entry) => [entry, categoryLabel(entry)])].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={category === value}
              onClick={() => setCategory(value)}
              className="shrink-0 rounded-full border border-border bg-card px-4 py-2 text-sm whitespace-nowrap text-foreground pointer-coarse:min-h-11 aria-pressed:bg-primary aria-pressed:text-cream focus-visible:outline-2 focus-visible:outline-accent">
              {label}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-8 text-center shadow-card">
            <h2 className="font-serif text-xl font-semibold text-foreground">
              No matching products
            </h2>
            <p className="mt-2 text-sm text-muted">
              Check the spelling, or clear the search to see the full catalogue.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-3">
            {filtered.map((product) => {
              const selectedColor = selectedProductColor(product, selectedColors[product.id]);
              const sized = product.stockTrackingMode === "size";
              const sizeId = sized && selectedColor ? selectedSizes[selectedColor.id] : undefined;
              const stock = selectedColor ? availableVariantStock(product, selectedColor, sizeId) : 0;
              const image = colorPrimaryImage(selectedColor);
              const price = priceAfterDiscount(product.basePrice, product.discountPercent);

              return (
                <article
                  key={product.id}
                  className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-card p-3 shadow-card sm:gap-3 sm:p-4"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:gap-3">
                    <ProductVisual name={product.name} colorName={selectedColor?.name}
                      colorHex={selectedColor?.hex} imageUrl={image} className="size-16 sm:size-20" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="truncate font-semibold text-foreground">
                          {product.name}
                        </h2>
                        <span className="rounded-full bg-well px-2 py-0.5 text-[0.6rem] font-semibold tracking-wide text-muted uppercase max-sm:hidden">
                          {product.category}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-foreground">
                        {formatKes(price)}
                      </p>
                      {product.discountPercent > 0 ? (
                        <p className="text-xs text-muted">
                          {product.discountPercent}% off{" "}
                          <span className="line-through">{formatKes(product.basePrice)}</span>
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <fieldset className="flex flex-wrap items-center gap-1">
                      <legend className="sr-only">{product.name} colour</legend>
                      {product.colors.map((color) => (
                        <label key={color.id} title={`${color.name}: ${color.stockQuantity} in stock`}
                          className="grid size-9 cursor-pointer place-items-center">
                          <input
                            type="radio"
                            name={`colour-${product.id}`}
                            value={color.id}
                            checked={selectedColor?.id === color.id}
                            onChange={() => setSelectedColors((current) => ({ ...current, [product.id]: color.id }))}
                            aria-label={`${color.name} (${color.stockQuantity} in stock)`}
                            className="peer sr-only"
                          />
                          <span aria-hidden="true"
                            className="size-5 rounded-full border border-border shadow-sm ring-1 ring-black/10 peer-checked:ring-2 peer-checked:ring-primary peer-checked:ring-offset-2 peer-checked:ring-offset-card peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-accent"
                            style={{ backgroundColor: color.hex }}
                          />
                        </label>
                      ))}
                    </fieldset>
                    <span
                      className={`ml-auto text-xs font-semibold ${stock > 0 ? "text-muted" : "text-danger"}`}
                    >
                      {selectedColor ? `${selectedColor.name} · ${sized && !sizeId ? "Choose a size" : stock > 0 ? `${stock} in stock` : "Out of stock"}` : "No colours available"}
                    </span>
                  </div>

                  {sized && selectedColor ? (
                    <select aria-label={`${product.name} size`} value={sizeId ?? ""}
                      onChange={(event) => {
                        const value = event.target.value;
                        setSelectedSizes((current) => ({ ...current, [selectedColor.id]: value }));
                      }}
                      className="h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-accent sm:h-10">
                      <option value="">Choose a size</option>
                      {selectedColor.sizes.filter((size) => !size.archived).map((size) => (
                        <option key={size.id} value={size.id}>{size.system} {size.label} · {size.stockQuantity} in stock</option>
                      ))}
                    </select>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => addToCart(product)}
                    disabled={stock <= 0 || paymentLocked}
                    className="mt-auto inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-primary px-2 text-sm sm:h-10 sm:px-4 font-semibold text-cream transition-colors hover:bg-primary-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Plus aria-hidden="true" className="size-4" />
                    Add to cart
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <aside className="hidden h-fit rounded-2xl border border-border bg-card p-4 shadow-card lg:sticky lg:top-4 lg:block">
        <div className="flex items-center gap-2">
          <ShoppingBag aria-hidden="true" className="size-5 text-primary" />
          <h2 className="font-serif text-xl font-semibold text-foreground">Cart</h2>
          <span className="ml-auto rounded-full bg-well px-2 py-0.5 text-xs font-semibold text-muted">
            {itemCount} items
          </span>
        </div>
        {cartLines}
        {lockedNote}
        <div className="mt-4 border-t border-border pt-4">{cartSummary}</div>
      </aside>

      <div data-cart-bar className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-overlay lg:hidden print:hidden">
        <div className="mx-auto flex max-w-7xl items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-muted">
              {itemCount} {itemCount === 1 ? "item" : "items"}
              {paymentLocked ? " · payment awaiting confirmation" : ""}
            </p>
            <p className="text-lg font-semibold text-foreground tabular-nums">{formatKes(total)}</p>
          </div>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setCartOpen(true)}
            className="inline-flex h-12 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-cream hover:bg-primary-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <ShoppingBag aria-hidden="true" className="size-4" />
            View cart
          </button>
        </div>
      </div>

      {cartOpen ? (
        <Sheet open onClose={() => setCartOpen(false)} closeLabel="Close cart"
          title={<>Cart <span className="ml-1 align-middle font-sans text-sm font-semibold text-muted">{itemCount} {itemCount === 1 ? "item" : "items"}</span></>}
          footer={cartSummary}>
          <div className="-mt-4">{cartLines}{lockedNote}</div>
        </Sheet>
      ) : null}

      <CheckoutDialog cardEnabled={cardEnabled} open={checkoutOpen} total={total} subtotal={subtotal}
        cashTendered={cashTendered} onCashChange={setCashTendered} submitting={submitting}
        onCashConfirm={() => startTransition(() => { void completeSale(); })}
        onClose={() => setCheckoutOpen(false)} getCartItems={() => buildCartItems(cart, byId)}
        onPaymentLockChange={setPaymentLocked} onComplete={finishMpesa} onMethodChange={setPayMethod} />

      {returnOpen ? <ReturnDialog onClose={() => setReturnOpen(false)} /> : null}
      {quoteOpen ? <DocumentDialog kind="quotation" items={cart.map((line) => ({ product_id: line.productId, color_id: line.colorId, size_id: line.sizeId, quantity: line.quantity }))} onClose={() => setQuoteOpen(false)} /> : null}
      {receipt ? <ReceiptModal sale={receipt} onClose={() => setReceipt(null)} /> : null}
    </div>
  );
}
