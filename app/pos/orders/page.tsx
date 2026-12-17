import { OrdersBoard } from "@/components/orders/orders-board";
import { requireStaff } from "@/lib/auth/session";
import { listWebOrders } from "@/lib/orders/queries";

export default async function OrdersPage() {
  const staff = await requireStaff();

  let initial: Awaited<ReturnType<typeof listWebOrders>> | null = null;
  try {
    initial = await listWebOrders();
  } catch {
    initial = null;
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6">
      <header>
        <p className="text-[0.65rem] font-semibold tracking-[0.22em] text-muted uppercase">Website</p>
        <h1 className="mt-2 font-serif text-3xl font-semibold tracking-tight text-foreground">Orders</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          Prepare paid website orders and move them on as they are packed, collected or delivered.
          The list updates by itself when an order arrives or changes.
        </p>
      </header>

      {initial ? (
        <OrdersBoard initialOrders={initial.orders} initialSkipped={initial.skipped} role={staff.role} />
      ) : (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger-soft p-6 text-sm text-foreground">
          Could not load website orders. Check your connection and reload the page.
        </p>
      )}
    </div>
  );
}
