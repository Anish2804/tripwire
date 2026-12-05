"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePrepareWallet, useWallet } from "@ui/wallet";
import type { Markets, Quote, SeriesRow } from "@shared/types";
import { SHORT } from "@shared/errors";
import { localTime, parseUnits6, solscanTx, tusdc, tusdcUp, usd } from "@shared/format";
import { Cost } from "@ui/kit";
import { api, BreakerBadge, Disclaimer, ErrorBox, ModeBadge, usePoll } from "@ui/bits";
import { buildSignSend } from "@ui/sign";
import { Scenarios } from "@ui/Scenarios";

const PRESETS = [["1h", "1h"], ["8h", "Sleep 8h"], ["24h", "24h"], ["7d", "7d"]] as const;
type Tier = (typeof PRESETS)[number][0];
const SLIPPAGE_BPS = 200n; // max_cost = quoted total + 2%

export default function TradePage() {
  const wallet = useWallet();
  const prepareWallet = usePrepareWallet(); // picking a strike is buy intent: start loading the wallet code
  const { data: m, error: mErr, loading, reload } = usePoll<Markets>("/api/markets", 15_000);
  const [feedNote, setFeedNote] = useState<string | null>(null);
  // Phoenix SOL perp mark (mainnet, read-only): basis display only; Tripwire pays on Pyth.
  const { data: px } = usePoll<{ available: boolean; reason?: string; mark?: { display: string }; basis?: string; pyth?: { mode: string } }>("/api/phoenix", 30_000);
  const feedBusy = useRef(false);
  const [kind, setKind] = useState<"Down" | "Up">("Down");
  const [tier, setTier] = useState<Tier>("1h");
  const [sel, setSel] = useState<string | null>(null);
  const [payoutStr, setPayoutStr] = useState("100");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [qErr, setQErr] = useState<{ error: string; message: string } | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [result, setResult] = useState<{ signature: string; position?: string } | null>(null);
  const [buyErr, setBuyErr] = useState<{ error: string; message: string } | null>(null);

  const tierRow = m?.tiers.find((t) => t.tier === tier);
  const ladder: SeriesRow[] = useMemo(() => (tierRow?.series ?? []).filter((s) => s.kind === kind)
    .sort((a, b) => (kind === "Down" ? Number(BigInt(b.strike.value_1e6) - BigInt(a.strike.value_1e6)) : Number(BigInt(a.strike.value_1e6) - BigInt(b.strike.value_1e6)))), [tierRow, kind]);
  const selected = ladder.find((s) => s.address === sel) ?? null;

  // Pyth's devnet pusher sometimes stalls. When the price is too old to buy, ask the server to post the latest
  // Pyth update (keeper wallet pays, rate-limited server-side), so buying works even with the keeper process off.
  const breakerState = m?.mode === "LIVE" ? m.breaker.state : null;
  useEffect(() => {
    if (breakerState !== "STALE_ORACLE" || feedBusy.current) return;
    feedBusy.current = true;
    setFeedNote("Refreshing the Pyth SOL/USD price on devnet (posted by the keeper wallet)…");
    void (async () => {
      const r = await api<{ result: { status: string; reason?: string } }>("/api/feed/refresh", { method: "POST" });
      const st = r.ok ? r.data.result.status : null;
      if (st === "updated" || st === "fresh") { setFeedNote(null); await reload(); }
      else setFeedNote(r.ok ? `Could not refresh the price yet (${r.data.result.reason ?? st}). Retrying shortly.` : r.error.message);
      setTimeout(() => { feedBusy.current = false; }, 30_000);
    })();
  }, [breakerState, m?.as_of]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (breakerState === "LIVE") setFeedNote(null); }, [breakerState]);

  // default: the closest buyable strike
  useEffect(() => {
    if (selected) return;
    const first = ladder.find((s) => s.indicative.buyable) ?? ladder[0];
    setSel(first?.address ?? null);
  }, [ladder, selected]);

  const payout = parseUnits6(payoutStr);
  const payoutValid = payout !== null && payout >= 1_000_000n && payout <= 1_000_000_000n;

  useEffect(() => {
    setQuote(null); setQErr(null); setResult(null); setBuyErr(null);
    if (!selected || !payoutValid) return;
    const t = setTimeout(async () => {
      const r = await api<Quote>(`/api/quote?series=${selected.address}&payout=${payout}`);
      if (r.ok) setQuote(r.data); else setQErr(r.error);
    }, 300);
    return () => clearTimeout(t);
  }, [selected?.address, payoutStr, breakerState]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = quote?.quote ? BigInt(quote.quote.total.base_units) : null;
  const maxCost = total !== null ? total + (total * SLIPPAGE_BPS + 9_999n) / 10_000n : null;
  const canBuy = !!quote?.buyable && m?.mode === "LIVE" && maxCost !== null && !step;

  async function buy() {
    if (!selected || payout === null || maxCost === null) return;
    setBuyErr(null); setResult(null);
    const r = await buildSignSend(wallet, "/api/tx/buy", { series: selected.address, payout: payout.toString(), max_cost: maxCost.toString() }, setStep);
    setStep(null);
    if (r.ok) setResult({ signature: r.sent.signature, position: r.built.position }); else setBuyErr(r.error);
  }

  // The disclaimer renders first in every state (server HTML), so it paints at once and never moves when data arrives.
  if (!m) return (
    <div className="space-y-4">
      <Disclaimer />
      {loading ? <p className="text-sub">Loading live devnet data…</p> : <ErrorBox error={mErr ?? { message: "Market data is unavailable." }} />}
    </div>
  );

  const util = BigInt(m.vault.locked.base_units) * 10_000n / (BigInt(m.vault.balance.base_units) || 1n);
  const strike = selected ? BigInt(selected.strike.value_1e6) : 0n;
  const expiry = tierRow?.expiry_ts ? BigInt(tierRow.expiry_ts) : null;

  return (
    <div className="space-y-4">
      <Disclaimer />
      {/* header */}
      <section className="card">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="text-xl font-bold">SOL/USD</h1>
          <span className="text-2xl font-bold num">{m.oracle.spot.display.replace(/(\.\d{4})\d+$/, "$1")}</span>
          <span className="text-xs text-sub">Pyth mark · {m.mode === "SNAPSHOT" ? `saved snapshot, published ${localTime(BigInt(m.oracle.publish_time))}` : `published ${m.oracle.age_seconds}s ago`}{m.oracle.fully_verified ? " · fully verified" : ""}</span>
          <div className="ml-auto flex flex-wrap gap-2"><ModeBadge mode={m.mode} asOf={m.as_of} /><BreakerBadge state={m.breaker.state} /><span className="pill border-ink text-ink">DEVNET · TEST USDC</span></div>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div><div className="label">Volatility (sigma)</div><div className="num">{m.market.sigma_bps / 100}% a year · fixed default</div></div>
          <div>
            <div className="label">Vault utilisation</div>
            <div className="mt-1 h-2 w-full rounded bg-wash" role="img" aria-label={`Vault utilisation ${m.vault.utilisation}`}>
              <div className="h-2 rounded bg-ink" style={{ width: `${Math.min(100, Number(util) / 80)}%` }} />
            </div>
            <div className="num text-xs text-sub">{m.vault.utilisation} of {m.vault.max_utilisation} cap · {m.vault.locked.display} locked</div>
          </div>
          <div><div className="label">Vault</div><div className="num">{m.vault.balance.display}</div></div>
        </div>
        {m.breaker.state !== "LIVE" ? <p className="mt-2 text-sm font-semibold text-warn">{m.breaker.message}</p> : null}
        {feedNote ? <p className="mt-1 text-xs text-sub">{feedNote}</p> : null}
        {/* space reserved (3 lines on phones) so the line arriving after the price never pushes the ticket down */}
        <p className="mt-2 min-h-[3.5rem] text-xs text-sub sm:min-h-[2.5rem]">
          <span className="pill mr-1 border-sub text-sub">PHOENIX MAINNET · READ-ONLY</span>
          {!px ? <>Reading the Phoenix SOL perp mark…</> : px.available && px.mark
              ? <>SOL perp mark <b className="num text-ink">{px.mark.display.replace(/(\.\d{4})\d+$/, "$1")}</b> · basis vs Pyth <b className="num text-ink">{px.basis}</b>{px.pyth?.mode === "SNAPSHOT" ? " (against the saved snapshot)" : ""}. Display only: Tripwire pays on the Pyth price, not on Phoenix.</>
              : <>Phoenix mark unavailable right now ({px.reason}).</>}
        </p>
      </section>

      <div className="grid gap-4 md:grid-cols-5">
        {/* selection */}
        <section className="card min-w-0 space-y-4 md:col-span-3">
          <div>
            <div className="label mb-1">Protect a</div>
            <div className="grid grid-cols-2 gap-2">
              {(["Down", "Up"] as const).map((k) => (
                <button key={k} onClick={() => { setKind(k); setSel(null); }} className={`btn border ${kind === k ? (k === "Down" ? "border-down bg-down text-paper" : "border-up bg-up text-paper") : "border-edge bg-paper"}`}>
                  {k === "Down" ? "Down move (hedges a long)" : "Up move (hedges a short)"}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="label mb-1">Expiry</div>
            <div className="grid grid-cols-4 gap-2">
              {PRESETS.map(([t, label]) => (
                <button key={t} onClick={() => { setTier(t); setSel(null); }} className={`btn border ${tier === t ? "border-ink bg-ink text-paper" : "border-edge bg-paper"}`}>{label}</button>
              ))}
            </div>
            {tierRow?.expiry_ts ? <p className="mt-1 text-xs text-sub">Ends {localTime(BigInt(tierRow.expiry_ts))}</p> : null}
          </div>
          <div>
            <div className="label mb-1">Strike (cost shown per 100 TEST USDC payout)</div>
            {!tierRow?.available || ladder.length === 0 ? (
              <p className="text-sm text-sub">No live {tier} series right now. The keeper recreates the ladder every few minutes.</p>
            ) : (
              <ul className="divide-y divide-line rounded-md border border-line">
                {ladder.map((s) => (
                  <li key={s.address}>
                    <button onClick={() => { setSel(s.address); prepareWallet(); }} className={`flex w-full items-center gap-2 px-3 py-2 sm:gap-3 text-left text-sm ${sel === s.address ? "bg-wash font-semibold" : ""}`}>
                      <span className="w-16 shrink-0 num sm:w-20">{s.strike.display.replace(/(\.\d{2})\d+$/, "$1")}</span>
                      <span className="w-14 shrink-0 num text-sub sm:w-16">{s.ladder_pct}</span>
                      <span className="hidden w-24 shrink-0 num text-sub sm:inline">{s.distance_from_spot} away</span>
                      <span className="min-w-0 flex-1 text-right num">
                        {s.indicative.buyable && s.indicative.quote ? `${s.indicative.quote.total.display.replace(" TEST USDC", "")} · ${s.indicative.quote.touch_probability}` : <span className="block truncate text-xs text-warn" title={s.indicative.refusal?.message}>{SHORT[s.indicative.refusal?.error ?? ""] ?? s.indicative.refusal?.message}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <label className="block">
            <span className="label">Payout if touched (1 – 1,000 TEST USDC)</span>
            <input className="input num mt-1" inputMode="decimal" value={payoutStr} onChange={(e) => setPayoutStr(e.target.value)} aria-invalid={!payoutValid} />
            {!payoutValid ? <span className="text-xs text-down">Enter an amount from 1 to 1,000 (up to 6 decimals).</span> : null}
          </label>
        </section>

        {/* ticket */}
        <section className="card min-w-0 space-y-3 md:col-span-2">
          <h2 className="font-bold">Ticket</h2>
          {!selected ? <p className="text-sm text-sub">Pick a strike.</p> : qErr ? <ErrorBox error={qErr} /> : !quote ? <p className="text-sm text-sub">Pricing…</p> : (
            <>
              {/* Only a buyable strike gets the "you pay" ticket; otherwise say why first, and mark numbers as a model estimate. */}
              {!quote.buyable && quote.refusal ? <ErrorBox error={quote.refusal} /> : null}
              {quote.buyable && quote.quote && total !== null && maxCost !== null && expiry !== null ? (
                <p className="text-sm leading-6">
                  Protect against SOL touching <b className="num">{usd(strike)}</b> before <b>{localTime(expiry)}</b>.
                  You pay <Cost v={total} bold /> now (at most <Cost v={maxCost} /> if the price moves before you sign).
                  If touched you can claim <b className="num">{tusdc(BigInt(quote.payout.base_units))}</b>.
                  If never touched you lose <Cost v={total} bold />.
                  This does not stop liquidation. Pays on a Pyth SOL/USD touch.
                </p>
              ) : null}
              {quote.buyable && quote.quote && BigInt(quote.quote.touch_probability_1e6) >= 300_000n ? (
                <p className="text-xs font-semibold text-warn">This strike is close to the price, so a touch is likely and the shield is expensive ({quote.quote.touch_probability} model touch odds).</p>
              ) : null}
              {quote.quote && !quote.buyable ? (
                <p className="text-xs font-semibold text-sub">Model estimate only, not an offer: this strike cannot be bought right now.</p>
              ) : null}
              {quote.quote ? (
                <dl className="grid grid-cols-2 gap-1 text-xs text-sub">
                  <dt>Touch probability (model)</dt><dd className="text-right num">{quote.quote.touch_probability}</dd>
                  <dt>Premium</dt><dd className="text-right num">{quote.quote.premium.display}</dd>
                  <dt>Fee (0.30%)</dt><dd className="text-right num">{quote.quote.fee.display}</dd>
                </dl>
              ) : null}
              {!wallet.connected ? <p className="text-sm text-sub">Connect Phantom or Solflare (set to devnet) to buy. Need test funds? <Link href="/proof">Faucet</Link></p> : null}
              <button className="btn-primary w-full" disabled={!canBuy || !wallet.connected} onClick={buy}>
                {step ?? (!quote.buyable ? "Not available right now" : total !== null ? `Buy shield · ${tusdcUp(total, 2)}` : "Buy shield")}
              </button>
              <p className="text-xs text-sub">One transaction: buy_shield prices against the devnet Pyth SOL/USD push feed (no price update to post). Your wallet signs; Tripwire submits it to devnet.</p>
              <ErrorBox error={buyErr} />
              {result ? (
                <div className="rounded-md border border-up bg-upbg px-3 py-2 text-sm">
                  Shield bought. <a href={solscanTx(result.signature)} target="_blank" rel="noreferrer">Transaction on Solscan</a>
                  {result.position ? <> · <Link href={`/positions/${result.position}`}>Position proof</Link></> : null} · <Link href="/positions">My positions</Link>
                </div>
              ) : null}
            </>
          )}
        </section>
      </div>

      {selected && quote?.quote ? (
        <Scenarios kind={kind} strike={strike} payout={BigInt(quote.payout.base_units)} cost={BigInt(quote.quote.total.base_units)} />
      ) : null}
    </div>
  );
}
