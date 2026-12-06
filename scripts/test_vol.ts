// Realised-vol tests (scripts/lib/vol.ts): exact annualisation, gap handling, window gates, clamps, write rule.
import Decimal from "decimal.js";
import { realisedVol, shouldWrite, BUCKET_SECS, type Sample } from "./lib/vol";

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) { fails++; console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
};
const T0 = 1_800_000_000 - (1_800_000_000 % BUCKET_SECS);

/** Alternating x(1+u), x/(1+u) every 5 min: every |log return| = ln(1+u) exactly. */
function zigzag(hours: number, u: string, start = T0): Sample[] {
  const out: Sample[] = []; const up = new Decimal(1).plus(u);
  let p = new Decimal(150);
  for (let i = 0; i <= (hours * 3600) / BUCKET_SECS; i++) {
    out.push({ t: start + i * BUCKET_SECS, p1e6: BigInt(p.mul(1e6).toDecimalPlaces(0).toFixed()) });
    p = i % 2 === 0 ? p.mul(up) : p.div(up);
  }
  return out;
}
const expectBps = (u: string) => new Decimal(1).plus(u).ln().abs().mul(new Decimal(31_536_000).div(BUCKET_SECS).sqrt()).mul(10_000).toDecimalPlaces(0).toNumber();

// 1. 24 h zigzag of +-0.2%: closed form sqrt(ln(1.002)^2 * 105120) = 64.8%
{
  const s = zigzag(24, "0.002"); const r = realisedVol(s, s[s.length - 1].t);
  const want = expectBps("0.002");
  if (!r.ok) { fails++; console.error("FAIL zigzag not ok", r); }
  else if (Math.abs(r.raw_bps - want) > 1) { fails++; console.error(`FAIL zigzag bps ${r.raw_bps} want ${want}`); } // 1e6 rounding of prices
  else eq("zigzag returns", r.returns, 288 - 1);
}
// 2. flat price -> 0, clamped up to 30%
{ const s = zigzag(8, "0"); const r = realisedVol(s, s[s.length - 1].t); eq("flat", r.ok && [r.raw_bps, r.bps, r.clamped], [0, 3000, true]); }
// 3. wild +-3% every 5 min -> far above 200%, clamped down
{ const s = zigzag(8, "0.03"); const r = realisedVol(s, s[s.length - 1].t); eq("wild clamp", r.ok && [r.bps, r.clamped], [20000, true]); }
// 4. less than 6 h of samples -> not ok
{ const s = zigzag(5, "0.002"); const r = realisedVol(s, s[s.length - 1].t); eq("short window", r.ok, false); }
// 5. a 2 h keeper outage is skipped, not counted as one huge return
{
  const a = zigzag(6, "0.002"); const b = zigzag(6, "0.002", a[a.length - 1].t + 7200).map((x) => ({ ...x, p1e6: x.p1e6 * 2n }));
  const r = realisedVol([...a, ...b], b[b.length - 1].t);
  if (!r.ok || Math.abs(r.raw_bps - expectBps("0.002")) > 1) { fails++; console.error("FAIL gap skipped", r); }
}
// 6. only the newest 24 h count
{
  const old = zigzag(12, "0.03"); const recent = zigzag(24, "0.002", old[old.length - 1].t + BUCKET_SECS * 300);
  const r = realisedVol([...old, ...recent], recent[recent.length - 1].t);
  if (!r.ok || Math.abs(r.raw_bps - expectBps("0.002")) > 1) { fails++; console.error("FAIL window", r); }
}
// 7. several samples per bucket: the last one in each bucket is used
{
  const s = zigzag(8, "0.002").flatMap((x) => [{ t: x.t + 1, p1e6: 1n }, { t: x.t + 2, p1e6: x.p1e6 }]);
  const r = realisedVol(s, s[s.length - 1].t);
  if (!r.ok || Math.abs(r.raw_bps - expectBps("0.002")) > 1) { fails++; console.error("FAIL bucket", r); }
}
// 8. write rule: hourly and only on a change of 1 vol point or more
eq("write ok", shouldWrite(6500, 8000, 0, 3600), true);
eq("write too soon", shouldWrite(6500, 8000, 100, 3600), false);
eq("write tiny change", shouldWrite(7950, 8000, 0, 99999), false);

if (fails) { console.error(`realised vol: ${fails} failed`); process.exit(1); }
console.log("realised vol OK: exact annualisation, 5-min buckets, gaps skipped, 6 h / 24 h window, [30%, 200%] clamp, hourly write rule");
