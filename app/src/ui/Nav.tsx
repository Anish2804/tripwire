"use client";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";

// client-only: the wallet button reads browser wallets
const WalletMultiButton = dynamic(() => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton), { ssr: false });

const LINKS = [["/trade", "Trade"], ["/positions", "Positions"], ["/guard", "Autopilot"], ["/proof", "Proof"]] as const;

export function Nav() {
  const path = usePathname();
  return (
    <header className="border-b border-line bg-paper">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/trade" className="text-lg font-bold text-ink no-underline">Tripwire</Link>
        <nav className="flex gap-4 text-sm font-semibold">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} className={path?.startsWith(href) ? "text-ink underline" : "text-sub"}>{label}</Link>
          ))}
        </nav>
        <span className="pill border-ink bg-ink text-white">DEVNET · TEST USDC</span>
        <div className="ml-auto"><WalletMultiButton style={{ height: 36, fontSize: 14, background: "#0b1220" }} /></div>
      </div>
    </header>
  );
}
