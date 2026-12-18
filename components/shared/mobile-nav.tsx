"use client";

import { Menu } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { SignOutButton } from "@/components/auth/sign-out-button";
import { OpenOrdersLink } from "@/components/orders/open-orders-link";
import { WebOrdersStatus } from "@/components/orders/web-order-notifications";
import { Sheet } from "@/components/ui/sheet";
import { useOpenOrdersCount } from "@/hooks/use-open-orders-count";

export type MobileNavItem = { href: string; label: string } | "orders";

const linkClass =
  "flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-foreground hover:bg-primary/10 aria-[current=page]:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * Below md, the header's link row becomes this menu button and slide-in
 * panel. The open-orders count stays on the button, so a new website order
 * is visible without opening the menu.
 */
export function MobileNav({ label, items, staffName, staffRole }: {
  label: string;
  items: MobileNavItem[];
  staffName: string;
  staffRole: string;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const orders = useOpenOrdersCount();
  const showsOrders = items.includes("orders");
  const pending = showsOrders && orders ? orders : 0;
  const close = () => setOpen(false);

  return (
    <div className="md:hidden">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={pending ? `Menu, ${pending} open orders` : "Menu"}
        onClick={() => setOpen(true)}
        className="relative grid size-11 place-items-center rounded-lg border border-border bg-card text-foreground hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <Menu aria-hidden="true" className="size-5" />
        {pending ? (
          <span
            aria-hidden="true"
            className="absolute -top-1.5 -right-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs leading-5 font-semibold text-cream tabular-nums ring-2 ring-card"
          >
            {pending > 99 ? "99+" : pending}
          </span>
        ) : null}
      </button>

      {open ? (
        <Sheet open side="right" title="Menu" closeLabel="Close menu" onClose={close}
          footer={(
            <div className="flex flex-col gap-3">
              <WebOrdersStatus />
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-foreground">{staffName}</p>
                  <p className="text-[0.65rem] font-semibold tracking-[0.18em] text-muted uppercase">{staffRole}</p>
                </div>
                <SignOutButton />
              </div>
            </div>
          )}
        >
          <nav aria-label={label}>
            <ul className="flex flex-col gap-1">
              {items.map((item) => (
                <li key={item === "orders" ? "orders" : item.href}>
                  {item === "orders" ? (
                    <OpenOrdersLink
                      onNavigate={close}
                      className={`${linkClass} w-full justify-between`}
                    />
                  ) : (
                    <Link
                      href={item.href}
                      onClick={close}
                      aria-current={pathname === item.href ? "page" : undefined}
                      className={linkClass}
                    >
                      {item.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        </Sheet>
      ) : null}
    </div>
  );
}
