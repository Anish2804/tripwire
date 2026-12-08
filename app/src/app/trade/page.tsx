"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useConnectWallet, usePrepareWallet, useWallet } from "@ui/wallet";
import type { Markets, Quote, SeriesRow } from "@shared/types";
import { SHORT } from "@shared/errors";
import { fmt6, utcTime, parseUnits6, pctBps, solscanTx, tusdc, tusdcUp, usd } from "@shared/format";
import { Cost, ExplorerLink, InlineStatus, Skeleton } from "@ui/kit";
import { TripwireChart } from "@ui/TripwireChart";
import { usePriceHistory } from "@ui/priceHistory";
import { Countdown } from "@ui/Countdown";
import { customRange } from "@lib/custom";
import { api, BreakerBadge, Disclaimer, ErrorBox, ModeBadge, usePoll } from "@ui/bits";
import { buildSignSend } from "@ui/sign";
import { MIN_SOL, readFunds, solText, type Funds } from "@ui/funds";
import { TxSteps, useTxSteps } from "@ui/TxSteps";
import { Scenarios, type VenuePick } from "@ui/Scenarios";

const PRESETS = [["1h", "1h"], ["8h", "Sleep 8h"], ["24h", "24h"], ["7d", "7d"]] as const;
type Tier = (typeof PRESETS)[number][0];
const SLIPPAGE_BPS = 200n; // max_cost = quoted total + 2%

/** Before asking the wallet to sign: refuse in plain English if the wallet cannot pay (read from devnet). */
function fundsRefusal(f: Funds, maxCost: bigint): { error: string; message: string } | null {
  if (f.sol === 0n && f.usdc === 0n) return { error: "NoDevnetFunds", message: "This wallet holds no devnet SOL and no TEST USDC. If your wallet is set to mainnet, switch it to Devnet; either way, get free test funds from the faucet on /proof." };
  if (f.sol < MIN_SOL) return { error: "InsufficientSol", message: `This wallet has ${solText(f.sol)} devnet SOL; a buy needs about ${solText(MIN_SOL)} SOL for the position account and fees. Get some from the faucet on /proof.` };
  if (f.usdc < maxCost) return { error: "InsufficientTestUsdc", message: `This wallet has ${fmt6(f.usdc)} TEST USDC; this shield can cost up to ${tusdcUp(maxCost, 6)} (the quote plus 2%). Get more from the faucet on /proof or lower the payout.` };
  return null;
}
const PAYOUTS = ["10", "50", "100"] as const;
/** Ladder rows quote a 100 TEST USDC payout, so cost / payout in bps = total / 10,000 (rounded up: a cost). */
const costPct = (total100: bigint) => pctBps((total100 + 9_999n) / 10_000n);

// Phoenix SOL perp mark (mainnet, read-only): the basis against Pyth, which Tripwire pays on. Its own component, so its
// 30 s poll re-renders this line only. Space reserved (3 lines on phones) so it never pushes content down.
function PhoenixLine() {
  const { data: px } = usePoll<{ available: boolean; reason?: string; mark?: { display: string }; basis?: string; pyth?: { mode: string } }>("/api/phoenix", 30_000);
  return (
    <p className="mt-2 min-h-[3.5rem] text-xs text-sub sm:min-h-[2.5rem]">
      <span className="pill mr-1 border-sub text-sub">PHOENIX MAINNET · READ-ONLY</span>
      {!px ? <>Reading the Phoenix SOL perp mark…</> : px.available && px.mark
          ? <>SOL perp mark <b className="num text-ink">{px.mark.display.replace(/(\.\d{4})\d+$/, "$1")}</b> · basis vs Pyth <b className="num text-ink">{px.basis}</b>{px.pyth?.mode === "SNAPSHOT" ? " (against the saved snapshot)" : ""}. Tripwire pays on the Pyth price, not on Phoenix: read your Phoenix position below to get the matching strike.</>
          : <>Phoenix mark unavailable right now ({px.reason}).</>}
    </p>
  );
}

/** Custom strike: any cent-level strike 0.5–15% from SOL on the right side, for this expiry (D102). The server
 *  creates the series on devnet with the keeper wallet (create_series), then it is bought like any listed strike. */
function CustomStrike({ kind, tier, spot, onAdded, preset }: { kind: "Down" | "Up"; tier: Tier; spot: bigint; onAdded: (series: string) => void; preset?: { v: string; n: number } | null }) {
  const [v, setV] = useState("");
  const [open, setOpen] = useState(false);
  // D117: a strike suggested from the visitor's Phoenix position opens the box with the value filled in
  useEffect(() => { if (preset) { setV(preset.v); setOpen(true); setMsg(null); } }, [preset]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; sig?: string } | null>(null);
  const { lo, hi } = customRange(kind, spot); // exactly the strikes the server accepts (tested in scripts/test_custom.ts)
  async function add() {
    setBusy(true); setMsg(null);
    const r = await api<{ created: boolean; series: string; signature?: string }>("/api/series/custom", { method: "POST", body: JSON.stringify({ kind, tier, strike: v }) });
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: r.error.message }); return; }
    setMsg({ ok: true, text: r.data.created ? "Strike added on devnet by the keeper wallet. Selecting it…" : "That strike already exists. Selecting it…", sig: r.data.signature });
    onAdded(r.data.series);
  }
  return (
    <details id="custom-strike-box" className="mt-2 text-sm" open={open} onToggle={(e) => { setOpen((e.target as HTMLDetailsElement).open); setMsg(null); }}>
      <summary className="cursor-pointer text-sub">Need a different strike?</summary>
      <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (!busy && v.trim()) void add(); }}>
        <label htmlFor="custom-strike" className="sr-only">Custom {kind === "Down" ? "drop" : "rise"} strike in USD</label>
        <span className="text-sub">$</span>
        <input id="custom-strike" className="input num w-28" inputMode="decimal" placeholder={fmtCents(kind === "Down" ? hi : lo)} value={v} onChange={(e) => setV(e.target.value)} aria-describedby="custom-help" />
        <button type="submit" className="btn border border-edge bg-paper px-3" disabled={busy || !v.trim()} aria-busy={busy}>{busy ? "Adding…" : "Add strike"}</button>
      </form>
      <p id="custom-help" className="mt-1 text-xs text-sub">
        {kind === "Down" ? "Drop" : "Rise"} strikes from <span className="num">${fmtCents(lo)}</span> to <span className="num">${fmtCents(hi)}</span> (0.5–15% from SOL), same {tier} expiry. Created on devnet by the keeper wallet.
      </p>
      {msg ? <p role="status" className={`text-xs ${msg.ok ? "text-up" : "text-down"}`}>{msg.text} {msg.sig ? <a href={solscanTx(msg.sig)} target="_blank" rel="noreferrer">Transaction</a> : null}</p> : null}
    </details>
  );
}
/** 1e6 USD units (whole cents) -> "57.25". */
const fmtCents = (v: bigint) => { const c = v / 10_000n; return `${c / 100n}.${(c % 100n).toString().padStart(2, "0")}`; };

export default function TradePage() {
  const wallet = useWallet();
  const prepareWallet = usePrepareWallet(); // picking a strike is buy intent: start loading the wallet code
  const connectWallet = useConnectWallet();
  const { data: m, error: mErr, loading, reload } = usePoll<Markets>("/api/markets", 15_000);
  const [feedNote, setFeedNote] = useState<string | null>(null);
  const feedBusy = useRef(false);
  const history = usePriceHistory(m ?? null);
  const [kind, setKind] = useState<"Down" | "Up">("Down");
  // Opens on Sleep 8h (audit 2 #12): its default strike is a few percent away, so the first price shown is a small
  // share of the payout, not the ~50% of a 1h strike 0.6% away.
  const [tier, setTier] = useState<Tier>("8h");
  // D117: "Use this strike" from the Phoenix position: switch side if needed and fill the custom-strike box
  const [preset, setPreset] = useState<{ v: string; n: number } | null>(null);
  const [venuePick, setVenuePick] = useState<VenuePick | null>(null);
  // a Phoenix position read on this page: keep it, and show the shield that matches its side (Down for a long)
  const onPicked = useCallback((v: VenuePick | null) => {
    setVenuePick(v);
    if (v) { const k = v.p.side === "long" ? "Down" : "Up"; if (k !== kind) { setKind(k); setSel(null); } }
  }, [kind]);
  const suggest = useCallback((k: "Down" | "Up", v: bigint) => {
    setKind(k); setSel(null);
    setPreset((p) => ({ v: fmtCents(v), n: (p?.n ?? 0) + 1 }));
    requestAnimationFrame(() => document.getElementById("custom-strike-box")?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }, []);
  const [sel, setSel] = useState<string | null>(null);
  const [pendingSel, setPendingSel] = useState<string | null>(null); // a custom strike just added, until /api/markets lists it
  const [payoutStr, setPayoutStr] = useState("100");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteKey, setQuoteKey] = useState(0); // bumped to fetch a new quote after a "price moved" refusal
  const keepBuyErr = useRef(false); // that one re-quote keeps the refusal on screen
  const [qErr, setQErr] = useState<{ error: string; message: string } | null>(null);
  const tx = useTxSteps();
  const step = tx.label;
  const [result, setResult] = useState<{ signature: string; position?: string } | null>(null);
  const [buyErr, setBuyErr] = useState<{ error: string; message: string } | null>(null);
  // First load only: if the default (8h drop) has no buyable strike, open on the nearest expiry/direction that has
  // one. Done during render (React re-renders before painting), so the first painted frame is already final: no shift.
  const [picked, setPicked] = useState(false);
  const [autoNote, setAutoNote] = useState<string | null>(null);
  if (m && m.mode === "LIVE" && !picked) {
    setPicked(true);
    // a row picked on the home page arrives as /trade?series=<address>: open on that exact shield if it is still listed
    const want = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("series") : null;
    const hit = want ? m.tiers.flatMap((x) => x.series.map((s) => ({ t: x.tier as Tier, s }))).find((x) => x.s.address === want) : undefined;
    if (hit) { setTier(hit.t); setKind(hit.s.kind as "Down" | "Up"); setSel(hit.s.address); }
    else if (want) setAutoNote("The shield you picked is no longer listed (its expiry may have rolled over), so the page opened on the default strike.");
    const ok = (t: Tier, k: "Down" | "Up") => !!m.tiers.find((x) => x.tier === t)?.series.some((s) => s.kind === k && s.indicative.buyable);
    if (!hit && !ok(tier, kind)) {
      outer: for (const k of [kind, kind === "Down" ? "Up" : "Down"] as const) for (const [t, label] of PRESETS) if (ok(t, k)) {
        setTier(t); setKind(k); setSel(null);
        setAutoNote(`No ${tier} ${kind === "Down" ? "drop" : "rise"} strike could be bought when the page opened, so it opened on ${label} ${k === "Down" ? "drop" : "rise"}.`);
        break outer;
      }
    }
  }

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

  // default: the closest buyable strike with model touch odds under 30% (the same line as the "expensive" warning),
  // else the closest buyable one. Unbuyable strikes are shown disabled with their reason.
  useEffect(() => {
    if (!pendingSel) return;
    if (ladder.some((s) => s.address === pendingSel)) { setSel(pendingSel); setPendingSel(null); return; }
    const t = setTimeout(() => { void reload(); }, 3_000); // another server instance may still hold the 30 s cache
    return () => clearTimeout(t);
  }, [ladder, pendingSel]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (selected || pendingSel) return;
    const buyable = ladder.filter((s) => s.indicative.buyable && s.indicative.quote);
    const pick = buyable.find((s) => BigInt(s.indicative.quote!.touch_probability_1e6) < 300_000n) ?? buyable[0];
    if (pick) setSel(pick.address);
  }, [ladder, selected, pendingSel]);

  const payout = parseUnits6(payoutStr);
  const payoutValid = payout !== null && payout >= 1_000_000n && payout <= 1_000_000_000n;

  useEffect(() => {
    setQuote(null); setQErr(null); setResult(null); if (keepBuyErr.current) keepBuyErr.current = false; else { setBuyErr(null); tx.reset(); }
    if (!selected || !payoutValid) return;
    const t = setTimeout(async () => {
      const r = await api<Quote>(`/api/quote?series=${selected.address}&payout=${payout}`);
      if (r.ok) setQuote(r.data); else setQErr(r.error);
    }, 250);
    return () => clearTimeout(t);
  }, [selected?.address, payoutStr, breakerState, quoteKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = quote?.quote ? BigInt(quote.quote.total.base_units) : null;
  const maxCost = total !== null ? total + (total * SLIPPAGE_BPS + 9_999n) / 10_000n : null;
  const canBuy = !!quote?.buyable && m?.mode === "LIVE" && maxCost !== null && !step;

  async function buy() {
    if (!selected || payout === null || maxCost === null) return;
    setBuyErr(null); setResult(null); tx.start();
    // one balance read per Buy press, through the app's /api/funds; if it fails, the server's simulation still
    // refuses an unpayable transaction with a plain-English reason
    const f = wallet.publicKey ? await readFunds(wallet.publicKey).catch(() => null) : null;
    const refusal = f ? fundsRefusal(f, maxCost) : null;
    if (refusal) { tx.end(false); setBuyErr(refusal); return; }
    const r = await buildSignSend(wallet, "/api/tx/buy", { series: selected.address, payout: payout.toString(), max_cost: maxCost.toString() }, tx.onStep);
    tx.end(r.ok);
    if (!r.ok && r.error.error === "SlippageExceeded") {
      // nothing was sent; fetch a fresh quote so the next press uses the new price
      setBuyErr({ error: r.error.error, message: "The price moved and the shield now costs more than your maximum. Nothing was sent. A new quote is shown below: check it and press Buy again." });
      keepBuyErr.current = true;
      setQuoteKey((k) => k + 1);
      return;
    }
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
  // the selected series' own expiry (a custom strike ends 1 s before its ladder batch), else the batch's
  const expiry = quote && selected && quote.series.address === selected.address ? BigInt(quote.series.expiry_ts) : tierRow?.expiry_ts ? BigInt(tierRow.expiry_ts) : null;
  const spot = BigInt(m.oracle.spot.value_1e6);
  const stale = m.breaker.state !== "LIVE";
  const buyable = !!quote?.buyable && !!quote.quote && total !== null && maxCost !== null;
  const anyBuyable = ladder.some((s) => s.indicative.buyable);
  // Not connected: the button connects (always available, and its label never changes while data loads).
  const ctaDisabled = wallet.connected ? !canBuy : false;
  const ctaLabel = step ?? (!wallet.connected ? "Connect wallet to buy" : !quote || !selected ? "Buy shield" : !quote.buyable ? "Not available right now"
    : total !== null ? `Buy shield · ${tusdcUp(total, 2)}` : "Buy shield");
  const onCta = () => { if (wallet.connected) void buy(); else connectWallet(); };
  const cta = (className: string, compact = false) => (
    <button className={`btn-primary whitespace-nowrap ${className}`} disabled={ctaDisabled} aria-busy={!!step} onClick={onCta}>
      <span className="block w-full truncate text-center">{!compact ? ctaLabel : ctaLabel === "Connect wallet to buy" ? "Connect to buy" : ctaLabel === "Not available right now" ? "Not available" : ctaLabel.startsWith("Buy shield") ? "Buy shield" : ctaLabel}</span>
    </button>
  );

  return (
    <div className="space-y-4 pb-28 lg:pb-0">
      <Disclaimer />

      {/* market strip */}
      <section className="card" aria-label="SOL/USD market">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="text-xl font-bold">SOL/USD</h1>
          <span className={`text-2xl font-bold num ${stale ? "text-sub" : ""}`}>{usd(spot, 4)}</span>
          <span className="text-xs text-sub">Pyth · {m.mode === "SNAPSHOT" ? `saved snapshot, published ${utcTime(BigInt(m.oracle.publish_time))}` : `published ${m.oracle.age_seconds}s ago`}{m.oracle.fully_verified ? " · fully verified" : ""}</span>
          <div className="ml-auto flex flex-wrap gap-2"><ModeBadge mode={m.mode} asOf={m.as_of} /><BreakerBadge state={m.breaker.state} /></div>
        </div>
        {stale ? (
          <div className="mt-2"><InlineStatus tone="warn">{m.breaker.message} Price shown was published {utcTime(BigInt(m.oracle.publish_time))}.{feedNote ? ` ${feedNote}` : ""}</InlineStatus></div>
        ) : null}
        <div className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div><div className="label">Volatility (sigma)</div><div className="num" title={m.market.sigma_source}>{m.market.sigma_bps / 100}% a year · {m.market.sigma_kind === "realised" && m.market.sigma_set_at ? `measured, set ${utcTime(BigInt(Math.floor(Date.parse(m.market.sigma_set_at) / 1000)))}` : "fixed default"}</div></div>
          <div>
            <div className="label">Vault utilisation</div>
            <div className="mt-1 h-2 w-full rounded bg-wash" role="img" aria-label={`Vault utilisation ${m.vault.utilisation} of a ${m.vault.max_utilisation} cap`}>
              <div className="h-2 rounded bg-ink" style={{ width: `${Math.min(100, Number(util) / 80)}%` }} />
            </div>
            <div className="num text-xs text-sub">{m.vault.utilisation} of {m.vault.max_utilisation} cap · <span title={tusdc(BigInt(m.vault.locked.base_units), 6)}>{tusdc(BigInt(m.vault.locked.base_units))}</span> locked</div>
          </div>
          <div><div className="label">Vault</div><div className="num" title={tusdc(BigInt(m.vault.balance.base_units), 6)}>{tusdc(BigInt(m.vault.balance.base_units))}</div></div>
        </div>
        <PhoenixLine />
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        {/* ticket */}
        <section className="card min-w-0 space-y-4" aria-labelledby="ticket-h">
          <h2 id="ticket-h" className="font-bold">Buy a shield</h2>
          {autoNote ? <p className="-mt-2 text-xs text-sub">{autoNote}</p> : null}
          <div>
            <div className="label mb-1" id="dir-l">Protect against a</div>
            <div role="radiogroup" aria-labelledby="dir-l" className="grid grid-cols-2 gap-2">
              {(["Down", "Up"] as const).map((k) => (
                <button key={k} role="radio" aria-checked={kind === k} onClick={() => { setKind(k); setSel(null); setAutoNote(null); }}
                  className={`btn border ${kind === k ? (k === "Down" ? "border-down bg-down text-paper" : "border-up bg-up text-paper") : "border-edge bg-paper"}`}>
                  <span className="flex flex-col items-center leading-tight">
                    <span><span aria-hidden="true">{k === "Down" ? "↓ " : "↑ "}</span>{k === "Down" ? "Drop" : "Rise"}</span>
                    <span className="text-xs font-normal">hedges a {k === "Down" ? "long" : "short"}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="label mb-1" id="exp-l">Expiry</div>
            <div role="radiogroup" aria-labelledby="exp-l" className="grid grid-cols-4 gap-2">
              {PRESETS.map(([t, label]) => (
                <button key={t} role="radio" aria-checked={tier === t} onClick={() => { setTier(t); setSel(null); setAutoNote(null); }}
                  className={`btn whitespace-nowrap border px-1 ${tier === t ? "border-ink bg-ink text-paper" : "border-edge bg-paper"}`}>{label}</button>
              ))}
            </div>
            <p className="mt-1 min-h-[1.25rem] text-xs text-sub">{expiry !== null ? <>Ends {utcTime(expiry)} · in <Countdown to={Number(expiry)} /></> : " "}</p>
          </div>

          <div>
            <div className="label mb-1" id="strike-l">Strike · distance from SOL · cost as % of payout</div>
            {!tierRow?.available || ladder.length === 0 ? (
              <InlineStatus tone="warn">No live {tier} series right now. The keeper recreates the ladder every few minutes; try another expiry meanwhile.</InlineStatus>
            ) : (
              <div role="radiogroup" aria-labelledby="strike-l" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {ladder.map((s) => {
                  const ok = s.indicative.buyable && !!s.indicative.quote;
                  const on = sel === s.address;
                  return (
                    <button key={s.address} role="radio" aria-checked={on} disabled={!ok}
                      title={ok ? undefined : s.indicative.refusal?.message}
                      onClick={() => { setSel(s.address); prepareWallet(); }}
                      className={`flex min-h-[4.75rem] flex-col items-start justify-center rounded-md border px-3 py-2 text-left text-sm disabled:cursor-not-allowed ${on ? "border-ink bg-ink text-paper" : ok ? "border-edge bg-paper hover:bg-wash" : "border-line bg-wash"}`}>
                      <span className="font-semibold num">{usd(BigInt(s.strike.value_1e6))}{s.custom ? <span className={`ml-1 text-xs font-normal ${on ? "" : "text-sub"}`}>custom</span> : null}</span>
                      <span className={`block w-full truncate text-xs num ${on ? "" : "text-sub"}`}>{s.distance_from_spot} away</span>
                      <span className={`block w-full truncate text-xs num ${on ? "" : ok ? "text-sub" : "text-warn"}`}>
                        {ok ? `costs ${costPct(BigInt(s.indicative.quote!.total.base_units))}` : SHORT[s.indicative.refusal?.error ?? ""] ?? s.indicative.refusal?.message}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {tierRow?.available ? <CustomStrike kind={kind} tier={tier} spot={spot} preset={preset}
              onAdded={(addr) => { setPendingSel(addr); setSel(null); prepareWallet(); void reload(); }} /> : null}
          </div>

          <div>
            <label className="label" htmlFor="payout">Payout if touched (1 – 1,000 TEST USDC)</label>
            <div className="mt-1 flex gap-2">
              {PAYOUTS.map((v) => (
                <button key={v} type="button" aria-pressed={payoutStr === v} onClick={() => setPayoutStr(v)}
                  className={`btn border px-3 ${payoutStr === v ? "border-ink bg-ink text-paper" : "border-edge bg-paper"}`}>{v}</button>
              ))}
              <input id="payout" className="input num min-w-0 flex-1" inputMode="decimal" value={payoutStr} onChange={(e) => setPayoutStr(e.target.value)} aria-invalid={!payoutValid} aria-describedby="payout-err" />
            </div>
            <p id="payout-err" className="min-h-[1.25rem] text-xs text-down">{!payoutValid ? "Enter an amount from 1 to 1,000 (up to 6 decimals)." : ""}</p>
          </div>

          {/* the ticket: one plain sentence, numbers in bold; height reserved while pricing */}
          <div className="min-h-[8.5rem] space-y-2" aria-live="polite">
            {!selected ? (
              ladder.length > 0 && !anyBuyable
                ? <InlineStatus tone="warn">No {tier} {kind === "Down" ? "drop" : "rise"} strike can be bought right now ({[...new Set(ladder.map((s) => SHORT[s.indicative.refusal?.error ?? ""] ?? "unavailable"))].join(", ").toLowerCase()}). Try another expiry or direction.</InlineStatus>
                : <p className="text-sm text-sub">Pick a strike.</p>
            ) : qErr ? <ErrorBox error={qErr} /> : !quote ? (
              <div className="space-y-2 pt-1" aria-label="Pricing"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-11/12" /><Skeleton className="h-4 w-4/5" /><Skeleton className="h-4 w-2/3" /></div>
            ) : (
              <>
                {!quote.buyable && quote.refusal ? <ErrorBox error={quote.refusal} /> : null}
                {buyable && expiry !== null ? (
                  <p className="text-sm leading-6">
                    If SOL touches <b className="num">{usd(strike)}</b> before <b>{utcTime(expiry)}</b>, you can claim <b className="num">{tusdc(BigInt(quote.payout.base_units))}</b>.
                    You pay <Cost v={total!} bold /> now (at most <Cost v={maxCost!} /> if the price moves before you sign); if it never touches, that is what you lose.
                    It does not stop liquidation on your perp venue. It pays on the Pyth SOL/USD price.
                  </p>
                ) : null}
                {buyable && BigInt(quote.quote!.touch_probability_1e6) >= 300_000n ? (
                  <p className="text-xs font-semibold text-warn">This strike is close to the price, so a touch is likely and the shield is expensive ({quote.quote!.touch_probability} model touch odds).</p>
                ) : null}
                {quote.quote && !quote.buyable ? <p className="text-xs font-semibold text-sub">Model estimate only, not an offer: this strike cannot be bought right now.</p> : null}
              </>
            )}
          </div>

          {quote?.quote ? (
            <dl className="grid grid-cols-2 gap-1 text-xs text-sub">
              <dt>Touch probability (model)</dt><dd className="text-right num">{quote.quote.touch_probability}</dd>
              <dt>Premium</dt><dd className="text-right num">{quote.quote.premium.display}</dd>
              <dt>Fee (0.30%)</dt><dd className="text-right num">{quote.quote.fee.display}</dd>
              <dt className="font-semibold text-ink">Total now</dt><dd className="text-right font-semibold text-ink num">{quote.quote.total.display}</dd>
            </dl>
          ) : null}

          {buyable ? (
            <div className="rounded-md border border-line px-3 py-2 text-xs">
              <div className="font-semibold">What you are signing</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-sub">
                <li>One devnet transaction calling Tripwire&apos;s <span className="font-mono">buy_shield</span> (program <ExplorerLink account={m.program} />).</li>
                <li>It moves at most <Cost v={maxCost!} /> from your wallet to Tripwire (vault and fee account): the quote plus a 2% allowance if the price moves before you sign.</li>
                <li>It creates your position account (rent and network fee in devnet SOL) and your TEST USDC account if you have none.</li>
                <li>The price check reads the Pyth SOL/USD push feed. Your wallet signs; Tripwire&apos;s server submits it to devnet.</li>
              </ul>
            </div>
          ) : null}

          <div className="hidden lg:block">{cta("w-full")}</div>
          {!wallet.connected ? <p className="text-xs text-sub">Phantom or Solflare, set to devnet. Need test funds? <Link href="/proof#faucet">Faucet</Link></p>
            : <p className="text-xs text-sub">Your wallet should be set to Devnet. Tripwire simulates and sends this on devnet; a wallet set to mainnet may warn that it will fail, because it previews on its own network.</p>}
          <TxSteps phase={tx.phase} />
          <ErrorBox error={buyErr} />
          {buyErr && /Funds|Insufficient/.test(buyErr.error) ? <p className="text-sm"><Link href="/proof#faucet">Open the faucet</Link></p> : null}
          {result ? (
            <InlineStatus tone="up">
              Shield bought. <a href={solscanTx(result.signature)} target="_blank" rel="noreferrer">Transaction on Solscan</a>
              {result.position ? <> · <Link href={`/positions/${result.position}`}>Position proof</Link></> : null} · <Link href="/positions">My positions</Link>
            </InlineStatus>
          ) : null}
        </section>

        {/* chart and scenarios */}
        <div className="min-w-0 space-y-4">
          <section className="card" aria-labelledby="chart-h">
            <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
              <h2 id="chart-h" className="font-bold">Tripwire</h2>
              <span className="text-xs text-sub">{selected ? `${kind === "Down" ? "Drop" : "Rise"} to ${usd(strike)} · ${tier}${payoutValid ? ` · pays ${tusdc(payout!)} if touched` : ""}` : "Pick a strike to draw its line"}</span>
            </div>
            <TripwireChart points={history} spot={spot} strike={selected ? strike : null} kind={kind}
              nowTs={Math.max(Number(m.oracle.publish_time), history.length ? history[history.length - 1].t : 0)}
              expiryTs={expiry !== null ? Number(expiry) : null} payoutText={payoutValid ? tusdc(payout!) : undefined} stale={stale} />
          </section>
          {selected && quote?.quote ? (
            <Scenarios kind={kind} strike={strike} payout={BigInt(quote.payout.base_units)} cost={BigInt(quote.quote.total.base_units)} onSuggest={suggest} picked={venuePick} onPicked={onPicked} />
          ) : null}
        </div>
      </div>

      {/* phones and tablets: the one primary action stays in reach */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-paper px-4 pt-3 lg:hidden" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
        <div className="mx-auto flex max-w-5xl items-center gap-3">
          <div className="min-h-[2.5rem] min-w-0 flex-1 text-sm leading-5">
            {buyable ? <><Cost v={total!} bold /><br /><span className="text-xs text-sub">claim {fmt6(BigInt(quote!.payout.base_units))} if touched</span></>
              : <span className="text-sub">{!selected ? "Pick a strike" : !quote ? "Pricing…" : "Not available right now"}</span>}
          </div>
          {cta("w-[11.5rem] shrink-0 px-2", true)}
        </div>
      </div>
    </div>
  );
}
