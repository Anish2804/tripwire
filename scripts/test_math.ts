// Parity: scripts/lib/math.ts (TypeScript, bigint) vs tests/vectors/pricing.json (Python reference,
// which Rust already matches exactly). Exits non-zero on any mismatch.
import vectors from "../tests/vectors/pricing.json";
import * as m from "./lib/math";

let checked = 0;
const fail = (msg: string) => { console.error("MISMATCH", msg); process.exit(1); };
for (const r of vectors.touch as Record<string, number | null | string>[]) {
  const s = BigInt(r.spot as number), k = BigInt(r.strike as number), tau = BigInt(r.tau as number), sig = BigInt(r.sigma_bps as number);
  const ln = m.lnDist1e12(s, k);
  if ((ln === null) !== (r.ln_1e12 === null) || (ln !== null && ln !== BigInt(r.ln_1e12 as number))) fail(`ln ${JSON.stringify(r)} got ${ln}`);
  if (m.sigmaSqrtTau1e6(sig, tau) !== BigInt(r.sst_1e6 as number)) fail(`sst ${JSON.stringify(r)}`);
  if (m.touchProb1e6(s, k, sig, tau) !== BigInt(r.p_1e6 as number)) fail(`p ${JSON.stringify(r)}`);
  checked++;
}
for (const r of vectors.util as Record<string, number | null>[]) {
  const got = m.utilizationMultBps(BigInt(r.locked!), BigInt(r.payout!), BigInt(r.balance!), BigInt(r.max_util_bps!));
  if ((got === null) !== (r.mult_bps === null) || (got !== null && got !== BigInt(r.mult_bps!))) fail(`util ${JSON.stringify(r)}`);
  checked++;
}
for (const r of vectors.premium as Record<string, number>[]) {
  const pr = m.premium(BigInt(r.p_1e6), BigInt(r.payout), BigInt(r.mult_bps));
  if (pr !== BigInt(r.premium) || m.fee(pr, 30n) !== BigInt(r.fee)) fail(`premium ${JSON.stringify(r)}`);
  checked++;
}
// The first live devnet buy (docs/PROOFS.md): spot $64.091251, strike $61.13, tau 86,319 s -> p 258864, fee 777.
const q = m.quote({ spot: 64_091_251n, strike: 61_130_000n, sigmaBps: 8_000n, tauSecs: 86_319n, payout: 1_000_000n, locked: 0n, vaultBalance: 50_000_000_000n, maxUtilBps: 8_000n, feeBps: 30n })!;
if (q.p1e6 !== 258_864n || q.premium !== 258_864n || q.fee !== 777n) fail(`devnet buy ${JSON.stringify(q, (_, v) => String(v))}`);
console.log(`TS math parity OK: ${checked} vectors + the live devnet buy match exactly`);
