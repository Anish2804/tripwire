"use client";
// Perp + shield scenario table (SPEC FRONTEND A-D). Inputs are MANUAL: no venue position is read (D39; the Phoenix mark on /trade is display only, D90).
// bigint, 1e6 fixed point. Estimates: ignore fees, funding and maintenance margin.
import { memo, useState } from "react";
import { parseUnits6, usd, usdOutcome } from "@shared/format";
import { ManualBadge } from "./bits";

const E6 = 1_000_000n;

// memo: the table re-renders only when its inputs change, not on every market poll of the page
export const Scenarios = memo(function Scenarios({ kind, strike, payout, cost }: { kind: "Down" | "Up"; strike: bigint; payout: bigint; cost: bigint }) {
  const [side, setSide] = useState<"long" | "short">(kind === "Down" ? "long" : "short");
  const [size, setSize] = useState("10");
  const [entry, setEntry] = useState("");
  const [lev, setLev] = useState("5");
  const Q = parseUnits6(size), E = parseUnits6(entry), L = parseUnits6(lev);
  const valid = Q !== null && Q > 0n && E !== null && E > 0n && L !== null && L >= E6;

  let body: React.ReactNode = <p className="text-sm text-sub">Enter your entry price to see the scenarios.</p>;
  if (valid) {
    const long = side === "long";
    const pnl = (price: bigint) => (Q! * (long ? price - E! : E! - price)) / E6;
    const collateral = (Q! * E!) / E6 * E6 / L!;
    const liq = long ? E! - (E! * E6) / L! : E! + (E! * E6) / L!;
    const liqBeforeStrike = long ? liq >= strike : liq <= strike; // liquidated before the strike is reached
    const liqTouches = long ? liq <= strike : liq >= strike; // price passes the strike on the way to liquidation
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
        <p className="mt-2 text-xs text-sub">
          Estimated liquidation price ≈ {usd(liq)} (entry × (1 {long ? "−" : "+"} 1/leverage)); collateral ≈ {usd(collateral)}.
          Estimates from your MANUAL inputs; they ignore fees, funding and maintenance margin. Your venue&apos;s numbers will differ.
        </p>
        {(long && kind === "Up") || (!long && kind === "Down") ? (
          <p className="mt-2 text-xs font-semibold text-warn">A {kind} shield pays when SOL {kind === "Down" ? "falls" : "rises"} to the strike; it does not hedge a {side} position.</p>
        ) : null}
      </>
    );
  }
  return (
    <section className="card space-y-3">
      <div className="flex items-center gap-2"><h2 className="font-bold">Your perp (optional)</h2><ManualBadge /></div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="text-sm"><span className="label">Side</span>
          <select className="input" value={side} onChange={(e) => setSide(e.target.value as "long" | "short")}><option value="long">Long</option><option value="short">Short</option></select></label>
        <label className="text-sm"><span className="label">Size (SOL)</span><input className="input num" inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} /></label>
        <label className="text-sm"><span className="label">Entry ($)</span><input className="input num" inputMode="decimal" placeholder="e.g. 64.00" value={entry} onChange={(e) => setEntry(e.target.value)} /></label>
        <label className="text-sm"><span className="label">Leverage (x)</span><input className="input num" inputMode="decimal" value={lev} onChange={(e) => setLev(e.target.value)} /></label>
      </div>
      {!valid && entry !== "" ? <p className="text-sm text-down">Size and entry must be positive numbers; leverage at least 1.</p> : null}
      {body}
    </section>
  );
});
