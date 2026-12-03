"use client";

import { Printer } from "lucide-react";
import { useState } from "react";

import { formatKes } from "@/lib/currency";

export function BarcodeLabel({
  barcode,
  colors,
  price,
}: {
  barcode: string;
  colors: { id: string; name: string }[];
  price: number;
}) {
  const [colorId, setColorId] = useState(colors[0]?.id ?? "");
  const [customColor, setCustomColor] = useState("");
  const [material, setMaterial] = useState("");
  const color = colors.find((entry) => entry.id === colorId)?.name ?? customColor.trim();
  const details = [
    ["Product Code", barcode],
    ["Material", material.trim()],
    ["Colour", color],
    ["Price", formatKes(price)],
  ];
  const inputClass = "rounded-lg border border-border bg-background px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (material.trim() && color.trim()) window.print();
      }}
    >
      <div className="no-print flex flex-col gap-4">
        <label className="grid gap-2 text-sm font-semibold">
          Material
          <input required maxLength={48} value={material} onChange={(event) => setMaterial(event.target.value)} className={inputClass} />
        </label>
        <label className="grid gap-2 text-sm font-semibold">
          Colour
          {colors.length > 0 ? (
            <select value={colorId} onChange={(event) => setColorId(event.target.value)} className={inputClass}>
              {colors.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
          ) : (
            <input required maxLength={48} value={customColor} onChange={(event) => setCustomColor(event.target.value)} className={inputClass} />
          )}
        </label>
      </div>

      <dl className="product-label bg-white text-charcoal shadow-card print:shadow-none">
        {details.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[0.9in_1fr] gap-x-1">
            <dt className="font-semibold">{label}</dt>
            <dd className="wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="no-print flex flex-col items-start gap-2">
        <button
          type="submit"
          disabled={!material.trim() || !color.trim()}
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        >
          <Printer aria-hidden="true" className="size-4" />
          Print Label
        </button>
        <p className="text-sm text-muted">
          Prints in the first position on Avery 5160 US Letter stock. Use Actual Size (100%) and turn off headers and footers.
        </p>
      </div>
    </form>
  );
}
