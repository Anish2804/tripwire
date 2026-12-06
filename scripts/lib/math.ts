// Exact bigint port of programs/tripwire/src/math.rs (integer-only, 1e6 fixed point).
// Parity with Rust/Python is tested by scripts/test_math.ts against tests/vectors/pricing.json.
import vectors from "../../tests/vectors/pricing.json";

export const ONE = 1_000_000n;
export const ONE12 = 1_000_000_000_000n;
export const BPS = 10_000n;
export const YEAR_SECS = 31_536_000n;
export const P_MIN = 10_000n;
export const P_MAX = 950_000n;
export const MIN_PREMIUM = 10_000n;
export const PHI_TABLE: bigint[] = (vectors.table as number[]).map((x) => BigInt(x)); // scipy-generated, == Rust PHI_TABLE

const absDiff = (a: bigint, b: bigint) => (a > b ? a - b : b - a);
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

export function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const y = (x + n / x) / 2n;
    if (y >= x) return x;
    x = y;
  }
}

/** |ln(spot/strike)| in 1e12, or null if more than 30% away. */
export function lnDist1e12(spot: bigint, strike: bigint): bigint | null {
  if (spot <= 0n || strike <= 0n) throw new Error("InvalidConfig");
  const diff = absDiff(spot, strike);
  if (diff * BPS > spot * 3_000n) return null;
  const y = (diff * ONE12) / (spot + strike);
  const y2 = (y * y) / ONE12;
  const y3 = (y2 * y) / ONE12;
  const y5 = (y3 * y2) / ONE12;
  return 2n * (y + y3 / 3n + y5 / 5n);
}

export function sigmaSqrtTau1e6(sigmaBps: bigint, tauSecs: bigint): bigint {
  const sqrtTau = isqrt((tauSecs * ONE12) / YEAR_SECS);
  return max((sigmaBps * 100n * sqrtTau) / ONE, 1n);
}

export function touchProb1e6(spot: bigint, strike: bigint, sigmaBps: bigint, tauSecs: bigint): bigint {
  const ln = lnDist1e12(spot, strike);
  if (ln === null) return P_MIN;
  const x = ln / sigmaSqrtTau1e6(sigmaBps, tauSecs);
  const i = x / 100_000n;
  let p: bigint;
  if (i >= 40n) p = PHI_TABLE[40];
  else {
    const hi = PHI_TABLE[Number(i)], lo = PHI_TABLE[Number(i) + 1];
    p = hi - ((hi - lo) * (x % 100_000n)) / 100_000n;
  }
  return min(max(p, P_MIN), P_MAX);
}

/** null = the program would revert with UtilizationCapExceeded. */
export function utilizationMultBps(locked: bigint, payout: bigint, vaultBalance: bigint, maxUtilBps: bigint): bigint | null {
  if (vaultBalance === 0n) return null;
  const used = (locked + payout) * BPS;
  if (used > vaultBalance * maxUtilBps) return null;
  const util = ceilDiv(used, vaultBalance);
  return util <= 5_000n ? BPS : BPS + ((util - 5_000n) * 5_000n) / 3_000n;
}

export function premium(p1e6: bigint, payout: bigint, multBps: bigint): bigint {
  const raw = ceilDiv(p1e6 * payout * multBps, ONE * BPS);
  return max(min(raw, (payout * 9_500n) / BPS), MIN_PREMIUM);
}

export const fee = (prem: bigint, feeBps: bigint) => ceilDiv(prem * feeBps, BPS);

export interface Quote { p1e6: bigint; multBps: bigint; premium: bigint; fee: bigint; total: bigint }

export function quote(a: {
  spot: bigint; strike: bigint; sigmaBps: bigint; tauSecs: bigint; payout: bigint;
  locked: bigint; vaultBalance: bigint; maxUtilBps: bigint; feeBps: bigint;
}): Quote | null {
  const p1e6 = touchProb1e6(a.spot, a.strike, a.sigmaBps, a.tauSecs);
  const multBps = utilizationMultBps(a.locked, a.payout, a.vaultBalance, a.maxUtilBps);
  if (multBps === null) return null;
  const prem = premium(p1e6, a.payout, multBps);
  const f = fee(prem, a.feeBps);
  return { p1e6, multBps, premium: prem, fee: f, total: prem + f };
}

/** Strike buffer the program requires for a buy price `ageSecs` old (D110, mirrors state.rs strike_buffer_bps):
 *  0.5% up to 30 s, then +0.02% per second (60 s -> 1.1%). */
export function strikeBufferBps(ageSecs: bigint = 0n): bigint {
  const stale = ageSecs > 30n ? ageSecs - 30n : 0n;
  return 50n + stale * 2n;
}

/** Buy-side checks the program enforces (side + buffer for the price's age), exact in 1e6 units. */
export function buyableSide(kind: "Down" | "Up", spot: bigint, strike: bigint, priceAgeSecs: bigint = 0n): "ok" | "WrongSideOfStrike" | "TooCloseToStrike" {
  const buf = strikeBufferBps(priceAgeSecs);
  if (kind === "Down") {
    if (spot <= strike) return "WrongSideOfStrike";
    return spot * BPS >= strike * (BPS + buf) ? "ok" : "TooCloseToStrike";
  }
  if (spot >= strike) return "WrongSideOfStrike";
  return spot * BPS <= strike * (BPS - buf) ? "ok" : "TooCloseToStrike";
}

/** Exact touch test in oracle units: Down price <= strike, Up price >= strike. */
export function touches(kind: "Down" | "Up", price: bigint, expo: number, strike1e6: bigint): boolean {
  let p = price, k = strike1e6;
  if (expo >= -6) p = price * 10n ** BigInt(expo + 6);
  else k = strike1e6 * 10n ** BigInt(-6 - expo);
  return kind === "Down" ? p <= k : p >= k;
}
