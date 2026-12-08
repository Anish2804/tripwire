import Link from "next/link";

export const metadata = { title: "Page not found" }; // the root template adds " · Tripwire"

export default function NotFound() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <p className="text-sub">There is nothing at this address. If you followed a link to a position, check that the address is complete: position pages live at <code>/positions/&lt;position address&gt;</code>.</p>
      <div className="flex flex-wrap gap-3">
        <Link href="/" className="btn-primary no-underline hover:no-underline">Home</Link>
        <Link href="/trade" className="btn-ghost no-underline hover:no-underline">Trade on devnet</Link>
        <Link href="/proof" className="btn-ghost no-underline hover:no-underline">Proof</Link>
      </div>
    </div>
  );
}
