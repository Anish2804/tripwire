"use client";
// Perp + shield scenario table (SPEC FRONTEND A-D). Inputs are MANUAL, or read from the visitor's real Phoenix SOL
// position (D117: mainnet, read-only), in which case Phoenix's own liquidation price replaces the leverage estimate.
// bigint, 1e6 fixed point. Estimates: ignore fees, funding and maintenance margin.
import { memo, useState } from "react";
import { parseUnits6, sideName, usd, usdOutcome } from "@shared/format";
import { ManualBadge } from "./bits";
import { PhoenixImport, plain, type PhoenixPos } from "./PhoenixImport";

const E6 = 1_000_000n;

// memo: the table re-renders only when its inputs change, not on every market poll of the page
export type VenuePick = { p: PhoenixPos; meta: { gap: string | null; buffer_bps: string; fetched_at: string } };

// `picked` / `onPicked`: the page keeps the last Phoenix read, so it survives this table remounting when the shield
// side or strike changes (the table only renders with a quote).
export const Scenarios = memo(function Scenarios({ kind, strike, payout, cost, onSuggest, picked, onPicked }: {
  kind: "Down" | "Up"; strike: bigint; payout: bigint; cost: bigint;
  onSuggest?: (kind: "Down" | "Up", strike: bigint) => void; picked?: VenuePick | null; onPicked?: (v: VenuePick | null) => void;
}) {
  const [side, setSide] = useState<"long" | "short">(picked ? picked.p.side : kind === "Down" ? "long" : "short");
  const [size, setSize] = useState(picked ? plain(BigInt(picked.p.size.value_1e6)) : "10");
  const [entry, setEntry] = useState(picked ? plain(BigInt(picked.p.entry.value_1e6)) : "");
  const [lev, setLev] = useState("5");
  // set when the inputs came from Phoenix; any manual edit drops back to the estimate
  const toVenue = (v: VenuePick) => ({ liq: BigInt(v.p.liquidation!.value_1e6), suggested: v.p.suggested_strike, gap: v.meta.gap, buffer_bps: v.meta.buffer_bps, at: v.meta.fetched_at.slice(11, 16) });
  const [venue, setVenue] = useState<null | ReturnType<typeof toVenue>>(picked ? toVenue(picked) : null);
  const manual = <T,>(set: (v: T) => void) => (v: T) => { if (venue) { setVenue(null); onPicked?.(null); } set(v); };
  const pick = (p: PhoenixPos, meta: VenuePick["meta"]) => {
    setSide(p.side); setSize(plain(BigInt(p.size.value_1e6))); setEntry(plain(BigInt(p.entry.value_1e6)));
    setVenue(toVenue({ p, meta })); onPicked?.({ p, meta });
  };
  const Q = parseUnits6(size), E = parseUnits6(entry), L = parseUnits6(lev);
  const valid = Q !== null && Q > 0n && E !== null && E > 0n && (venue !== null || (L !== null && L >= E6));

  let body: React.ReactNode = <p className="text-sm text-sub">Enter your entry price to see the scenarios.</p>;
  if (valid) {
    const long = side === "long";
    const pnl = (price: bigint) => (Q! * (long ? price - E! : E! - price)) / E6;
    // from Phoenix: its liquidation price, and the collateral at risk = the loss from entry to that price
    const liq = venue ? venue.liq : long ? E! - (E! * E6) / L! : E! + (E! * E6) / L!;
    const collateral = venue ? (Q! * (long ? E! - liq : liq - E!)) / E6 : (Q! * E!) / E6 * E6 / L!;
    const liqBeforeStrike = long ? liq >= strike : liq <= strike; // liquidated before the strike is reached
    // price passes the strike on the way to liquidation: only when the shield is on the liquidation side
    // (Down for a long, Up for a short); a long's liquidation never touches an Up strike, and the reverse
    const matched = long === (kind === "Down");
    const liqTouches = matched && (long ? liq <= strike : liq >= strike);
    const sh = payout - cost;
    const perpAt = (price: bigint) => (liqBeforeStrike ? -collateral : pnl(price));
    const away = long ? E! + (E! > strike ? E! - strike : strike - E!) : E! - (E! > strike ? E! - strike : strike - E!);
    const rows: [string, bigint, bigint, string][] = [
      ["A · Wick to the strike, recovers to entry", liqBeforeStrike ? -collateral : 0n, sh, liqBeforeStrike ? "Your liquidation price is reached before the strike: the perp is liquidated." : "Perp ends flat; shield pays."],
      ["B · Wick to the strike and stays there", perpAt(strike), sh, "Perp loss at the strike; shield offsets part."],
      ["C · Liquidation", -collateral, liqTouches ? sh : -cost, liqTouches ? "Price passes the strike on the way to liquidation, so the shield pays." : "Liquidation happens before the strike is touched: the shield pays NOTHING."],
      ["D · Never touched, price moves your way", pnl(away), -cost, `Example: SOL at ${usd(away)}. Shield expires; you lose its cost.`],
    ];
    body = (
      <>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-sub"><th className="py-1 pr-2">Scenario</th><th className="pr-2 text-right">Perp</th><th className="pr-2 text-right">Shield</th><th className="text-right">Net</th></tr></thead>
            <tbody>
              {rows.map(([name, perp, shield, note]) => (
                <tr key={name} className="border-t border-line align-top">
                  <td className="py-2 pr-2"><div className="font-semibold">{name}</div><div className="text-xs text-sub">{note}</div></td>
                  <td className={`pr-2 text-right num ${perp < 0n ? "text-down" : ""}`}>≈ {usd(perp)}</td>
                  <td className={`pr-2 text-right num ${shield < 0n ? "text-down" : "text-up"}`}>{usdOutcome(shield)}</td>
                  <td className={`text-right num font-semibold ${perp + shield < 0n ? "text-down" : ""}`}>≈ {usd(perp + shield)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {venue ? (
          <div className="mt-2 space-y-2 text-xs">
            <p className="text-sub">Liquidation price <b className="num text-ink">{usd(liq)}</b> is Phoenix&apos;s own figure for this position (read {venue.at} UTC). Phoenix liquidates on its mark; Tripwire pays on Pyth (gap now {venue.gap ?? "unknown"}).</p>
            {venue.suggested ? (
              <p className="flex flex-wrap items-center gap-2 rounded border border-line bg-wash px-3 py-2">
                <span>Strike that matches it on Pyth: <b className="num">{venue.suggested.display}</b> {venue.suggested.kind === "Down" ? "drop" : "rise"} <span className="text-sub">(today&apos;s gap + {Number(venue.buffer_bps) / 100}% buffer toward the price)</span></span>
                {!venue.suggested.listable
                  ? <span className="text-sub">Outside the {venue.suggested.range.lo}–{venue.suggested.range.hi} range a shield can be listed at right now (0.5–15% from SOL): your position is not close to liquidation.</span>
                  : onSuggest ? <button type="button" className="font-semibold underline" onClick={() => onSuggest(venue.suggested!.kind, BigInt(venue.suggested!.value_1e6))}>Use this strike</button> : null}
              </p>
            ) : null}
            <p className="text-sub">Not a guarantee: if the gap between Phoenix and Pyth is wider than the buffer at the moment of a wick, Phoenix can liquidate without a payout. Estimates ignore fees and funding.</p>
          </div>
        ) : (
          <p className="mt-2 text-xs text-sub">
            Estimated liquidation price ≈ {usd(liq)} (entry × (1 {long ? "−" : "+"} 1/leverage)); collateral ≈ {usd(collateral)}.
            Estimates from your MANUAL inputs; they ignore fees, funding and maintenance margin. Your venue&apos;s numbers will differ.
          </p>
        )}
        {(long && kind === "Up") || (!long && kind === "Down") ? (
          <p className="mt-2 text-xs font-semibold text-warn">A {sideName(kind)} shield pays when SOL {kind === "Down" ? "falls" : "rises"} to the strike; it does not hedge a {side} position.</p>
        ) : null}
      </>
    );
  }
  return (
    <section className="card space-y-3">
      <div className="flex items-center gap-2"><h2 className="font-bold">Your perp (optional)</h2>{venue ? <span className="pill border-up text-up">FROM PHOENIX</span> : <ManualBadge />}</div>
      <PhoenixImport compact onPick={pick} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="text-sm"><span className="label">Side</span>
          <select className="input" value={side} onChange={(e) => manual(setSide)(e.target.value as "long" | "short")}><option value="long">Long</option><option value="short">Short</option></select></label>
        <label className="text-sm"><span className="label">Size (SOL)</span><input className="input num" inputMode="decimal" value={size} onChange={(e) => manual(setSize)(e.target.value)} /></label>
        <label className="text-sm"><span className="label">Entry ($)</span><input className="input num" inputMode="decimal" placeholder="e.g. 64.00" value={entry} onChange={(e) => manual(setEntry)(e.target.value)} /></label>
        <label className="text-sm"><span className="label">Leverage (x)</span><input className="input num" inputMode="decimal" value={venue ? "Phoenix" : lev} disabled={!!venue} onChange={(e) => manual(setLev)(e.target.value)} /></label>
      </div>
      {!valid && entry !== "" ? <p className="text-sm text-down">Size and entry must be positive numbers; leverage at least 1.</p> : null}
      {body}
    </section>
  );
});
