"use client";
// "What would you get?" (D115): pick a live strike, drag the most extreme SOL price before expiry, read the result.
// Inputs are the live terms the server rendered (strike, side, cost for a 100 TEST USDC payout). The dragged price is
// the visitor's own what-if, not a forecast. All money is bigint in 6-decimal base units (CLAUDE.md rule 2); the
// slider works in whole cents, converted to bigint before any arithmetic.
import { useMemo, useState } from "react";
import Link from "next/link";
import { fmt6, fmt6Up } from "@shared/format";

export type SimRow = { id: string; kind: "Down" | "Up"; strike: string; cost: string };
const PAYOUT = 100_000_000n; // 100 TEST USDC
const CENT = 10_000n;

export function Simulator({ rows, spot }: { rows: SimRow[]; spot: string }) {
  const spot6 = BigInt(spot);
  const [pick, setPick] = useState(() => {
    const down = rows.filter((r) => r.kind === "Down");
    return (down[Math.floor(down.length / 2)] ?? rows[0]).id;
  });
  const row = rows.find((r) => r.id === pick) ?? rows[0];
  const down = row.kind === "Down";
  const strike = BigInt(row.strike);
  const cost = BigInt(row.cost);
  // slider range in cents: 12% beyond spot on the shield's side, so every listed strike is reachable
  const lo = Number(((down ? (spot6 * 88n) / 100n : spot6) / CENT));
  const hi = Number(((down ? spot6 : (spot6 * 112n) / 100n) / CENT));
  const [cents, setCents] = useState<number | null>(null);
  const atStrike = Number(strike / CENT);
  const value = cents === null ? (down ? Math.max(lo, atStrike - 30) : Math.min(hi, atStrike + 30)) : Math.min(hi, Math.max(lo, cents));
  const extreme = BigInt(value) * CENT;
  const touched = down ? extreme <= strike : extreme >= strike;
  const net = touched ? PAYOUT - cost : -cost;
  // a gain is rounded DOWN (the cost is shown rounded up), so "you pay" + "what-if" always add up to the payout
  const gain2 = (v: bigint) => fmt6((v / CENT) * CENT, 2);

  // chart: x = the extreme price over the range, y = net result (a step at the strike)
  const W = 560, H = 180, P = 28;
  const x = (c: number) => P + ((c - lo) / Math.max(1, hi - lo)) * (W - 2 * P);
  const yWin = 36, yLose = 132, yZero = 110;
  const sx = x(atStrike), vx = x(value);
  const path = down
    ? `M${P} ${yWin} H${sx} V${yLose} H${W - P}`
    : `M${P} ${yLose} H${sx} V${yWin} H${W - P}`;
  const options = useMemo(() => rows.map((r) => (
    <option key={r.id} value={r.id}>{r.kind === "Down" ? "Drop" : "Rise"} to ${fmt6(BigInt(r.strike), 2)} · costs {fmt6Up(BigInt(r.cost), 2)}</option>
  )), [rows]);

  return (
    <div className="overflow-hidden rounded-md border border-line bg-paper">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-5 py-4">
        <label className="block text-sm">
          <span className="block font-mono text-xs uppercase tracking-wider text-sub">Shield (live terms, 100 TEST USDC payout)</span>
          <select className="input mt-1 min-w-[16rem]" value={pick} onChange={(e) => { setPick(e.target.value); setCents(null); }}>{options}</select>
        </label>
        <p className="font-mono text-xs text-sub">SOL now ${fmt6(spot6, 2)}</p>
      </div>
      <div className="px-5 pt-4">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img"
          aria-label={`Payout chart: ${touched ? "the price touches the strike, the shield pays" : "the price does not reach the strike, the cost is lost"}`}>
          <line x1={P} x2={W - P} y1={yZero} y2={yZero} stroke="rgb(var(--line))" />
          <text x={P} y={yZero - 6} className="simlbl" fontSize="12" fill="rgb(var(--sub))" fontFamily="ui-monospace, monospace">0</text>
          <line x1={sx} x2={sx} y1="14" y2={H - 22} stroke="rgb(var(--up))" strokeDasharray="4 3" />
          <text x={sx + (down ? -6 : 6)} y="24" textAnchor={down ? "end" : "start"} className="simlbl" fontSize="12" fill="rgb(var(--up))" fontFamily="ui-monospace, monospace">strike ${fmt6(strike, 2)}</text>
          <path d={path} fill="none" stroke="rgb(var(--ink))" strokeWidth="2" />
          <text x={down ? P : W - P} y={yWin - 8} textAnchor={down ? "start" : "end"} className="simlbl" fontSize="12" fill="rgb(var(--up))" fontFamily="ui-monospace, monospace">+{gain2(PAYOUT - cost)}</text>
          <text x={down ? W - P : P} y={yLose + 18} textAnchor={down ? "end" : "start"} className="simlbl" fontSize="12" fill="rgb(var(--down))" fontFamily="ui-monospace, monospace">−{fmt6Up(cost, 2)}</text>
          <line x1={vx} x2={vx} y1="14" y2={H - 22} stroke="rgb(var(--sub))" />
          <circle cx={vx} cy={touched ? yWin : yLose} r="5" fill={touched ? "rgb(var(--up))" : "rgb(var(--down))"} />
          <text x={P} y={H - 4} className="simlbl" fontSize="12" fill="rgb(var(--sub))" fontFamily="ui-monospace, monospace">${fmt6(BigInt(lo) * CENT, 2)}</text>
          <text x={W - P} y={H - 4} textAnchor="end" className="simlbl" fontSize="12" fill="rgb(var(--sub))" fontFamily="ui-monospace, monospace">${fmt6(BigInt(hi) * CENT, 2)}</text>
        </svg>
        <p className="font-mono text-xs text-sub sm:hidden">Strike ${fmt6(strike, 2)} · range ${fmt6(BigInt(lo) * CENT, 2)} to ${fmt6(BigInt(hi) * CENT, 2)}</p>
        <label className="block py-3">
          <span className="flex justify-between text-sm"><span className="text-sub">{down ? "Lowest" : "Highest"} SOL price before expiry (your what-if)</span><span className="font-mono font-semibold">${fmt6(extreme, 2)}</span></span>
          <input type="range" className="mt-1 h-11 w-full cursor-pointer accent-[rgb(var(--ink))]" min={lo} max={hi} step={1} value={value}
            onChange={(e) => setCents(Number(e.target.value))} aria-label={`${down ? "Lowest" : "Highest"} SOL price before expiry`} />
        </label>
      </div>
      <dl className="grid grid-cols-2 gap-px border-t border-line bg-line text-sm sm:grid-cols-4">
        {[
          ["You pay now", fmt6Up(cost, 2)],
          ["Pays if touched", fmt6(PAYOUT, 2)],
          ["Maximum loss", `−${fmt6Up(cost, 2)}`],
          ["This what-if", `${net < 0n ? "−" : "+"}${net < 0n ? fmt6Up(-net, 2) : gain2(net)}`],
        ].map(([k, v], i) => (
          <div key={k} className="bg-paper px-5 py-3">
            <dt className="font-mono text-xs uppercase tracking-wider text-sub">{k}</dt>
            <dd className={`mt-1 font-mono font-semibold ${i === 3 ? (net < 0n ? "text-down" : "text-up") : ""}`}>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-line px-5 py-3 text-sm">
        {touched
          ? <>If SOL {down ? "drops" : "rises"} to ${fmt6(strike, 2)} even once before expiry, you claim 100 TEST USDC. It does not matter where SOL ends.</>
          : <>SOL never reaches ${fmt6(strike, 2)} in this what-if: the shield expires and you lose {fmt6Up(cost, 2)} TEST USDC, nothing more.</>}{" "}
        <Link href={`/trade?series=${row.id}`} className="font-semibold">Buy it on /trade <span className="nudge">→</span></Link>
      </p>
    </div>
  );
}
