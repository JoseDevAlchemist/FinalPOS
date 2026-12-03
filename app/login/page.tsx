import type { Metadata } from "next";

import { BrandPanel } from "@/components/auth/brand-panel";
import { PinKeypad } from "@/components/auth/pin-keypad";
import { BrandMark } from "@/components/brand-mark";

export const metadata: Metadata = {
  title: "Pedigree Point of Sale",
};

export default function LoginPage() {
  return (
    <main className="grid min-h-svh flex-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <BrandPanel />

      <section className="flex flex-col bg-background px-6 py-10 sm:px-10 lg:px-12">
        <div className="flex items-center justify-center lg:hidden">
          <BrandMark size={52} tagline />
        </div>
        <div className="flex flex-1 items-center justify-center py-8">
          <PinKeypad />
        </div>
      </section>
    </main>
  );
}
