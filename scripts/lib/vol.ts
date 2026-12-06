// Realised volatility of SOL/USD from Pyth price samples (the devnet push-feed account the keeper already reads).
// Replaces the fixed 80% default (A20: Pyth Benchmarks returns 404). decimal.js only: no floating-point maths.
//
// Method: resample to a 5-minute grid (last sample in each bucket), take log returns between consecutive buckets,
// skip gaps longer than MAX_GAP_SECS (keeper offline), and annualise the zero-mean realised variance per second:
//   sigma = sqrt( sum(r_i^2) / sum(dt_i) * 31_536_000 )
// The result is rounded to whole basis points and clamped to the program's range [3000, 20000] (SPEC: upsert_market).
import Decimal from "decimal.js";

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export const BUCKET_SECS = 300;
export const MAX_GAP_SECS = 900;
export const WINDOW_SECS = 86_400;
export const MIN_WINDOW_SECS = 6 * 3600;
export const MIN_RETURNS = 60;
export const SIGMA_MIN_BPS = 3_000;
export const SIGMA_MAX_BPS = 20_000;
const SECS_PER_YEAR = 31_536_000;

export type Sample = { t: number; p1e6: bigint };
export type VolResult =
  | { ok: true; raw_bps: number; bps: number; clamped: boolean; returns: number; window_secs: number; from: number; to: number }
  | { ok: false; reason: string; returns: number; window_secs: number };

/** Realised vol over the newest WINDOW_SECS of samples (unix seconds, price in 1e6 units). */
export function realisedVol(samples: Sample[], nowS: number): VolResult {
  const inWindow = samples.filter((s) => s.t > nowS - WINDOW_SECS && s.t <= nowS && s.p1e6 > 0n).sort((a, b) => a.t - b.t);
  const buckets = new Map<number, Sample>();
  for (const s of inWindow) buckets.set(Math.floor(s.t / BUCKET_SECS), s); // last sample per bucket wins
  const pts = [...buckets.values()].sort((a, b) => a.t - b.t);
  let sumSq = new D(0), sumDt = 0, n = 0;
  for (let i = 1; i < pts.length; i++) {
    const dt = pts[i].t - pts[i - 1].t;
    if (dt <= 0 || dt > MAX_GAP_SECS) continue;
    const r = new D(pts[i].p1e6.toString()).div(pts[i - 1].p1e6.toString()).ln();
    sumSq = sumSq.plus(r.mul(r)); sumDt += dt; n++;
  }
  const window = pts.length > 1 ? pts[pts.length - 1].t - pts[0].t : 0;
  if (window < MIN_WINDOW_SECS) return { ok: false, reason: `need ${MIN_WINDOW_SECS / 3600} h of samples, have ${(window / 3600).toFixed(1)} h`, returns: n, window_secs: window };
  if (n < MIN_RETURNS || sumDt === 0) return { ok: false, reason: `need ${MIN_RETURNS} returns, have ${n}`, returns: n, window_secs: window };
  const sigma = sumSq.div(sumDt).mul(SECS_PER_YEAR).sqrt();
  const raw = sigma.mul(10_000).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
  const bps = Math.min(SIGMA_MAX_BPS, Math.max(SIGMA_MIN_BPS, raw));
  return { ok: true, raw_bps: raw, bps, clamped: bps !== raw, returns: n, window_secs: window, from: pts[0].t, to: pts[pts.length - 1].t };
}

/** Write on chain only when it matters: at most hourly, and only if the change is at least MIN_CHANGE_BPS. */
export const WRITE_EVERY_SECS = 3600;
export const MIN_CHANGE_BPS = 100;
export function shouldWrite(measuredBps: number, onchainBps: number, lastSigmaTs: number, nowS: number): boolean {
  return nowS - lastSigmaTs >= WRITE_EVERY_SECS && Math.abs(measuredBps - onchainBps) >= MIN_CHANGE_BPS;
}
