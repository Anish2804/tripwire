// Landing page: a Server Component (no page JavaScript; the header's wallet button is the only client island).
// Every number is read on the server from devnet (or Phoenix mainnet, read-only), regenerated at most once a minute
// (ISR), and labelled LIVE or SNAPSHOT with its time. A block whose data cannot be read is left out, never faked.
// The one worked example ("The problem, told plainly") is labelled as an example with illustrative numbers.
import Link from "next/link";
import { getInputs } from "@server/cache";
import { buildMarkets } from "@server/markets";
import { ledger } from "@server/activity";
import { phoenixSolMark } from "@server/phoenix";
import { Disclaimer } from "@ui/bits";
import { fmt6, fmt6Up, short, solscanTx } from "@shared/format";
import dep from "../../../deployments/devnet.json";
import results from "../../data/test-results.json";

export const revalidate = 60;

const REPO = "https://github.com/Anish2804/tripwire";
const opt = async <T,>(p: Promise<T>): Promise<T | null> => { try { return await p; } catch { return null; } };

async function load() {
  const [inputs, led, phx] = await Promise.all([opt(getInputs()), opt(ledger()), opt(phoenixSolMark())]);
  return { m: inputs ? buildMarkets(inputs.inputs) : null, led, phx, readAt: new Date().toISOString().slice(11, 16) };
}

function Tx({ sig, label }: { sig: string; label?: string }) {
  return <a href={solscanTx(sig)} className="num" target="_blank" rel="noreferrer">{label ?? short(sig, 6)} ↗</a>;
}

function Section({ id, kicker, title, children }: { id?: string; kicker?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-4 space-y-3" aria-labelledby={id ? `${id}-h` : undefined}>
      {kicker ? <div className="label">{kicker}</div> : null}
      <h2 id={id ? `${id}-h` : undefined} className="text-xl font-bold sm:text-2xl">{title}</h2>
      {children}
    </section>
  );
}

export default async function Home() {
  const { m, led, phx, readAt } = await load();
  const live = m?.mode === "LIVE";
  const spot = m ? BigInt(m.oracle.spot.value_1e6) : null;
  const night = m?.tiers.find((t) => t.tier === "8h");
  const menu = night?.available ? night.series.filter((s) => !s.custom && s.indicative.quote) : [];
  const dataTag = m ? (
    <span className="text-xs text-sub">
      <span className={`pill mr-2 ${live ? "border-sub text-sub" : "border-warn bg-warnbg text-warn"}`}>{live ? "LIVE DATA" : "SNAPSHOT DATA"}</span>
      Devnet · read {readAt} UTC{live ? "" : " (devnet unreachable: saved snapshot)"} · refreshed at most once a minute
    </span>
  ) : null;

  // Worked example on the live price, rounded to the dollar: 10x long, liquidation about 9% below entry.
  const entry = spot !== null ? (spot / 1_000_000n) * 1_000_000n : 60_000_000n;
  const liq = (entry * 91n) / 100n;
  const paidOut = led ? led.positions.triggered + led.positions.claimed : null;
  const invHold = led ? led.invariants.filter((x) => x.holds === true).length : null;
  const invChecked = led ? led.invariants.filter((x) => x.holds !== null).length : null;
  const ad = dep.autopilot_demo;

  return (
    <div className="space-y-12">
      {/* 1. Hero */}
      <section className="space-y-4 pt-2">
        <div className="flex flex-wrap gap-2">
          <span className="pill border-sub text-sub">Solana devnet · open source (MIT)</span>
          <span className="pill border-sub text-sub">Built for the Solana Perps &amp; Prediction Markets hackathon</span>
        </div>
        <h1 className="max-w-3xl text-3xl font-bold leading-tight sm:text-5xl">A wick can take your perp. Tripwire pays you back.</h1>
        <p className="max-w-2xl text-lg text-sub">
          Pick a SOL price and an expiry, pay once. If a verified Pyth price touches that level before expiry, you claim
          a fixed USDC payout. Your worst case is the premium you paid: no margin, no funding, nothing to liquidate.
        </p>
        <Disclaimer />
        <div className="flex flex-wrap gap-3">
          <Link href="/trade" className="btn-primary no-underline hover:no-underline">Open the app</Link>
          <Link href={`/positions/${ad.position}`} className="btn-ghost no-underline hover:no-underline">See a shield that paid out</Link>
          <Link href="/proof" className="btn-ghost no-underline hover:no-underline">Check the proof</Link>
        </div>
        {m ? (
          <dl className="card grid grid-cols-2 gap-4 text-sm sm:grid-cols-4" aria-label="Live devnet numbers">
            <div><dt className="label">SOL/USD (Pyth)</dt><dd className="text-lg font-semibold num">${fmt6(spot!, 2)}</dd></div>
            <div><dt className="label">Buying</dt><dd className={`text-lg font-semibold ${m.breaker.state === "LIVE" ? "text-up" : "text-warn"}`}>{m.breaker.state === "LIVE" ? "Open" : "Paused"}</dd></div>
            <div><dt className="label">Collateral in the vault</dt><dd className="text-lg font-semibold num">{fmt6(BigInt(m.vault.balance.base_units), 0)} TEST USDC</dd></div>
            <div><dt className="label">Shields open now</dt><dd className="text-lg font-semibold num">{m.vault.active_shields}</dd></div>
            <div className="col-span-2 sm:col-span-4">{dataTag}</div>
          </dl>
        ) : null}
      </section>

      {/* 2. Live menu: the real terms a buyer gets right now */}
      {menu.length ? (
        <Section id="tonight" kicker="Live terms" title="Tonight's shields: Sleep 8h, for a 100 TEST USDC payout">
          <p className="max-w-2xl text-sm text-sub">
            Read from devnet and priced with the program&apos;s own integer formula. The cost is the most you can lose.
            Touch odds are the model&apos;s, at a fixed 80% yearly volatility: a price, not a forecast.
          </p>
          <div className="card overflow-x-auto p-0">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-left">
                <tr className="border-b border-line">
                  {["Pays if SOL", "Level", "Away from now", "Cost (max loss)", "Model touch odds", ""].map((h) => <th key={h} className="label px-4 py-2">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {menu.map((s) => (
                  <tr key={s.address} className="border-b border-line last:border-0">
                    <td className={`px-4 py-2 font-semibold ${s.kind === "Down" ? "text-down" : "text-up"}`}>{s.kind === "Down" ? "drops to" : "rises to"}</td>
                    <td className="num px-4 py-2">${fmt6(BigInt(s.strike.value_1e6), 2)}</td>
                    <td className="num px-4 py-2">{s.distance_from_spot}</td>
                    <td className="num px-4 py-2 font-semibold">{fmt6Up(BigInt(s.indicative.quote!.total.base_units), 2)} TEST USDC</td>
                    <td className="num px-4 py-2">{s.indicative.quote!.touch_probability}</td>
                    <td className="px-4 py-2">{s.indicative.buyable ? <Link href="/trade">Buy →</Link> : <span className="text-sub">not buyable now</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {dataTag}
        </Section>
      ) : null}

      {/* 3. The problem, told plainly */}
      <Section id="problem" kicker="The problem" title="Liquidations happen on wicks you never saw">
        <p className="max-w-2xl text-sm text-sub">
          A leveraged perp only needs the price to touch its liquidation level once. The price can be back a minute
          later; the position is not. Stop-losses sell at the bottom of the wick, and nobody watches the chart at 3 a.m.
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="card space-y-2 text-sm">
            <div className="label">Example · illustrative numbers, not a real trade</div>
            <ol className="space-y-2">
              <li><b>23:00</b> You are long SOL 10x at ${fmt6(entry, 0)}. Your venue would liquidate at about ${fmt6(liq, 2)}.</li>
              <li><b>23:01</b> You buy a <b>Sleep 8h</b> shield: pays if SOL drops to ${fmt6(liq, 2)} before 07:01.</li>
              <li><b>03:42</b> SOL wicks to ${fmt6(liq, 2)} for 40 seconds, then recovers.</li>
            </ol>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="card space-y-1 text-sm">
              <div className="label">Without Tripwire</div>
              <p className="font-semibold text-down">Position liquidated.</p>
              <p className="text-sub">You find out at breakfast. The price is back where it was.</p>
            </div>
            <div className="card space-y-1 text-sm">
              <div className="label">With a shield</div>
              <p className="font-semibold text-up">Fixed USDC payout to claim.</p>
              <p className="text-sub">Still liquidated on your venue: Tripwire compensates, it does not prevent.</p>
            </div>
          </div>
        </div>
      </Section>

      {/* 4. How it works */}
      <Section id="how" kicker="How it works" title="Three steps, one transaction each">
        <ol className="grid gap-3 sm:grid-cols-3">
          {[
            ["Pick a level", "A SOL/USD price and an expiry: 1 hour, Sleep 8h, 24 hours or 7 days. Or let Autopilot buy one when SOL nears your liquidation price."],
            ["Pay the premium", "Far levels cost little, near ones a lot. The program prices it on chain against the Pyth price and locks the full payout in the vault."],
            ["Touch → claim", "If a verified Pyth price inside your window reaches the level, anyone can prove it (our keeper does within about a minute). You claim the fixed payout."],
          ].map(([t, d], i) => (
            <li key={t} className="card">
              <div className="label">Step {i + 1}</div>
              <div className="mt-1 font-bold">{t}</div>
              <p className="mt-1 text-sm text-sub">{d}</p>
            </li>
          ))}
        </ol>
      </Section>

      {/* 5. Proof of solvency and activity, live */}
      {led ? (
        <Section id="live" kicker="Live from devnet" title="Every shield is fully paid for before you click">
          <dl className="card grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
            <div><dt className="label">Shields bought</dt><dd className="text-lg font-semibold num">{led.positions.total}</dd></div>
            <div><dt className="label">Touched, payout earned</dt><dd className="text-lg font-semibold num">{paidOut}</dd></div>
            <div><dt className="label">Expired untouched</dt><dd className="text-lg font-semibold num">{led.positions.expired}</dd></div>
            <div><dt className="label">Solvency checks holding</dt><dd className={`text-lg font-semibold num ${invHold === invChecked ? "text-up" : "text-down"}`}>{invHold} of {invChecked}</dd></div>
          </dl>
          <p className="text-xs text-sub">
            Counted from every Position account on chain, read {led.as_of.slice(11, 16)} UTC. Buyers so far are the project&apos;s
            own test wallets, not outside users. Checks: vault ≥ locked collateral, locked = sum of open payouts, and more on <Link href="/proof">/proof</Link>.
          </p>
        </Section>
      ) : null}

      {/* 6. Receipts */}
      <Section id="receipts" kicker="Receipts" title="What is real, with signatures">
        <div className="card overflow-x-auto p-0">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left"><tr className="border-b border-line"><th className="label px-4 py-2">Claim</th><th className="label px-4 py-2">Evidence on devnet</th></tr></thead>
            <tbody>
              <tr className="border-b border-line"><td className="px-4 py-2">A shield was bought, touched by a Pyth price, triggered and paid</td>
                <td className="px-4 py-2"><Tx sig={ad.auto_buy_signature} label="buy" /> · <Tx sig={ad.trigger_signature} label="trigger" /> · <Tx sig={ad.claim_signature} label="claim" /> · <Link href={`/positions/${ad.position}`}>timeline</Link></td></tr>
              <tr className="border-b border-line"><td className="px-4 py-2">Autopilot bought it for the owner, without custody (SPL delegate), then was revoked</td>
                <td className="px-4 py-2"><Tx sig={ad.arm_signature} label="arm" /> · <Tx sig={ad.revoke_signature} label="revoke" /></td></tr>
              <tr className="border-b border-line"><td className="px-4 py-2">&quot;Wait for a wick, then buy and prove it&quot; is refused ({dep.attack_tx.error})</td>
                <td className="px-4 py-2"><Tx sig={dep.attack_tx.signature} /></td></tr>
              <tr className="border-b border-line"><td className="px-4 py-2">Buying a level the price is already past is refused ({dep.refused_tx.error})</td>
                <td className="px-4 py-2"><Tx sig={dep.refused_tx.signature} /></td></tr>
              <tr><td className="px-4 py-2">The program itself</td>
                <td className="px-4 py-2"><a href={`https://solscan.io/account/${dep.program_id}?cluster=devnet`} className="num" target="_blank" rel="noreferrer">{short(dep.program_id, 6)} ↗</a> · {results.total_passed} Rust tests pass, {results.total_failed} fail (<Link href="/proof">details</Link>)</td></tr>
            </tbody>
          </table>
        </div>
        <p className="text-xs text-sub">Signed by the project&apos;s test and keeper wallets. TEST USDC has no value.</p>
      </Section>

      {/* 7. Phoenix: the perp venue next to the oracle */}
      {phx?.available && spot !== null ? (
        <Section id="phoenix" kicker="Your perp venue, side by side" title="Phoenix SOL perp mark vs the Pyth price Tripwire pays on">
          <dl className="card grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
            <div><dt className="label">Phoenix mark (mainnet)</dt><dd className="text-lg font-semibold num">${fmt6(phx.mark_1e6, 2)}</dd></div>
            <div><dt className="label">Pyth SOL/USD</dt><dd className="text-lg font-semibold num">${fmt6(spot, 2)}</dd></div>
            <div><dt className="label">Gap</dt><dd className="text-lg font-semibold num">{(() => { const d = phx.mark_1e6 - spot; const bps = (d < 0n ? -d : d) * 10_000n / spot; return `${d < 0n ? "−" : "+"}${bps / 100n}.${(bps % 100n).toString().padStart(2, "0")}%`; })()}</dd></div>
          </dl>
          <p className="max-w-2xl text-xs text-sub">
            Read-only, from Phoenix&apos;s public API at {phx.fetched_at.slice(11, 16)} UTC. Your venue liquidates on its own mark;
            Tripwire pays on Pyth. That gap is basis risk; <Link href="/trade">/trade</Link> shows it live next to the price you would buy at.
          </p>
        </Section>
      ) : null}

      {/* 8. Why Solana */}
      <Section id="why-solana" kicker="Why it lives on Solana" title="Insurance that settles in seconds, without trusting us">
        <ul className="grid gap-3 text-sm sm:grid-cols-2">
          {[
            ["One transaction to buy", "Price check, premium, fee and collateral lock happen atomically: about 41,000 compute units and a 5,000-lamport fee, measured on devnet."],
            ["The oracle is checked on chain", "The program reads a Full-verified Pyth price and refuses any proof published before your purchase or after expiry."],
            ["Nobody has to be trusted to pay", "Triggering is permissionless until expiry + 1 hour, and claiming reads no oracle. If our keeper stops, you or anyone can trigger."],
            ["Autopilot without custody", "An SPL token approval lets our keeper buy a shield for you when SOL nears your liquidation price, only within limits the program enforces. Revoke it in one transaction."],
          ].map(([t, d]) => <li key={t} className="card"><div className="font-bold">{t}</div><p className="mt-1 text-sub">{d}</p></li>)}
        </ul>
      </Section>

      {/* 9. Compared with what traders do today */}
      <Section id="compare" kicker="Compared" title="What you can do about a wick today">
        <div className="card overflow-x-auto p-0">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left"><tr className="border-b border-line">{["", "Cost known upfront", "Keeps your position if no wick", "Pays you if the wick hits"].map((h) => <th key={h} className="label px-4 py-2">{h}</th>)}</tr></thead>
            <tbody>
              {[
                ["Stop-loss order", "No: fills at the wick price", "Yes", "No: it sells you out at the low"],
                ["Lower leverage / more margin", "Yes: capital tied up", "Yes", "No: it only moves the level"],
                ["Watch the chart all night", "Your sleep", "Yes", "No"],
                ["Tripwire shield", "Yes: the premium is the maximum loss", "Yes: it does not touch your perp", "Yes: fixed USDC (your venue still liquidates)"],
              ].map((r) => (
                <tr key={r[0]} className={`border-b border-line last:border-0 ${r[0] === "Tripwire shield" ? "font-semibold" : ""}`}>
                  {r.map((c, i) => <td key={i} className="px-4 py-2">{c}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {/* 10. Objections, answered plainly */}
      <Section id="not" kicker="What this is not" title="Straight answers">
        <div className="space-y-2">
          {[
            ["Does it stop my liquidation?", "No. Your perp venue liquidates on its own rules. Tripwire pays a fixed amount after a verified touch, so you are compensated."],
            ["Is this a perp or leverage?", "No. It is one-touch protection: you pay once, you can never owe more, and nothing about the shield can be liquidated."],
            ["What if your keeper goes down?", "Triggering is permissionless. The app's Trigger button, or anyone, can submit the Pyth proof until expiry + 1 hour."],
            ["What if Pyth is stale?", "Buying pauses (the buy price must be under 60 s old), and the strike buffer widens as the price ages. Payouts already earned are not affected."],
            ["Can the admin take the collateral?", "Not through any instruction: withdrawals can only move funds above the locked payouts, and pausing stops new buys only, never trigger or claim. One honest caveat: the admin key can still upgrade the program (a single key, not a multisig)."],
            ["Why is a close level expensive?", "Because it is likely to be touched. The model prices the chance of a touch; pick a level near your liquidation price, not near spot."],
            ["Is this real money?", "Not yet: Solana devnet, TEST USDC with no value, admin-funded vault, unaudited. Everything else is the real program."],
          ].map(([q, a]) => (
            <details key={q} className="card group">
              <summary className="cursor-pointer font-semibold">{q}</summary>
              <p className="mt-2 text-sm text-sub">{a}</p>
            </details>
          ))}
        </div>
      </Section>

      {/* 11. Try it */}
      <Section id="try" kicker="Try it in two minutes" title="From zero to a shield on devnet">
        <div className="card overflow-x-auto p-0">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left"><tr className="border-b border-line">{["Step", "Do this", "You should see"].map((h) => <th key={h} className="label px-4 py-2">{h}</th>)}</tr></thead>
            <tbody>
              {[
                ["1", <>Set Phantom or Solflare to <b>Devnet</b>, connect</>, "Your address in the header"],
                ["2", <>Press <b>Get test funds</b> on <Link href="/proof#faucet">/proof</Link></>, "0.02 devnet SOL and 1,000 TEST USDC"],
                ["3", <>On <Link href="/trade">/trade</Link>, read <b>What you are signing</b>, press <b>Buy shield</b></>, "A signature and your shield in /positions"],
                ["4", <>If SOL touches: <b>Trigger</b> (or the keeper does), then <b>Claim</b></>, "The fixed payout in your wallet"],
              ].map(([n, d, s]) => (
                <tr key={String(n)} className="border-b border-line last:border-0"><td className="num px-4 py-2">{n}</td><td className="px-4 py-2">{d}</td><td className="px-4 py-2 text-sub">{s}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-sub">No wallet? <Link href="/trade">/trade</Link>, <Link href={`/positions/${ad.position}`}>a paid-out shield</Link> and <Link href="/proof">/proof</Link> all work read-only.</p>
      </Section>

      {/* 12. Built with + close */}
      <section className="card space-y-3">
        <div className="label">Built with</div>
        <p className="text-sm">
          Anchor program on Solana · Pyth (on-chain push feed + signed Hermes updates) · Phoenix (read-only mark) · Next.js on
          Vercel · Helius RPC. {results.total_passed} Rust tests against the compiled program, including 300 random fuzz
          sequences with solvency checked after every step. <a href={REPO} target="_blank" rel="noreferrer">Source on GitHub ↗</a>
        </p>
        <p className="text-lg font-bold">Known worst case: the premium. Fixed payout if it touches.</p>
        <div className="flex flex-wrap gap-3">
          <Link href="/trade" className="btn-primary no-underline hover:no-underline">Open the app</Link>
          <Link href="/guard" className="btn-ghost no-underline hover:no-underline">Set up Autopilot</Link>
        </div>
        <p className="text-xs text-sub">Devnet only. TEST USDC has no value. Unaudited. Not financial advice.</p>
      </section>
    </div>
  );
}
