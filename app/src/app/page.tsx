// Landing page: a Server Component (no page JavaScript; the header's wallet button is the only client island).
// Every number is read on the server from devnet (or Phoenix mainnet, read-only), regenerated at most once a minute
// (ISR), and labelled LIVE or SNAPSHOT with its time. A block whose data cannot be read is left out, never faked.
// The worked example ("The problem, told plainly") is labelled illustrative; the drawings are labelled schematic.
// Layout language: a framed "blueprint" page of hairline rows and cells, centered section heads (D113).
import Link from "next/link";
import { getInputs } from "@server/cache";
import { buildMarkets } from "@server/markets";
import { ledger } from "@server/activity";
import { phoenixSolMark } from "@server/phoenix";
import { Disclaimer } from "@ui/bits";
import { Simulator, type SimRow } from "@ui/Simulator";
import { fmt6, fmt6Up, short, solscanTx, timeLeft } from "@shared/format";
import dep from "../../../deployments/devnet.json";
import results from "../../data/test-results.json";

export const revalidate = 60;

const REPO = "https://github.com/Anish2804/tripwire";
// Real, uploaded video URLs only. Empty = the Videos cell is not shown (no placeholder links).
const VIDEOS: ReadonlyArray<readonly [string, string]> = [
  ["Demo video (3:34)", "https://drive.google.com/file/d/1xfjMDROtHjneqQOc7jdFLupRDAGiuQaG/view"],
  ["Technical walkthrough (4:19)", "https://drive.google.com/file/d/1Umw2VkR-3vz7sV2IyVaT6QF93bYXOnS4/view"],
];
const opt = async <T,>(p: Promise<T>): Promise<T | null> => { try { return await p; } catch { return null; } };

async function load() {
  const [inputs, led, phx] = await Promise.all([opt(getInputs()), opt(ledger()), opt(phoenixSolMark())]);
  return { m: inputs ? buildMarkets(inputs.inputs) : null, led, phx, readAt: new Date().toISOString().slice(11, 16) };
}

const utc = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}, ${iso.slice(11, 16)} UTC`;
};

function Tx({ sig, label }: { sig: string; label?: string }) {
  return <a href={solscanTx(sig)} className="font-mono" target="_blank" rel="noreferrer">{label ?? short(sig, 6)} ↗</a>;
}

/** A framed row: crosshair marks where it meets the frame, centered head (kicker, two-tone title, lede). */
function Row({ id, kicker, lead, tail, lede, children, flush = false, side = false }: {
  id?: string; kicker?: string; lead?: string; tail?: string; lede?: React.ReactNode; children?: React.ReactNode; flush?: boolean; side?: boolean;
}) {
  const head = (
    <>
      {kicker ? <p className="kick">{kicker}</p> : null}
      <h2 id={id ? `${id}-h` : undefined} className={`mt-3 text-3xl leading-[1.08] [text-wrap:balance] sm:text-5xl ${side ? "" : ""}`}>
        <span className="ink">{lead}</span>{tail ? <span className="text-sub"> {tail}</span> : null}
      </h2>
    </>
  );
  return (
    <section id={id} className="xrow cv scroll-mt-20" aria-labelledby={id && lead ? `${id}-h` : undefined}>
      {lead && side ? (
        <div className="grid gap-6 px-4 pb-10 pt-16 sm:px-8 sm:pt-20 lg:grid-cols-[1fr_1fr] lg:items-end">
          <div className="sr-l">{head}</div>
          {lede ? <p className="sr max-w-xl text-base leading-relaxed text-sub">{lede}</p> : null}
        </div>
      ) : lead ? (
        <div className="sr mx-auto max-w-3xl px-4 pb-10 pt-16 text-center sm:pt-20">
          {head}
          {lede ? <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-sub">{lede}</p> : null}
        </div>
      ) : null}
      <div className={flush ? "" : "px-4 pb-16 sm:px-8"}>{children}</div>
    </section>
  );
}

/** Rolling label for buttons and links (CSS only): the text rolls up on hover, an identical copy rolls in. */
const Roll = ({ children }: { children: string }) => (
  <span className="roll"><span>{children}</span><span aria-hidden="true">{children}</span></span>
);

/** A live count that counts up as it scrolls into view (CSS). The real number stays in the DOM. */
// live counts: the real number, never animated (D124)
const Count = ({ v }: { v: number }) => <span>{v}</span>;

const COMPARE = [
                ["Cost known before the wick", "No, fills at the wick price", "Yes, capital locked up", "Your sleep", "Yes, the premium"],
                ["Keeps your position if no wick", "Yes", "Yes", "Yes", "Yes, it never touches your perp"],
                ["Pays you when the wick hits", "No, it sells at the low", "No, it only moves the level", "No", "Yes, fixed USDC"],
                ["Needs you awake", "No", "No", "Yes", "No, triggers are permissionless"],
                ["Stops the liquidation", "Sometimes, by closing you first", "Only if the wick is smaller", "If you are fast", "No: it compensates"],
              ];
const COMPARE_COLS = ["Stop-loss order", "More margin", "Watching the chart"];

const TIER_NAME: Record<string, string> = { "1h": "1h", "8h": "Sleep 8h", "24h": "24h", "7d": "7d" };

const LEDE = "Pick a SOL price and an expiry, pay once. If a verified Pyth price touches that level before expiry, you claim a fixed USDC payout. You know your worst case before you buy: the premium. No margin, no funding, nothing to liquidate.";

/** Tile dissolve over the live panel: page-coloured squares fade out in a fixed scattered order (decoration only). */
const TILE_COLS = 12, TILE_ROWS = 6;
function Tiles() {
  return (
    <div aria-hidden="true" className="tiles" style={{ gridTemplateColumns: `repeat(${TILE_COLS}, 1fr)`, gridTemplateRows: `repeat(${TILE_ROWS}, 1fr)` }}>
      {Array.from({ length: TILE_COLS * TILE_ROWS }, (_, i) => {
        const row = Math.floor(i / TILE_COLS);
        return <span key={i} style={{ "--d": `${700 + row * 60 + ((i * 37) % 23) * 30}ms` } as React.CSSProperties} />;
      })}
    </div>
  );
}

const TH = ({ children, right = false }: { children?: React.ReactNode; right?: boolean }) =>
  <th className={`px-4 py-3 font-mono text-xs font-normal uppercase tracking-wider text-sub ${right ? "text-right" : "text-left"}`}>{children}</th>;

/** Schematic drawings (not data): a price path, a strike line, the touch. */
function Sketch({ kind }: { kind: "Down" | "Up" | "Auto" }) {
  const down = kind !== "Up";
  const strikeY = down ? 92 : 28;
  const path = down ? "M10 46 L40 52 L62 44 L88 60 L104 92 L116 58 L150 50 L190 54 L230 46" : "M10 76 L44 70 L70 78 L98 58 L120 28 L134 62 L170 66 L200 60 L230 70";
  return (
    <svg viewBox="0 0 240 120" className="h-auto w-full" role="img" aria-label={`Schematic: ${kind === "Auto" ? "Autopilot buys near your liquidation price, then the touch pays" : down ? "SOL dips to the strike once, the shield pays" : "SOL spikes to the strike once, the shield pays"}`}>
      <rect x="0.5" y="0.5" width="239" height="119" fill="none" stroke="rgb(var(--line))" />
      {kind === "Auto" ? <rect x="1" y="70" width="238" height="22" fill="rgb(var(--warn) / 0.08)" /> : null}
      <line x1="1" x2="239" y1={strikeY} y2={strikeY} stroke="rgb(var(--up))" strokeDasharray="4 3" />
      <polyline points={path.replace(/[ML]/g, " ").trim()} fill="none" stroke="rgb(var(--ink))" strokeWidth="1.6" strokeLinejoin="round" />
      {kind === "Auto" ? <circle cx="88" cy="60" r="3.2" fill="rgb(var(--warn))" /> : null}
      <circle cx={down ? 104 : 120} cy={strikeY} r="4" fill="rgb(var(--up))" />
      {kind === "Auto"
        // two short lines left of the dip, so the price path and the orange dot never cross the label
        ? <text x="4" y={strikeY - 18} fontSize="12" fontFamily="ui-monospace, monospace" fill="rgb(var(--sub))"><tspan x="4">LIQUIDATION</tspan><tspan x="4" dy="13">LEVEL</tspan></text>
        : <text x="6" y={down ? strikeY - 6 : strikeY + 16} fontSize="12" fontFamily="ui-monospace, monospace" fill="rgb(var(--sub))">STRIKE</text>}
      <text x={down ? 112 : 128} y={down ? strikeY + 18 : strikeY - 8} fontSize="12" fontFamily="ui-monospace, monospace" fill="rgb(var(--up))">TOUCH → PAYS</text>
      {kind === "Auto" ? <text x="140" y="70" fontSize="12" fontFamily="ui-monospace, monospace" fill="rgb(var(--warn))">BUYS HERE</text> : null}
    </svg>
  );
}

export default async function Home() {
  const { m, led, phx, readAt } = await load();
  const live = m?.mode === "LIVE";
  const spot = m ? BigInt(m.oracle.spot.value_1e6) : null;
  const tiers = (m?.tiers ?? []).filter((t) => t.available && t.series.some((x) => !x.custom && x.indicative.quote));
  const night = tiers.find((t) => t.tier === "8h") ?? tiers[0];
  const menu = night ? night.series.filter((s) => !s.custom && s.indicative.quote) : [];
  const dataTag = m ? (
    <p className="flex flex-wrap items-center gap-2 font-mono text-xs text-sub">
      <span className={`pill ${live ? "border-up text-up" : "border-warn bg-warnbg text-warn"}`}>{live ? "LIVE" : "SNAPSHOT"}</span>
      devnet · read {readAt} UTC{live ? "" : " (devnet unreachable: saved snapshot)"} · refreshed at most once a minute
    </p>
  ) : null;

  // Worked example on the live price, rounded to the dollar: 10x long, liquidation about 9% below entry.
  const entry = spot !== null ? (spot / 1_000_000n) * 1_000_000n : 0n; // only used when spot was read
  const liq = (entry * 91n) / 100n;
  const paidOut = led ? led.positions.triggered + led.positions.claimed : null;
  const invHold = led ? led.invariants.filter((x) => x.holds === true).length : null;
  const invChecked = led ? led.invariants.filter((x) => x.holds !== null).length : null;
  const ad = dep.autopilot_demo;
  const gap = phx?.available && spot ? (() => { const d = phx.mark_1e6 - spot; const bps = (d < 0n ? -d : d) * 10_000n / spot; return `${d < 0n ? "−" : "+"}${bps / 100n}.${(bps % 100n).toString().padStart(2, "0")}%`; })() : null;

  return (
    <div className="frame -mx-4 -my-6 sm:mx-0">
      {/* Hero. Opening animation is CSS only (D114): no JavaScript, starts at 0 ms, off under prefers-reduced-motion. */}
      <section className="px-4 pb-14 pt-16 text-center sm:pt-24">
        <p data-clip-ok="" className="reveal shine mx-auto inline-flex flex-wrap items-center justify-center gap-x-2 rounded-full border border-line bg-paper px-4 py-1.5 text-xs text-sub">
          <span className="h-1.5 w-1.5 rounded-full bg-up" aria-hidden="true" />
          Live on Solana devnet<span className="hidden sm:inline"> · built for the Perps &amp; Prediction Markets hackathon</span>
        </p>
        <h1 className="reveal mx-auto mt-6 max-w-4xl text-[2.6rem] leading-[1.02] [text-wrap:balance] sm:text-7xl" style={{ "--d": "60ms" } as React.CSSProperties}>
          A wick can take your perp. Tripwire pays you back.
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-sub">
          {LEDE.split(" ").map((w, i) => <span key={i} className="reveal-word" style={{ "--d": `${260 + i * 22}ms` } as React.CSSProperties}>{w} </span>)}
        </p>
        <div className="reveal mt-8 flex flex-col justify-center gap-3 sm:flex-row" style={{ "--d": "650ms" } as React.CSSProperties}>
          <Link href="/trade" className="btn-primary px-6 no-underline hover:no-underline"><Roll>Open the app</Roll></Link>
          <a href="#how" className="btn-ghost px-6 no-underline hover:no-underline"><span aria-hidden="true" className="mr-2 text-xs">▶</span><Roll>How it works</Roll></a>
        </div>
        <div className="reveal mx-auto mt-6 max-w-xl text-left" style={{ "--d": "750ms" } as React.CSSProperties}><Disclaimer /></div>
      </section>

      {/* Live terms: every expiry, switchable with CSS-only tabs (native radios: arrow keys work, no JavaScript) */}
      {tiers.length && night ? (
        <section className="xrow bg-paper" aria-labelledby="terms-h">
          <Tiles />
          <div className="tabs">
            {tiers.map((t) => <input key={t.tier} type="radio" name="tier" id={`tier-${t.tier}`} className="tab-in sr-only" defaultChecked={t.tier === night.tier} aria-label={TIER_NAME[t.tier] ?? t.tier} />)}
            <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-6 sm:px-8">
              <div>
                <h2 id="terms-h" className="text-lg tracking-tight">Live terms on SOL/USD</h2>
                <p className="text-sm text-sub">For a 100 TEST USDC payout · pick a row to buy it on the trade screen</p>
              </div>
              <div className="flex rounded-md border border-line bg-wash p-1" aria-hidden="true">
                {tiers.map((t) => <label key={t.tier} htmlFor={`tier-${t.tier}`} className={`tab-l tab-l-${t.tier} min-h-[36px] cursor-pointer rounded px-3 py-1.5 text-sm font-semibold text-sub`}>{TIER_NAME[t.tier] ?? t.tier}</label>)}
              </div>
            </div>
            <dl className="mx-4 mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:mx-8 sm:grid-cols-3">
              {[
                ["Mark (Pyth)", <span key="m" className="font-mono">${fmt6(spot!, 2)}</span>],
                ["Buying", <span key="b" className={`pill ${m!.breaker.state === "LIVE" ? "border-up text-up" : "border-warn bg-warnbg text-warn"}`}>{m!.breaker.state === "LIVE" ? "Open" : "Paused"}</span>],
                ["Collateral in the vault", <span key="v" className="font-mono">{fmt6(BigInt(m!.vault.balance.base_units), 0)} TEST USDC</span>],
              ].map(([k, v]) => (
                <div key={String(k)} className="bg-wash px-4 py-3 last:col-span-2 sm:last:col-span-1"><dt className="font-mono text-xs uppercase tracking-wider text-sub">{k}</dt><dd className="mt-1 text-sm font-semibold">{v}</dd></div>
              ))}
            </dl>
            {tiers.map((t) => {
              const rows = t.series.filter((x) => !x.custom && x.indicative.quote);
              const left = rows[0] ? BigInt(rows[0].indicative.seconds_to_expiry) : null;
              return (
                <div key={t.tier} className={`tab-p tab-p-${t.tier} mx-4 mt-4 sm:mx-8`} role="group" aria-label={`${TIER_NAME[t.tier] ?? t.tier} expiry`}>
                  <p className="mb-2 font-mono text-xs text-sub">Expires {utc(t.expiry_iso!)}{left !== null ? ` · in ${timeLeft(left)}` : ""}</p>
                  <div className="overflow-hidden rounded-md border border-line text-sm">
                    <div className="thead" aria-hidden="true">
                      <span>Pays if SOL touches</span><span className="text-right">Cost for 100</span><span className="text-right">Max loss</span><span className="text-right">Move</span><span>Model odds</span><span />
                    </div>
                    <ul className="stagger">
                      {rows.map((r) => {
                        const q = r.indicative.quote!; const cost = fmt6Up(BigInt(q.total.base_units), 2);
                        const pct = Number(BigInt(q.touch_probability_1e6) / 10_000n); // whole percent, display only
                        const side = r.kind === "Down" ? "drop" : "rise", sign = r.kind === "Down" ? "−" : "+";
                        return (
                          <li key={r.address} className="border-b border-line last:border-0">
                            <Link href={`/trade?series=${r.address}`} className="trow">
                              <span>
                                <b className="tnum">${fmt6(BigInt(r.strike.value_1e6), 2)}</b> <span className={r.kind === "Down" ? "tdown" : "tup"}>{side}<i className="tm"> {sign}{r.distance_from_spot}</i></span>
                                <i className="tsub tm">odds {q.touch_probability}</i>
                              </span>
                              <span className="tcost"><b className="tnum">{cost}</b><i className="tsub tm">cost for 100</i></span>
                              <span className="td tdown">−{cost}</span>
                              <span className="td">{sign}{r.distance_from_spot}</span>
                              <span className="td todds"><span className="track"><span className="bar" style={{ width: `${Math.max(1, pct)}%` }} /></span>{q.touch_probability}</span>
                              <span className="td">{r.indicative.buyable ? <span className="nudge">→</span> : <small className="tsub">not now</small>}</span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="space-y-2 px-4 pb-6 pt-3 sm:px-8">
            <p className="text-xs text-sub">Shields can expire worthless. Maximum loss is the premium plus fee, shown above. Odds are the program&apos;s model at a fixed 80% yearly volatility: a price, not a forecast. Costs in TEST USDC (devnet, no value). &quot;Not now&quot;: the program would refuse that level at the moment (too close to the price).</p>
            {dataTag}
          </div>
        </section>
      ) : null}

      {/* Built on: a slow marquee (CSS; static under reduced motion) */}
      <section className="xrow" aria-label="Built on">
        <p className="pt-6 text-center font-mono text-xs uppercase tracking-wider text-sub">Built with</p>
        <div data-clip-ok="" className="marquee mt-4 border-t border-line py-5">
          <div className="marquee-track">
            {[0, 1].map((copy) => (
              <ul key={copy} className="flex shrink-0 items-center" aria-hidden={copy === 1 ? "true" : undefined}>
                {["Solana", "Anchor", "Pyth", "Phoenix", "Helius", "Vercel", "SPL Token", "LiteSVM"].map((x) => (
                  <li key={x} className="flex items-center gap-2 px-8 text-sm font-semibold text-sub">
                    <span aria-hidden="true" className="h-1.5 w-1.5 rotate-45 bg-edge" />{x}
                  </li>
                ))}
              </ul>
            ))}
          </div>
        </div>
      </section>

      {/* The problem: a hypothetical example, shown only when the live price was read (no made-up price) */}
      {spot !== null ? (<Row id="problem" kicker="The problem, told plainly" lead="A perp can be liquidated" tail="on a wick you slept through."
        lede="A leveraged position only has to touch its liquidation level once. The price can be back a minute later; the position is not. A stop-loss sells at the bottom of the wick, and nobody watches the chart at 3 a.m.">
        <div className="stagger overflow-hidden rounded-md border border-line">
          <div className="grid grid-cols-1 bg-paper md:grid-cols-[1fr_9rem_1fr]">
            <div className="border-b border-line p-5 md:border-b-0"><p className="font-mono text-xs text-sub">Without a shield</p><p className="mt-1 text-lg font-semibold text-sub">A 10x long, unprotected</p></div>
            <div className="hidden border-x border-line md:block" />
            <div className="border-t-2 border-ink p-5"><p className="font-mono text-xs text-sub">With a shield</p><p className="mt-1 text-lg font-semibold">The same long, with a Sleep 8h shield</p></div>
          </div>
          {[
            ["Evening", "You open the position", `10x long SOL at $${fmt6(entry, 0)}, liquidation ≈ $${fmt6(liq, 2)}`, "You buy a shield at your liquidation price", `drop to $${fmt6(liq, 2)} · pays 100 TEST USDC · cost: the premium`],
            ["Overnight", "SOL wicks down briefly", "Your venue liquidates you. The margin is gone.", "The same wick touches your strike", "Pyth publishes the price; the keeper, or anyone, triggers the shield"],
            ["Morning", "You wake up", `SOL is back near $${fmt6(entry, 0)}. The position is not.`, "You claim 100 TEST USDC", "Your venue still liquidated you: the payout compensates, it does not prevent"],
          ].map(([t, a, ac, b, bc], i) => (
            <div key={t} className="grid grid-cols-1 border-t border-line md:grid-cols-[1fr_9rem_1fr]">
              <div className="order-2 p-5 md:order-1"><p className="font-semibold text-sub"><span aria-hidden="true" className="mr-2">{i === 1 ? "×" : "–"}</span>{a}</p><span className="chip mt-2">{ac}</span></div>
              <div className="order-1 flex flex-row items-center gap-3 border-line bg-wash px-5 py-3 md:order-2 md:flex-col md:justify-center md:border-x md:py-5 md:text-center">
                <span className="font-mono text-xs text-sub">0{i + 1}</span><span className="font-semibold">{t}</span>
              </div>
              <div className="order-3 bg-paper p-5"><p className="font-semibold"><span aria-hidden="true" className="mr-2 text-up">✓</span>{b}</p><span className="chip mt-2">{bc}</span></div>
            </div>
          ))}
        </div>
        <p className="mt-3 text-center font-mono text-xs text-sub">Hypothetical example, not a real trade · prices rounded from the live Pyth price</p>
      </Row>) : null}

      {/* Live numbers */}
      {led ? (
        <Row id="live" kicker="Live from devnet" lead="Every shield is funded" tail="before you click." flush
          lede="When you buy, the program locks the full payout in the vault. These counts are read from every position account on chain.">
          <dl className="cells stagger grid-cols-2 sm:grid-cols-3">
            {[
              [<Count key="t" v={led.positions.total} />, "shields bought in total"],
              [<Count key="p" v={paidOut!} />, "touched, payout earned"],
              [<Count key="e" v={led.positions.expired} />, "expired untouched"],
              [<><Count v={invHold!} />/{invChecked}</>, "solvency checks holding now"],
              [<Count key="w" v={led.outside.wallets} />, "outside wallets (not ours)"],
              [<Count key="o" v={led.outside.positions} />, "shields they bought"],
            ].map(([v, k]) => (
              <div key={String(k)} className="cell py-10 text-center"><dt className="sr-only">{k}</dt><dd><span className="block font-display text-5xl font-medium tabular-nums tracking-tight">{v}</span><span className="mt-2 block text-sm text-sub">{k}</span></dd></div>
            ))}
          </dl>
          {m ? (() => {
            const bal = BigInt(m.vault.balance.base_units), locked = BigInt(m.vault.locked.base_units);
            const lockedBps = bal > 0n ? (locked * 10_000n) / bal : 0n; // share of the vault locked, in basis points
            const cover = locked > 0n ? bal / locked : null; // whole multiple, rounded down
            return (
              <div className="sr grid items-center gap-8 border-b border-line px-4 py-10 sm:px-8 lg:grid-cols-[1fr_1.2fr]">
                <div>
                  <p className="font-display text-6xl font-medium tracking-tight sm:text-7xl">{cover !== null ? <>{cover.toLocaleString("en-US")}<span className="text-sub">×</span></> : "—"}</p>
                  <p className="mt-2 max-w-sm text-sm text-sub">{cover !== null ? "how many times over the vault covers every payout it owes right now" : "no open payouts right now"}</p>
                </div>
                <div className="text-sm">
                  <div className="relative h-3 overflow-hidden rounded-sm border border-line bg-wash" aria-hidden="true">
                    <span className="bar absolute inset-y-0 left-0 bg-ink" style={{ width: `max(2px, ${Number(lockedBps) / 100}%)` }} />
                    <span className="absolute inset-y-0 w-px bg-warn" style={{ left: m.vault.max_utilisation }} />
                  </div>
                  <ul className="mt-3 space-y-1.5 font-mono text-xs text-sub">
                    <li><span className="mr-2 inline-block h-2 w-2 bg-ink align-middle" aria-hidden="true" />Locked for open shields: {fmt6(locked, 2)} TEST USDC ({m.vault.utilisation})</li>
                    <li><span className="mr-2 inline-block h-2 w-2 border border-line bg-wash align-middle" aria-hidden="true" />Vault: {fmt6(bal, 2)} TEST USDC</li>
                    <li><span className="mr-2 inline-block h-2 w-px bg-warn align-middle" aria-hidden="true" />Cap: buying stops at {m.vault.max_utilisation} locked</li>
                  </ul>
                  <p className="mt-3 text-xs text-sub">Admin-funded devnet vault; TEST USDC has no value.</p>
                </div>
              </div>
            );
          })() : null}
          <p className="px-4 py-4 text-center text-xs text-sub sm:px-8">Read {led.as_of.slice(11, 16) === readAt ? readAt : `${[led.as_of.slice(11, 16), readAt].sort().join("–")}`} UTC. {led.outside.wallets === 0
            ? "Every shield so far was bought by the project's own wallets (the touch-farm bot alone bought over 100); no outside wallets yet."
            : `Outside wallets are owners of shields that are not one of the project's own wallets, counted from chain (list on /proof). The rest were bought by the project's own wallets, mostly the touch-farm bot.`} The checks: vault ≥ locked collateral, locked = sum of open payouts, open count matches, Autopilot agent holds nothing (<Link href="/proof">details</Link>).</p>
        </Row>
      ) : null}

      {/* What you can buy */}
      <Row id="products" kicker="What you can do here" lead="Protection with a" tail="known worst case."
        lede="Every shield is a fixed payout on a single touch of a Pyth SOL/USD price before expiry. Priced and funded before you sign.">
        <div className="stagger grid gap-px overflow-hidden rounded-md border border-line bg-line md:grid-cols-3">
          {([
            ["Down", "Drop shield", "For a long. Pays if SOL drops to your level once before expiry, even if it bounces straight back. 1 hour, Sleep 8h, 24 hours or 7 days.", "/trade"],
            ["Up", "Rise shield", "For a short. Pays if SOL spikes to your level once before expiry. Same expiries, same rule: the premium is all you can lose.", "/trade"],
            ["Auto", "Autopilot", "Read your Phoenix position or type your liquidation price. When SOL comes close, the keeper buys one shield for you from a capped token approval. Revoke in one transaction.", "/guard"],
          ] as const).map(([k, t, d, href]) => (
            <Link key={t} href={href} className="group block bg-paper p-6 text-ink no-underline hover:bg-wash hover:no-underline">
              <Sketch kind={k} />
              <p className="mt-1 text-right font-mono text-xs uppercase tracking-wider text-sub">schematic · not data</p>
              <h3 className="mt-4 font-display text-xl font-medium tracking-tight">{t} <span className="nudge text-sub">→</span></h3>
              <p className="mt-2 text-sm leading-relaxed text-sub">{d}</p>
            </Link>
          ))}
        </div>
      </Row>

      {/* What would you get: the one interactive block (client island), on live terms */}
      {menu.length && spot !== null ? (
        <Row id="simulate" kicker="Try the numbers" lead="Drag the wick." tail="Watch the worst case stay put."
          lede="Pick one of tonight's live shields and drag the most extreme SOL price before expiry. The payout is fixed, and so is the most you can lose.">
          <div className="sr mx-auto max-w-3xl">
            <Simulator spot={spot.toString()} rows={menu.map((r): SimRow => ({ id: r.address, kind: r.kind as "Down" | "Up", strike: r.strike.value_1e6, cost: r.indicative.quote!.total.base_units }))} />
            <p className="mt-3 text-center font-mono text-xs text-sub">Live terms read {readAt} UTC · the dragged price is your what-if, not a forecast</p>
          </div>
        </Row>
      ) : null}

      {/* How it works */}
      <Row id="how" kicker="How it works" lead="Three transactions." tail="The rules are in the program." flush>
        <ol className="cells stagger grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Pick a level", "A SOL/USD price and an expiry. The trade screen shows the cost, the payout and exactly what you sign."],
            ["Pay the premium", "One transaction: the program prices it against the on-chain Pyth price and locks the full payout in the vault."],
            ["A touch is proven", "Any Pyth price published after your purchase and before expiry that reaches the level. Anyone can submit it; our keeper does within about a minute."],
            ["Claim", "The fixed payout goes to your wallet. Claiming reads no oracle, so an oracle outage cannot block it."],
          ].map(([t, d], i) => (
            <li key={t} className="cell">
              <span className="font-mono text-xs text-sub">0{i + 1}</span>
              <h3 className="mt-3 font-display text-lg font-medium tracking-tight">{t}</h3>
              <p className="mt-2 text-sm leading-relaxed text-sub">{d}</p>
            </li>
          ))}
        </ol>
      </Row>

      {/* Comparison */}
      <Row id="compare" kicker="How it is different" lead="Everything else either sells you out" tail="or ties up your capital.">
        <ul className="space-y-3 sm:hidden">
          {COMPARE.map(([k, ...v]) => (
            <li key={k} className="rounded-md border border-line bg-paper p-4">
              <p className="font-mono text-xs text-sub">{k}</p>
              <p className="mt-1 font-semibold">Tripwire: {v[3]}</p>
              <dl className="mt-2 space-y-0.5 text-sm text-sub">{COMPARE_COLS.map((c, i) => <div key={c}><dt className="inline">{c}: </dt><dd className="inline">{v[i]}</dd></div>)}</dl>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto rounded-md border border-line sm:block">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-wash"><tr><TH /><TH>Stop-loss order</TH><TH>More margin</TH><TH>Watching the chart</TH><th className="px-4 py-3 text-left font-mono text-xs font-normal uppercase tracking-wider text-ink">Tripwire shield</th></tr></thead>
            <tbody>
              {COMPARE.map(([k, ...v]) => (
                <tr key={k} className="border-b border-line last:border-0">
                  <td className="bg-wash px-4 py-3.5 font-mono text-xs text-sub">{k}</td>
                  {v.map((c, i) => <td key={i} className={`px-4 py-3.5 ${i === 3 ? "bg-paper font-semibold" : "text-sub"}`}>{c}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="sr mt-10 grid items-center gap-8 lg:grid-cols-[0.9fr_1.1fr]">
          <div>
            <h3 className="font-display text-2xl font-medium tracking-tight">The empty square</h3>
            <p className="mt-2 text-sm leading-relaxed text-sub">Two questions decide what a wick costs you: do you know the cost before it happens, and does anything pay you when it does? Each answer below is the one from the table above.</p>
          </div>
          <svg viewBox="0 0 420 300" className="h-auto w-full" role="img" aria-label="Quadrant: only the Tripwire shield is both known-cost and paying on the wick">
            <rect x="60" y="20" width="340" height="230" fill="none" stroke="rgb(var(--line))" />
            <line x1="230" x2="230" y1="20" y2="250" stroke="rgb(var(--line))" /><line x1="60" x2="400" y1="135" y2="135" stroke="rgb(var(--line))" />
            <rect x="231" y="21" width="168" height="113" fill="rgb(var(--up) / 0.08)" />
            <text x="230" y="282" textAnchor="middle" fontSize="12" fill="rgb(var(--sub))" fontFamily="ui-monospace, monospace">PAYS YOU WHEN THE WICK HITS →</text>
            <text x="20" y="135" textAnchor="middle" fontSize="12" fill="rgb(var(--sub))" fontFamily="ui-monospace, monospace" transform="rotate(-90 20 135)">COST KNOWN BEFORE →</text>
            <text x="72" y="268" fontSize="12" fill="rgb(var(--sub))" fontFamily="ui-monospace, monospace">no</text><text x="388" y="268" textAnchor="end" fontSize="12" fill="rgb(var(--sub))" fontFamily="ui-monospace, monospace">yes</text>
            {([[145, 190, "Stop-loss order"], [145, 220, "Watching the chart"], [145, 78, "More margin"], [315, 78, "Tripwire shield"]] as const).map(([cx, cy, t]) => (
              <g key={t}><circle cx={cx - 62} cy={cy - 4} r="4.5" fill={t === "Tripwire shield" ? "rgb(var(--up))" : "rgb(var(--edge))"} />
                <text x={cx - 52} y={cy} fontSize="15" fill={t === "Tripwire shield" ? "rgb(var(--ink))" : "rgb(var(--sub))"} fontWeight={t === "Tripwire shield" ? 600 : 400}>{t}</text></g>
            ))}
          </svg>
        </div>
      </Row>

      {/* Receipts */}
      <Row id="receipts" kicker="Proof, not promises" lead="What is real," tail="with signatures."
        lede="Every claim below links to a devnet transaction. Signed by the project's test and keeper wallets; TEST USDC has no value.">
        <div className="overflow-hidden rounded-md border border-line">
          <table className="w-full text-sm [&_td]:block sm:[&_td]:table-cell [&_thead]:hidden sm:[&_thead]:table-header-group">
            <thead className="border-b border-line bg-wash"><tr><TH>Claim</TH><TH>Evidence on devnet</TH></tr></thead>
            <tbody className="stagger [&_td]:px-4 [&_td]:py-1.5 sm:[&_td]:py-3.5 [&_tr]:block sm:[&_tr]:table-row [&_tr]:border-b [&_tr]:border-line [&_tr]:py-2 sm:[&_tr]:py-0 [&_tr:last-child]:border-0">
              <tr><td>A shield was bought, touched by a verified Pyth price, triggered and paid out</td><td className="sm:whitespace-nowrap"><Tx sig={ad.auto_buy_signature} label="buy" /> · <Tx sig={ad.trigger_signature} label="trigger" /> · <Tx sig={ad.claim_signature} label="claim" /> · <Link href={`/positions/${ad.position}`}>timeline</Link></td></tr>
              <tr><td>Autopilot bought it for the owner without custody (SPL delegate), then was revoked</td><td className="sm:whitespace-nowrap"><Tx sig={ad.arm_signature} label="arm" /> · <Tx sig={ad.revoke_signature} label="revoke" /></td></tr>
              <tr><td>&quot;Wait for a wick, then buy and prove it&quot; is refused (<span className="font-mono">{dep.attack_tx.error}</span>)</td><td><Tx sig={dep.attack_tx.signature} /></td></tr>
              <tr><td>Buying a level the price is already past is refused (<span className="font-mono">{dep.refused_tx.error}</span>)</td><td><Tx sig={dep.refused_tx.signature} /></td></tr>
              <tr><td>The program, and the tests that run against its compiled binary</td><td className="sm:whitespace-nowrap"><a href={`https://solscan.io/account/${dep.program_id}?cluster=devnet`} className="font-mono" target="_blank" rel="noreferrer">{short(dep.program_id, 6)} ↗</a> · {results.total_passed} pass, {results.total_failed} fail</td></tr>
            </tbody>
          </table>
        </div>
      </Row>

      {/* Phoenix */}
      {gap ? (
        <Row id="phoenix" kicker="Your venue, side by side" lead="Your perp liquidates on its mark." tail="Tripwire pays on Pyth." flush
          lede="The gap between the two is basis risk. Read your Phoenix position on the trade screen or in Autopilot: Tripwire converts Phoenix's own liquidation price into the matching Pyth strike, with a buffer.">
          <dl className="cells stagger grid-cols-1 sm:grid-cols-3">
            {[["Phoenix SOL perp mark (mainnet, read-only)", `$${fmt6(phx!.available ? phx!.mark_1e6 : 0n, 2)}`], ["Pyth SOL/USD (what Tripwire pays on)", `$${fmt6(spot!, 2)}`], ["Gap right now", gap]].map(([k, v]) => (
              <div key={k} className="cell py-8 text-center"><dt className="text-sm text-sub">{k}</dt><dd className="mt-2 font-mono text-3xl font-semibold">{v}</dd></div>
            ))}
          </dl>
          <p className="px-4 py-4 text-center font-mono text-xs text-sub">Phoenix public API, read {phx!.fetched_at.slice(11, 16)} UTC · read-only, nothing is signed</p>
        </Row>
      ) : null}

      {/* Why Solana */}
      <Row id="why-solana" kicker="Why it lives on Solana" lead="The rules live on chain," tail="not on our server." flush side
        lede="Each of these is a property of the program and the chain, not a promise from us. The numbers were measured on devnet.">
        <ul className="cells stagger grid-cols-1 sm:grid-cols-2">
          {[
            ["One transaction to buy", "Price check, premium, fee and collateral lock in one atomic transaction: about 41,000 compute units and a 5,000-lamport fee, measured on devnet."],
            ["The oracle is checked on chain", "The program reads a Full-verified Pyth price, and refuses any proof published before your purchase or after expiry."],
            ["No server has to be trusted to pay", "Triggering is permissionless until expiry + 1 hour, and claiming reads no oracle. If our keeper stops, you or anyone can trigger."],
            ["Autopilot without custody", "A capped SPL token approval lets the keeper buy for you, only within limits the program enforces. Revoke it in one transaction."],
          ].map(([t, d]) => (
            <li key={t} className="cell p-7"><h3 className="font-display text-lg font-medium tracking-tight">{t}</h3><p className="mt-2 text-sm leading-relaxed text-sub">{d}</p></li>
          ))}
        </ul>
      </Row>

      {/* What this is not */}
      <Row id="not" kicker="What this is not" lead="Straight answers" tail="to fair questions." side
        lede="The objections we expect, answered before they are raised. Where the honest answer is a limit, it says so.">
        <div className="stagger divide-y divide-line overflow-hidden rounded-md border border-line bg-paper">
          {[
            ["Does it stop my liquidation?", "No. Your perp venue liquidates on its own rules. Tripwire pays a fixed amount after a verified touch, so you are compensated."],
            ["Is this a perp or leverage?", "No. It is one-touch protection: you pay once, you can never owe more, and nothing about the shield can be liquidated."],
            ["What if your keeper goes down?", "Triggering is permissionless. The app's Trigger button, or anyone, can submit the Pyth proof until expiry + 1 hour."],
            ["What if Pyth is stale?", "Buying pauses (the buy price must be under 60 s old), and the strike buffer widens as the price ages. Payouts already earned are not affected."],
            ["Can the admin take the collateral?", "Not through any instruction: withdrawals can only move funds above the locked payouts, and pausing stops new buys only, never trigger or claim. Upgrading the program needs 2 of 2 signatures from a Squads multisig. Honest caveat: both keys belong to the author, so it stops one stolen key, not us."],
            ["My venue liquidates on its mark, not Pyth. Does that matter?", "Yes, that gap is basis risk. If you trade on Phoenix, read your position: Tripwire takes Phoenix's own liquidation price, shifts it by today's Phoenix−Pyth gap and adds a 0.3% buffer toward the price, so the shield is touched first. A gap wider than the buffer during a wick can still leave a liquidation without a payout."],
            ["Why is a close level expensive?", "Because it is likely to be touched. The model prices the chance of a touch; pick a level near your liquidation price, not near spot."],
            ["Is this real money?", "Not yet: Solana devnet, TEST USDC with no value, admin-funded vault, unaudited. Everything else is the real program."],
          ].map(([q, a]) => (
            <details key={q} className="faq group px-5 py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">{q}<span aria-hidden="true" className="font-mono text-sub group-open:rotate-45">+</span></summary>
              <p className="mt-2 text-sm leading-relaxed text-sub">{a}</p>
            </details>
          ))}
        </div>
      </Row>

      {/* Hackathon submission: what the brief asks a submission to state (wedge, what is new, open-source parts, videos) */}
      <Row id="submission" kicker="Hackathon submission" lead="One wedge," tail="built during the hackathon." side
        lede="Solana Perps and Prediction Markets hackathon. A new project: nothing here existed before Dec 2, 2026.">
        <div className="stagger grid overflow-hidden rounded-md border border-line bg-paper sm:grid-cols-2">
          {([
            ["The wedge", <>Prediction markets: a <b>new market design</b> (one-touch SOL/USD shields with a fixed USDC payout) with <b>on-chain oracle resolution</b> (a verified Pyth price, checked by the program), built for perp traders&apos; liquidation risk. Supported by a keeper and Autopilot, a rule-based buying bot.</>],
            ["Built during the hackathon", <>Everything, from scratch, Dec 2–8, 2026: the Solana program, {results.total_passed} Rust tests, the keeper, this app and the docs. The idea of an agent that spends only within a user-set rule follows the author&apos;s earlier EVM project MandateGuard; no code was reused.</>],
            ["Open-source components", <>Anchor, the Pyth Solana receiver SDK and Hermes client, @solana/web3.js, @solana/spl-token, the Solana wallet adapter, Next.js, React and Tailwind CSS, used under their own licences (Apache-2.0, MIT and others). <a href={`${REPO}#open-source-components`} target="_blank" rel="noreferrer">Full list with versions ↗</a></>],
            ["Source and proof", <>MIT licensed on <a href={REPO} target="_blank" rel="noreferrer">GitHub ↗</a>. The deployed program matches the repo build (<a href={`${REPO}/blob/main/docs/PROOFS.md`} target="_blank" rel="noreferrer">hash check ↗</a>); every claim above has a devnet signature on <Link href="/proof">/proof</Link>.</>],
            ...(VIDEOS.length ? [["Videos", <>{VIDEOS.map(([label, url], i) => <span key={url}>{i ? " · " : ""}<a href={url} target="_blank" rel="noreferrer">{label} ↗</a></span>)}</>] as const] : []),
          ] as const).map(([h, body]) => (
            <div key={h} className="border-b border-line p-5 last:border-0 sm:[&:nth-child(odd)]:border-r">
              <p className="font-semibold">{h}</p>
              <p className="mt-2 text-sm leading-relaxed text-sub">{body}</p>
            </div>
          ))}
        </div>
      </Row>

      {/* Try it */}
      <Row id="try" kicker="Try it in two minutes" lead="From zero to a shield," tail="on devnet.">
        <div className="overflow-hidden rounded-md border border-line">
          <table className="w-full text-sm">
            <thead className="hidden border-b border-line bg-wash sm:table-header-group"><tr><TH>Step</TH><TH>Do this</TH><TH>You should see</TH></tr></thead>
            <tbody className="stagger">
              {[
                ["01", <>Set Phantom or Solflare to <b>Devnet</b>, connect</>, "Your address in the header"],
                ["02", <>Press <b>Get test funds</b> on <Link href="/proof#faucet">/proof</Link></>, "0.02 devnet SOL and 1,000 TEST USDC"],
                ["03", <>On <Link href="/trade">/trade</Link>, read <b>What you are signing</b>, press <b>Buy shield</b></>, "A signature, and your shield in /positions"],
                ["04", <>If SOL touches: <b>Trigger</b> (or the keeper does), then <b>Claim</b></>, "The fixed payout in your wallet"],
              ].map(([n, d, s]) => (
                <tr key={String(n)} className="block border-b border-line py-2 last:border-0 sm:table-row sm:py-0"><td className="block px-4 py-1 font-mono text-sub sm:table-cell sm:py-3.5">{n}</td><td className="block px-4 py-1 sm:table-cell sm:py-3.5">{d}</td><td className="block px-4 py-1 text-sub sm:table-cell sm:py-3.5"><span className="sm:hidden">You should see: </span>{s}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-center text-xs text-sub">No wallet? <Link href="/trade">/trade</Link>, <Link href={`/positions/${ad.position}`}>a paid-out shield</Link> and <Link href="/proof">/proof</Link> all work read-only.</p>
      </Row>

      {/* Close: left-aligned, with a line drawing of the idea (a wire, a wick that touches it) */}
      <section className="xrow cv grid items-center gap-10 px-4 py-20 sm:px-8 lg:grid-cols-[1.4fr_0.6fr]">
        <div className="sr-l">
          <h2 className="text-4xl leading-[1.04] sm:text-6xl"><span className="ink">Known worst case.</span> <span className="text-sub">Fixed payout if it touches.</span></h2>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link href="/trade" className="btn-primary px-6 no-underline hover:no-underline"><Roll>Open the app</Roll></Link>
            <a href={REPO} target="_blank" rel="noreferrer" className="btn-ghost px-6 no-underline hover:no-underline"><Roll>Source on GitHub ↗</Roll></a>
          </div>
          <p className="mt-6 text-xs text-sub">Devnet only · TEST USDC has no value · unaudited · not financial advice · {results.total_passed} Rust tests, MIT licensed</p>
        </div>
        <svg viewBox="0 0 320 220" className="sr mx-auto h-auto w-full max-w-sm" aria-hidden="true">
          {[40, 80, 120, 160].map((r) => <circle key={r} cx="160" cy="150" r={r} fill="none" stroke="rgb(var(--line))" />)}
          <line x1="0" x2="320" y1="150" y2="150" stroke="rgb(var(--up))" strokeDasharray="5 4" />
          <polyline points="0,60 50,72 90,58 130,96 160,150 182,84 230,70 270,78 320,64" fill="none" stroke="rgb(var(--ink))" strokeWidth="1.6" strokeLinejoin="round" />
          <circle cx="160" cy="150" r="5" fill="rgb(var(--up))" />
        </svg>
      </section>
    </div>
  );
}
