import type { Metadata, Viewport } from "next";
import { INLINE_CSS } from "../generated/inline-css"; // globals.css compiled at build time (D104)
import { WalletBridge } from "@ui/wallet";
import { Nav } from "@ui/Nav";
import { DISCLAIMER } from "@ui/bits";
import dep from "../../../deployments/devnet.json";

const REPO = "https://github.com/Anish2804/tripwire";
const PROGRAM_ID = dep.program_id;

const DESCRIPTION = "A fixed USDC payout if SOL wicks to your level: one-touch protection on SOL/USD, priced and settled by a Solana program against the Pyth price. Compensates a wick-out; does not stop liquidation. Devnet, TEST USDC, unaudited.";
export const metadata: Metadata = {
  metadataBase: new URL("https://tripwire-devnet.vercel.app"),
  title: { default: "Tripwire · wick protection for SOL perp traders (devnet)", template: "%s · Tripwire" },
  description: DESCRIPTION,
  openGraph: { type: "website", siteName: "Tripwire", url: "/", title: "Tripwire · wick protection for SOL perp traders", description: DESCRIPTION },
  twitter: { card: "summary_large_image", title: "Tripwire · wick protection for SOL perp traders", description: DESCRIPTION },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// Runs before first paint: applies a saved theme choice so there is no flash of the wrong theme.
// Dark unless the visitor chose light (the toggle saves it).
const THEME_SCRIPT = `try{var t=localStorage.getItem("theme");document.documentElement.setAttribute("data-theme",t==="light"?"light":"dark")}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /><link rel="preload" href="/fonts/space-grotesk-500-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" /><style dangerouslySetInnerHTML={{ __html: INLINE_CSS }} /></head>
      <body>
        <WalletBridge>
          <Nav />
          {/* at least one screen tall: the footer starts below the fold, so data arriving above it never shifts visible content */}
          <main className="mx-auto min-h-[100svh] max-w-5xl px-4 py-6">{children}</main>
          <footer className="mx-auto max-w-5xl border-t border-line px-4 pb-10 pt-10 text-xs text-sub">
            <div className="mb-8 grid grid-cols-2 gap-6 text-sm sm:grid-cols-4">
              <div className="col-span-2 sm:col-span-1">
                <p className="font-display text-base font-medium text-ink">Tripwire</p>
                <p className="mt-2 text-xs leading-relaxed">One-touch wick protection for SOL perp traders, on Solana devnet. Shields can expire worthless.</p>
              </div>
              {([
                ["Product", [["/trade", "Trade"], ["/positions", "Positions"], ["/guard", "Autopilot"], ["/proof", "Proof"]]],
                ["Read", [[`${REPO}#readme`, "README"], [`${REPO}/blob/main/docs/DECISIONS.md`, "Decisions"], [`${REPO}/blob/main/docs/PROOFS.md`, "Deploy proofs"], ["/#submission", "Hackathon submission"]]],
                ["Source", [[REPO, "GitHub"], [`https://solscan.io/account/${PROGRAM_ID}?cluster=devnet`, "Program on Solscan"], [`${REPO}/blob/main/LICENSE`, "MIT licence"]]],
              ] as const).map(([h, links]) => (
                <div key={h}>
                  <p className="font-semibold text-ink">{h}</p>
                  <ul className="mt-2 space-y-1.5">{links.map(([href, t]) => (
                    <li key={t}><a href={href} className="uline text-sub no-underline hover:text-ink hover:no-underline" {...(href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}>{t}</a></li>
                  ))}</ul>
                </div>
              ))}
            </div>
            <p className="font-semibold text-ink">{DISCLAIMER}</p>
            <p>Pays on a Pyth SOL/USD touch, not on your venue&apos;s liquidation event (basis risk). It compensates after the touch; it does not prevent liquidation. Protection bought close to the level is expensive (one-touch odds are high). Autopilot uses the liquidation price you type in or read from your Phoenix SOL position (mainnet, read-only); the rule keeps that number and does not follow later changes on your venue. Devnet only · TEST USDC has no value · admin-funded vault · unaudited.</p>
          </footer>
        </WalletBridge>
      </body>
    </html>
  );
}
