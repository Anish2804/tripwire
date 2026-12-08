"use client";
// /guard: L1 Autopilot. The user sets a rule about their perp; the keeper (as the rule's agent) buys ONE shield for
// them if SOL enters the danger zone near their liquidation price. Arm = rule + SPL approval in one transaction.
// Revoke = rule revoke + SPL revoke, built and sent from the browser (works even if our servers are offline).
import { useEffect, useState } from "react";
import Link from "next/link";
import { useConnectWallet, useConnection, useWallet } from "@ui/wallet";
import { utcTime, parseUnits6, pctBps, short, solscanAccount, solscanTx, tusdc, usd } from "@shared/format";
import { api, Disclaimer, ErrorBox, ManualBadge, usePoll } from "@ui/bits";
import { buildSignSend } from "@ui/sign";
import { TxSteps, useTxSteps } from "@ui/TxSteps";
import { Cost } from "@ui/kit";
import { PriceBar } from "@ui/TripwireChart";
import { PLAIN_OTHER } from "@shared/errors";
import { PhoenixImport, plain } from "@ui/PhoenixImport";

interface Est {
  mode: string; spot_1e6: string; danger_price_1e6: string; in_danger_zone_now: boolean; evaluated_at_1e6: string; eligible_count: number; agent: string;
  estimate: null | { series: string; kind: string; strike_1e6: string; expiry_ts: string; premium: string; fee: string; total: string; touch_probability_1e6: string; within_max_cost: boolean };
}
interface Mine {
  rule_address: string; authority: string; agent_default: string;
  rule: null | { state: "Armed" | "Revoked" | "Fired" | "Expired"; agent: string; perp_is_long: boolean; liq_price_1e6: string; trigger_distance_bps: number; min_horizon_secs: number; payout: string; max_total_cost: string; expiry_ts: string };
  token: null | { address: string; balance: string; delegate: string | null; delegated_amount: string; delegate_is_tripwire: boolean };
}

const HORIZONS = [["3600", "1h"], ["28800", "Sleep 8h"], ["86400", "24h"]] as const;
const LIFETIMES = [["86400", "1 day"], ["604800", "7 days"]] as const;

function Outcome({ err, done }: { err: { error: string; message: string } | null; done: { what: string; signature: string } | null }) {
  return <>
    <ErrorBox error={err} />
    {done ? <div role="status" className="rounded-md border border-up bg-upbg px-3 py-2 text-sm">{done.what}. <a href={solscanTx(done.signature)} target="_blank" rel="noreferrer">Transaction on Solscan</a></div> : null}
  </>;
}

export default function GuardPage() {
  const wallet = useWallet();
  const connectWallet = useConnectWallet();
  const { connection } = useConnection();
  const owner = wallet.publicKey?.toBase58() ?? null;
  const { data: mine, reload } = usePoll<Mine>(owner ? `/api/guard?owner=${owner}` : null, 20_000);

  const [side, setSide] = useState<"long" | "short">("long");
  const [liqStr, setLiqRaw] = useState("");
  // D117: set when the level came from the visitor's Phoenix position; typing drops back to manual
  const [fromPhx, setFromPhx] = useState<null | { phx: string; gap: string | null; at: string }>(null);
  const setLiq = (v: string) => { setFromPhx(null); setLiqRaw(v); };
  const [distStr, setDist] = useState("6");
  const [horizon, setHorizon] = useState("28800");
  const [lifetime, setLifetime] = useState("604800");
  const [payoutStr, setPayout] = useState("100");
  const [maxStr, setMax] = useState("");
  const [est, setEst] = useState<Est | null>(null);
  const [estErr, setEstErr] = useState<{ error: string; message: string } | null>(null);
  const armTx = useTxSteps(), revokeTx = useTxSteps(true);
  const step = armTx.label ?? revokeTx.label;
  const [which, setWhich] = useState<"arm" | "revoke">("arm");
  const [done, setDone] = useState<{ what: string; signature: string } | null>(null);
  const [txErr, setTxErr] = useState<{ error: string; message: string } | null>(null);

  const liq = parseUnits6(liqStr);
  const payout = parseUnits6(payoutStr);
  const maxCost = parseUnits6(maxStr || payoutStr);
  const dist = parseUnits6(distStr); // percent with up to 2 decimals -> bps = pct * 100
  const distBps = dist !== null ? dist / 10_000n : null;
  const valid = !!liq && liq > 0n && !!payout && payout >= 1_000_000n && payout <= 1_000_000_000n
    && !!maxCost && maxCost > 0n && maxCost <= payout && !!distBps && distBps >= 1n && distBps <= 3_000n;
  const params = valid ? { side, liq_price: liq!.toString(), trigger_distance_bps: distBps!.toString(), min_horizon_secs: horizon, payout: payout!.toString(), max_total_cost: maxCost!.toString() } : null;
  const qs = params ? new URLSearchParams(params).toString() : null;

  useEffect(() => {
    setEst(null); setEstErr(null);
    if (!qs) return;
    const t = setTimeout(async () => {
      const r = await api<Est>(`/api/guard?${qs}`);
      if (r.ok) setEst(r.data); else setEstErr(r.error);
    }, 300);
    return () => clearTimeout(t);
  }, [qs]);

  async function arm() {
    if (!params) return;
    setTxErr(null); setDone(null); setWhich("arm"); revokeTx.reset(); armTx.start("Checking the transaction on devnet…");
    const r = await buildSignSend(wallet, "/api/tx/rule", { ...params, rule_expiry_secs: lifetime }, armTx.onStep);
    armTx.end(r.ok);
    if (r.ok) { setDone({ what: "Autopilot armed", signature: r.sent.signature }); void reload(); } else setTxErr(r.error);
  }
  async function revoke() {
    setTxErr(null); setDone(null); setWhich("revoke"); armTx.reset();
    if (!connection) { setTxErr({ error: "WalletNotConnected", message: PLAIN_OTHER.WalletNotConnected }); return; }
    // Revoke code (web3.js + spl-token instructions) loads on this click, not with the page.
    const { revokeInBrowser } = await import("@ui/revoke");
    const r = await revokeInBrowser(wallet, connection, !!mine?.rule, revokeTx.onStep);
    revokeTx.end(r.ok);
    if (r.ok) { setDone({ what: "Autopilot revoked and approval removed", signature: r.signature }); void reload(); } else setTxErr(r.error);
  }

  const rule = mine?.rule;
  const canRevoke = !!owner && (rule?.state === "Armed" || !!mine?.token?.delegate_is_tripwire);
  const e = est?.estimate;
  return (
    <div className="space-y-4">
      <Disclaimer />
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-xl font-bold">Autopilot</h1>
        <span className="text-sm text-sub">Buys one shield for you automatically when SOL nears your perp&apos;s liquidation price.</span>
      </div>

      {/* current rule */}
      <section className="card space-y-2">
        <h2 className="font-bold">Your rule</h2>
        {!owner ? <p className="text-sm text-sub">Connect Phantom or Solflare (devnet) to see or set your rule.</p>
          : !mine ? <p className="text-sm text-sub">Reading devnet…</p>
          : !rule ? <p className="text-sm text-sub">No rule yet.</p> : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className={`pill ${rule.state === "Armed" ? "border-up text-up" : "border-sub text-sub"}`}>{rule.state}</span>
                <span>{rule.perp_is_long ? "Long" : "Short"} perp · liquidation {usd(BigInt(rule.liq_price_1e6), 4)} <ManualBadge /></span>
              </div>
              <dl className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
                <dt className="text-sub">Buys when SOL is within</dt><dd className="num">{pctBps(BigInt(rule.trigger_distance_bps))} of liquidation</dd>
                <dt className="text-sub">Payout / max cost</dt><dd className="num">{tusdc(BigInt(rule.payout))} / <Cost v={BigInt(rule.max_total_cost)} /></dd>
                <dt className="text-sub">Shield must last at least</dt><dd className="num">{rule.min_horizon_secs / 3600} h</dd>
                <dt className="text-sub">Rule ends</dt><dd>{utcTime(BigInt(rule.expiry_ts))}</dd>
                <dt className="text-sub">Agent (only it can buy)</dt><dd className="num"><a href={solscanAccount(rule.agent)} target="_blank" rel="noreferrer">{short(rule.agent, 6)}</a>{rule.agent === mine.agent_default ? " · Tripwire keeper" : ""}</dd>
                <dt className="text-sub">TEST USDC approval</dt><dd className="num">{mine.token?.delegate_is_tripwire ? `${tusdc(BigInt(mine.token.delegated_amount), 4)} to Tripwire` : "none"}</dd>
              </dl>
              {rule.state === "Fired" ? <p className="text-sm">The rule bought its shield. <Link href={`/positions?owner=${owner}`}>See it in your positions</Link>.</p> : null}
            </>
          )}
      </section>

      {/* Revoke: always visible, distinct from Arm */}
      <section className="card space-y-2 border-down" aria-labelledby="revoke-h">
        <h2 id="revoke-h" className="font-bold">Revoke</h2>
        <p className="text-sm">Stops the rule and removes Tripwire&apos;s permission to spend your TEST USDC, in one transaction. <b>Works even if our servers are offline:</b> your wallet signs and sends it straight to Solana devnet (revoke_rule + SPL Revoke).</p>
        {!owner ? (
          <button className="btn-ghost w-full sm:w-auto" onClick={connectWallet}>Connect wallet to revoke</button>
        ) : (
          <button className="btn w-full border border-down bg-down text-paper sm:w-auto" disabled={!!step || !canRevoke} onClick={revoke}>
            {revokeTx.label ?? (canRevoke ? "Revoke Autopilot" : mine ? "Nothing to revoke" : "Reading devnet…")}
          </button>
        )}
        <TxSteps phase={revokeTx.phase} />
        {which === "revoke" ? <Outcome err={txErr} done={done} /> : null}
      </section>

      {/* rule form */}
      <div className="grid gap-4 md:grid-cols-5">
        <section className="card space-y-3 md:col-span-3">
          <h2 className="font-bold">Set a rule</h2>
          <div>
            <div className="label mb-1">My perp is</div>
            <div className="grid grid-cols-2 gap-2">
              {(["long", "short"] as const).map((k) => (
                <button key={k} onClick={() => setSide(k)} className={`btn border ${side === k ? "border-ink bg-ink text-paper" : "border-edge bg-paper"}`}>
                  {k === "long" ? "Long (buys a Drop shield)" : "Short (buys a Rise shield)"}
                </button>
              ))}
            </div>
          </div>
          <PhoenixImport onPick={(p, meta) => {
            if (!p.pyth_equivalent) return;
            setSide(p.side); setLiqRaw(plain(BigInt(p.pyth_equivalent.value_1e6)));
            setFromPhx({ phx: p.liquidation!.display, gap: meta.gap, at: meta.fetched_at.slice(11, 16) });
          }} />
          <label className="block">
            <span className="label">Liquidation price, in Pyth terms (USD) {fromPhx ? <span className="pill border-up text-up">FROM PHOENIX</span> : <ManualBadge />}</span>
            <input className="input num mt-1" inputMode="decimal" placeholder="e.g. 58.50" value={liqStr} onChange={(ev) => setLiq(ev.target.value)} />
            <span className="text-xs text-sub">{fromPhx
              ? <>Phoenix&apos;s liquidation price {fromPhx.phx}, shifted by today&apos;s Phoenix−Pyth gap ({fromPhx.gap ?? "unknown"}), read {fromPhx.at} UTC. Autopilot watches Pyth, so it uses this level. Re-read it if you change your Phoenix position; the rule does not follow it.</>
              : <>Type your venue&apos;s liquidation price, or read it from Phoenix above.</>}</span>
          </label>
          <label className="block">
            <span className="label">Buy when SOL is within this % of liquidation</span>
            <input className="input num mt-1" inputMode="decimal" value={distStr} onChange={(ev) => setDist(ev.target.value)} />
          </label>
          <div>
            <div className="label mb-1">Shield must last at least</div>
            <div className="grid grid-cols-3 gap-2">
              {HORIZONS.map(([v, l]) => <button key={v} onClick={() => setHorizon(v)} className={`btn border ${horizon === v ? "border-ink bg-ink text-paper" : "border-edge bg-paper"}`}>{l}</button>)}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="label">Payout if touched</span><input className="input num mt-1" inputMode="decimal" value={payoutStr} onChange={(ev) => setPayout(ev.target.value)} /></label>
            <label className="block"><span className="label">Max total cost</span><input className="input num mt-1" inputMode="decimal" placeholder={payoutStr} value={maxStr} onChange={(ev) => setMax(ev.target.value)} /></label>
          </div>
          <div>
            <div className="label mb-1">Rule lasts</div>
            <div className="grid grid-cols-2 gap-2">
              {LIFETIMES.map(([v, l]) => <button key={v} onClick={() => setLifetime(v)} className={`btn border ${lifetime === v ? "border-ink bg-ink text-paper" : "border-edge bg-paper"}`}>{l}</button>)}
            </div>
          </div>
          {!valid && liqStr ? <p className="text-xs text-down">Check the inputs: payout 1–1,000, max cost above 0 and at most the payout, distance 0.01–30%.</p> : null}
        </section>

        <section className="card space-y-3 md:col-span-2">
          <h2 className="font-bold">Estimated cost if triggered now</h2>
          {!valid ? <p className="text-sm text-sub">Enter your liquidation price.</p> : estErr ? <ErrorBox error={estErr} /> : !est ? <p className="text-sm text-sub">Pricing…</p> : (
            <>
              <p className="text-sm">
                SOL {usd(BigInt(est.spot_1e6), 4)} now. Autopilot buys when SOL is {side === "long" ? "at or below" : "at or above"} <b className="num">{usd(BigInt(est.danger_price_1e6), 4)}</b>
                {est.in_danger_zone_now ? <> — <b className="text-warn">already in the danger zone</b>, so it would buy within seconds of arming.</> : "."}
              </p>
              {liq ? (
                <PriceBar spot={BigInt(est.spot_1e6)}
                  label={`SOL ${usd(BigInt(est.spot_1e6), 2)} now. Autopilot buys between ${usd(BigInt(est.danger_price_1e6), 2)} and your liquidation price ${usd(liq, 2)}.${e ? ` It would buy a shield with strike ${usd(BigInt(e.strike_1e6), 2)}.` : ""}`}
                  marks={[
                    { v: liq, text: `liquidation ${usd(liq, 2)}`, tone: "down" },
                    { v: BigInt(est.danger_price_1e6), text: `buys at ${usd(BigInt(est.danger_price_1e6), 2)}`, tone: "warn" },
                    ...(e ? [{ v: BigInt(e.strike_1e6), text: `strike ${usd(BigInt(e.strike_1e6), 2)}`, tone: "up" as const }] : []),
                  ]}
                  zone={{ from: BigInt(est.danger_price_1e6), to: liq, tone: "warn", text: "danger zone" }} />
              ) : null}
              {e ? (
                <>
                  <p className="text-sm leading-6">
                    If SOL were at {usd(BigInt(est.evaluated_at_1e6), 4)} right now, the cheapest shield it could buy pays <b className="num">{tusdc(payout ?? 0n)}</b> if SOL touches <b className="num">{usd(BigInt(e.strike_1e6), 4)}</b> before {utcTime(BigInt(e.expiry_ts))}, for about <Cost v={BigInt(e.total)} bold />.
                  </p>
                  {!e.within_max_cost ? <p className="text-xs font-semibold text-warn">That is above your max total cost, so Autopilot would not buy at this price.</p> : null}
                </>
              ) : (
                <p className="text-sm text-warn">No live series fits right now (strike between your liquidation price and SOL, lasting at least {Number(horizon) / 3600} h). The keeper refreshes the ladder every few minutes; Autopilot only buys when one fits.</p>
              )}
              <p className="text-xs text-sub">Estimate from live devnet prices and the program&apos;s own pricing; the actual cost is fixed at the moment it buys and can never exceed your max total cost.</p>
            </>
          )}
          {!wallet.connected ? <button className="btn-primary w-full" onClick={connectWallet}>Connect wallet to arm</button>
            : <button className="btn-primary w-full" disabled={!valid || !!step || est?.mode !== "LIVE"} aria-busy={!!armTx.label} onClick={arm}>{armTx.label ?? "Arm Autopilot"}</button>}
          <p className="text-xs text-sub">One transaction: saves the rule and approves Tripwire to spend at most your max total cost of TEST USDC, once. Only the auto_buy instruction can use the approval, only to pay the vault, and the shield always belongs to you.</p>
          <TxSteps phase={armTx.phase} />
          {which === "arm" ? <Outcome err={txErr} done={done} /> : null}
        </section>
      </div>
    </div>
  );
}
