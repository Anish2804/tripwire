"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { WalletButton } from "./wallet";
import { ThemeToggle } from "./ThemeToggle";

const LINKS = [["/trade", "Trade"], ["/positions", "Positions"], ["/guard", "Autopilot"], ["/proof", "Proof"]] as const;

export function Nav() {
  const path = usePathname();
  return (
    <header className="border-b border-line bg-paper">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/trade" className="text-lg font-bold text-ink no-underline">Tripwire</Link>
        <nav className="flex gap-4 text-sm font-semibold">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} aria-current={path?.startsWith(href) ? "page" : undefined} className={path?.startsWith(href) ? "text-ink underline" : "text-sub"}>{label}</Link>
          ))}
        </nav>
        <span className="pill border-ink bg-ink text-paper">DEVNET · TEST USDC</span>
        <div className="ml-auto flex items-center gap-2"><ThemeToggle /><WalletButton /></div>
      </div>
    </header>
  );
}
