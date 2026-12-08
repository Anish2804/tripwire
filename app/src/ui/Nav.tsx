"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { WalletButton } from "./wallet";
import { ThemeToggle } from "./ThemeToggle";

const LINKS = [["/trade", "Trade"], ["/positions", "Positions"], ["/guard", "Autopilot"], ["/proof", "Proof"]] as const;

/** The brand mark: the same drawing as app/icon.svg, inline (about 300 bytes, no request). */
function Mark() {
  return (
    <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true" className="shrink-0">
      <rect width="32" height="32" rx="7" fill="#1c1b19" />
      <path d="M5 21h22" stroke="#4ac98c" strokeWidth="2.2" strokeDasharray="3 2.2" />
      <path d="M5 10l6 3 4-2 4 10 3-6 5 1" fill="none" stroke="#fffefb" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx="19" cy="21" r="2.4" fill="#4ac98c" />
    </svg>
  );
}

export function Nav() {
  const path = usePathname();
  const links = LINKS.map(([href, label]) => {
    const on = path?.startsWith(href);
    return (
      <Link key={href} href={href} aria-current={on ? "page" : undefined}
        className={`whitespace-nowrap rounded-md px-2.5 py-1.5 no-underline hover:no-underline ${on ? "bg-wash text-ink" : "text-sub hover:text-ink"}`}><span className="uline pb-0.5" aria-current={on ? "page" : undefined}>{label}</span></Link>
    );
  });
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-paper">
      <div className="mx-auto flex max-w-5xl items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-4">
        <Link href="/" className="flex items-center gap-2 text-lg font-bold tracking-tight text-ink no-underline hover:no-underline" aria-label="Tripwire home">
          <Mark /><span className="max-[359px]:hidden">Tripwire</span>
        </Link>
        <nav className="hidden gap-1 text-sm font-semibold md:flex" aria-label="Main">{links}</nav>
        <span className="pill hidden border-ink bg-ink text-paper sm:inline-flex">DEVNET · TEST USDC</span>
        <span className="pill border-ink bg-ink text-paper sm:hidden">DEVNET</span>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2"><ThemeToggle /><WalletButton /></div>
      </div>
      {/* phones: one scrollable row under the bar instead of three wrapped rows */}
      <nav className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-3 pb-2 text-sm font-semibold md:hidden" aria-label="Main (mobile)">{links}</nav>
    </header>
  );
}
