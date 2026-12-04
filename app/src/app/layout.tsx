import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Tripwire (devnet)", description: "Fixed-payout touch protection on SOL/USD. Devnet, TEST USDC." };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="banner">DEVNET · TEST USDC (no value)</div>
        {children}
      </body>
    </html>
  );
}
