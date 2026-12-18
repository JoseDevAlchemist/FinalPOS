import { requireManager } from "@/lib/auth/session";
import { listStockMovements } from "@/lib/management/queries";
import { formatEatDateTime } from "@/lib/time";
import Link from "next/link";

export default async function InventoryPage() {
  await requireManager();
  const movements = await listStockMovements();
  return <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-10">
    <header><p className="text-xs font-semibold tracking-widest text-muted uppercase">Inventory</p><h1 className="mt-2 font-serif text-3xl font-semibold">Stock history</h1><p className="mt-2 text-sm text-muted">Latest 100 movements, including sales, opening stock and manager adjustments. Times are East Africa Time.</p></header>
    <Link href="/manager/products" className="inline-block rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-cream">Adjust stock in Products</Link>
    {movements === null ? (
      <div className="rounded-2xl border border-border bg-card p-4 sm:p-6">
        <h2 className="font-semibold">Stock history could not load</h2>
        <p className="mt-2 text-sm text-muted">Reload this page to try again. If the problem continues, contact your POS administrator.</p>
        <a href="/manager/inventory" className="mt-4 inline-block text-sm font-semibold underline">Reload stock history</a>
      </div>
    ) : <>
    {/* Below md each movement is a card; the table needs ~900px. */}
    <ul className="divide-y divide-border rounded-2xl border border-border bg-card shadow-card md:hidden">
      {movements.map((row) => <li key={row.id} className="flex flex-col gap-1 p-4 text-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {row.products ? <Link href={`/manager/products/${row.product_id}`} className="font-semibold underline-offset-4 hover:underline">{row.products.name}</Link> : <span className="font-semibold">Product unavailable</span>}
            <p className="text-muted">{row.product_colors?.color_name ?? "Removed colour"}{row.size_label ? ` · ${row.size_system} ${row.size_label}` : ""}</p>
          </div>
          <p className="shrink-0 text-right"><span className="block text-base font-semibold tabular-nums">{row.delta > 0 ? "+" : ""}{row.delta}</span><span className="text-xs text-muted">now {row.quantity_after}</span></p>
        </div>
        <p className="break-words">{row.reason}</p>
        <p className="text-xs text-muted">{formatEatDateTime(row.created_at)} · {row.pos_users?.name ?? "System"}</p>
      </li>)}
      {movements.length === 0 ? <li className="p-4 text-sm text-muted">No stock movements yet.</li> : null}
    </ul>
    <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-card max-md:hidden">
      <table className="w-full text-left text-sm"><thead className="bg-well text-xs text-muted uppercase"><tr>{["When", "Product / colour", "Change", "Stock after", "Reason", "Staff"].map((title) => <th key={title} scope="col" className="px-4 py-3">{title}</th>)}</tr></thead>
        <tbody className="divide-y divide-border">{movements.map((row) => <tr key={row.id}>
          <td className="whitespace-nowrap px-4 py-3">{formatEatDateTime(row.created_at)}</td>
          <td className="px-4 py-3">{row.products ? <Link href={`/manager/products/${row.product_id}`} className="font-semibold underline-offset-4 hover:underline">{row.products.name}</Link> : <span>Product unavailable</span>}<p className="text-muted">{row.product_colors?.color_name ?? "Removed colour"}{row.size_label ? ` · ${row.size_system} ${row.size_label}` : ""}</p></td>
          <td className="px-4 py-3 font-semibold">{row.delta > 0 ? "+" : ""}{row.delta}</td><td className="px-4 py-3">{row.quantity_after}</td><td className="max-w-xs break-words px-4 py-3">{row.reason}</td><td className="px-4 py-3">{row.pos_users?.name ?? "System"}</td>
        </tr>)}</tbody>
      </table>
      {movements.length === 0 ? <p className="p-4 sm:p-6 text-sm text-muted">No stock movements yet.</p> : null}
    </div>
    </>}
  </div>;
}
