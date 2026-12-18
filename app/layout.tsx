import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Manrope } from "next/font/google";

import { ToastProvider } from "@/components/ui/toast";

import "./globals.css";

const cormorant = Cormorant_Garamond({
  variable: "--font-cormorant",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  applicationName: "Pedigree POS",
  title: {
    default: "Pedigree POS",
    template: "%s · Pedigree POS",
  },
  description:
    "Online-first point of sale and retail management for Pedigree Leather.",
  formatDetection: {
    telephone: false,
    email: false,
    address: false,
  },
};

export const viewport: Viewport = {
  themeColor: "#5d4037",
  width: "device-width",
  initialScale: 1,
  // Lets the till's bottom bar sit behind the iPhone home indicator; the bar
  // pads itself with env(safe-area-inset-bottom). Field zoom is prevented by
  // 16px inputs in globals.css, not by maximumScale, so pinch zoom still works.
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${manrope.variable} ${cormorant.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background font-sans text-foreground">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
