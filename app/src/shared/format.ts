// Browser-safe bigint formatting/parsing. No floating-point money anywhere (CLAUDE.md rule 2).
export const ONE = 1_000_000n;

/** "12.5" -> 12500000n (6 decimals). Returns null for anything that is not a plain non-negative decimal. */
export function parseUnits6(input: string): bigint | null {
  const s = input.trim();
  const m = s.match(/^(\d{1,12})(?:\.(\d{0,6}))?$/);
  if (!m) return null;
  return BigInt(m[1]) * ONE + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
}

/** 12500000n -> "12.50" (trims to `dp` decimals, rounding half up). */
export function fmt6(v: bigint, dp = 2): string {
  const neg = v < 0n; let a = neg ? -v : v;
  const scale = 10n ** BigInt(6 - dp);
  a = (a + scale / 2n) / scale;
  const unit = 10n ** BigInt(dp);
  const int = (a / unit).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = dp > 0 ? "." + (a % unit).toString().padStart(dp, "0") : "";
  return `${neg ? "-" : ""}${int}${frac}`;
}
/** Like fmt6 but rounds UP: a cost, fee or maximum is never shown as less than it is. 886333n, 4 -> "0.8864". */
export function fmt6Up(v: bigint, dp = 2): string {
  if (v < 0n) return "-" + fmt6(-v, dp); // negative amounts are not costs; plain rounding
  const scale = 10n ** BigInt(6 - dp);
  const a = (v + scale - 1n) / scale;
  const unit = 10n ** BigInt(dp);
  const int = (a / unit).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = dp > 0 ? "." + (a % unit).toString().padStart(dp, "0") : "";
  return `${int}${frac}`;
}
/** Signed dollar outcome rounded against the user: a loss is rounded up, a gain down; always shows "+" or "−". */
export function usdOutcome(v1e6: bigint, dp = 2): string {
  if (v1e6 < 0n) return `−$${fmt6Up(-v1e6, dp)}`;
  const scale = 10n ** BigInt(6 - dp);
  const floored = (v1e6 / scale) * scale; // gains rounded down
  return `+$${fmt6(floored, dp)}`;
}
/** A TEST USDC cost/fee/maximum, rounded up to `dp` decimals. Pair it with title={tusdc(v, 6)} for full precision. */
export const tusdcUp = (v: bigint, dp = 2) => `${fmt6Up(v, dp)} TEST USDC`;
export const usd = (v1e6: bigint, dp = 2) => (v1e6 < 0n ? `-$${fmt6(-v1e6, dp)}` : `$${fmt6(v1e6, dp)}`);
export const tusdc = (v: bigint, dp = 2) => `${fmt6(v, dp)} TEST USDC`;
export const big = (s: string | number | bigint) => BigInt(s);

export function timeLeft(secs: bigint): string {
  if (secs <= 0n) return "ended";
  const d = secs / 86_400n, h = (secs % 86_400n) / 3_600n, m = (secs % 3_600n) / 60n;
  if (d > 0n) return `${d}d ${h}h`;
  if (h > 0n) return `${h}h ${m}m`;
  return `${m}m ${secs % 60n}s`;
}

/** The on-chain side Down/Up, in the words the site uses: a Drop shield (hedges a long) or a Rise shield. */
export const sideName = (k: string) => (k === "Down" ? "Drop" : "Rise");
export const short = (s: string, n = 4) => (s.length > 2 * n + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
export const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
export const solscanAccount = (a: string) => `https://solscan.io/account/${a}?cluster=devnet`;
/** One time format for the whole site, e.g. "Dec 8, 15:15:39 UTC": the same for every visitor and on server and
 *  client (no hydration drift), and it matches Solscan and the home page. */
export const utcTime = (unix: bigint | number, seconds = true) => {
  const d = new Date(Number(unix) * 1000), iso = d.toISOString();
  return `${d.toLocaleString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}, ${iso.slice(11, seconds ? 19 : 16)} UTC`;
};
export const pctBps = (bps: bigint) => `${bps / 100n}.${(bps % 100n).toString().padStart(2, "0")}%`;
