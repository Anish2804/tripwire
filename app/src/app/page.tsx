// Landing page: a Server Component (no page JavaScript; the header's wallet button is the only client island).
// The numbers strip is real devnet data read on the server, regenerated at most once a minute (ISR), labelled LIVE
// or SNAPSHOT with its time, and left out entirely if nothing can be read.
import Link from "next/link";
import { getInputs } from "@server/cache";
import { buildMarkets } from "@server/markets";
import { Disclaimer } from "@ui/bits";
import dep from "../../../deployments/devnet.json";

export const revalidate = 60;

const STEPS = [
  ["Pick a level", "Choose a SOL/USD price and an expiry: 1 hour, Sleep 8h, 24 hours or 7 days."],
  ["Pay a small premium", "Levels far from the price cost little; close ones cost a lot. The program prices it with its own integer math against the on-chain Pyth price."],
  ["Get paid if it touches", "If a Pyth price inside your window reaches the level, anyone can trigger it and you claim the fixed payout."],
] as const;

async function readStrip() {
  try {
    const { inputs } = await getInputs();
    const m = buildMarkets(inputs);
    return { m, asOf: new Date().toISOString().slice(11, 16) };
  } catch {
    return null; // nothing readable: the strip is not shown
  }
}

export default async function Home() {
  const strip = await readStrip();
  const m = strip?.m;
  return (
    <div className="space-y-6">
      <Disclaimer />
      <section className="space-y-3 pt-2">
        <h1 className="text-3xl font-bold leading-tight sm:text-4xl">A fixed USDC payout if SOL wicks to your level.</h1>
        <p className="max-w-2xl text-sub">
          Tripwire sells one-touch protection on SOL/USD, priced and settled by a Solana program against the Pyth price.
          It is for perp traders who fear a wick-out: it compensates after the touch; it does not stop liquidation.
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <Link href="/trade" className="btn-primary no-underline hover:no-underline">Try it on devnet</Link>
          <Link href="/proof#whats-real" className="btn-ghost no-underline hover:no-underline">What&apos;s real</Link>
        </div>
      </section>

      <ol className="grid gap-3 sm:grid-cols-3" aria-label="How it works">
        {STEPS.map(([t, d], i) => (
          <li key={t} className="card">
            <div className="label">Step {i + 1}</div>
            <div className="mt-1 font-bold">{t}</div>
            <p className="mt-1 text-sm text-sub">{d}</p>
          </li>
        ))}
      </ol>

      {m ? (
        <section className="card" aria-label="Live devnet numbers">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-sub">
            <span className={`pill ${m.mode === "LIVE" ? "border-sub text-sub" : "border-warn bg-warnbg text-warn"}`}>{m.mode === "LIVE" ? "LIVE DATA" : "SNAPSHOT DATA"}</span>
            <span>Devnet · read {strip!.asOf} UTC{m.mode === "SNAPSHOT" ? " (devnet unreachable: saved snapshot)" : ""} · refreshed at most once a minute</span>
          </div>
          <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
            <div><dt className="label">SOL/USD (Pyth)</dt><dd className="text-lg font-semibold num">{m.oracle.spot.display.replace(/(\.\d{2})\d+$/, "$1")}</dd></div>
            <div><dt className="label">Buying</dt><dd className={`text-lg font-semibold ${m.breaker.state === "LIVE" ? "text-up" : "text-warn"}`}>{m.breaker.state === "LIVE" ? "Open" : "Paused"}</dd></div>
            <div><dt className="label">Vault</dt><dd className="text-lg font-semibold num">{m.vault.balance.display.replace(/(\.\d{2})\d+ /, "$1 ")}</dd></div>
            <div><dt className="label">Active shields</dt><dd className="text-lg font-semibold num">{m.vault.active_shields}</dd></div>
          </dl>
        </section>
      ) : null}

      <section className="card space-y-2 text-sm">
        <h2 className="font-bold">Check it yourself</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li><Link href={`/positions/${dep.autopilot_demo.position}`}>A shield that paid out</Link>, read live from devnet: buy, Pyth evidence inside the window, trigger and claim (project test wallet, not a user).</li>
          <li><Link href="/proof">Proof</Link>: real signatures, refused attacks, live invariants and test counts.</li>
          <li>Devnet only. TEST USDC has no value. Unaudited.</li>
        </ul>
      </section>
    </div>
  );
}
