import type { SeriesRow } from "./chain";
// Strike ladder from SPEC "PRODUCT RULES" (percent from spot at creation; Down below, Up above).
export interface Tier { label: "1h" | "8h" | "24h" | "7d"; secs: number; pctsBps: number[]; refreshBelowSecs: number }

export const LADDER: Tier[] = [
  { label: "1h", secs: 3_600, pctsBps: [60, 100], refreshBelowSecs: 15 * 60 },
  { label: "8h", secs: 8 * 3_600, pctsBps: [100, 300, 500], refreshBelowSecs: 2 * 3_600 },
  { label: "24h", secs: 86_400, pctsBps: [300, 500, 900, 1_200], refreshBelowSecs: 6 * 3_600 },
  { label: "7d", secs: 7 * 86_400, pctsBps: [500, 900, 1_200], refreshBelowSecs: 86_400 },
];

const CENT = 10_000n;
export function strikeFor(spot1e6: bigint, kind: "Down" | "Up", bps: number): bigint {
  const raw = kind === "Down" ? (spot1e6 * (10_000n - BigInt(bps))) / 10_000n : (spot1e6 * (10_000n + BigInt(bps))) / 10_000n;
  return ((raw + CENT / 2n) / CENT) * CENT; // nearest cent
}

/** Tier of a series. Duration is approximate: expiry is computed off-chain once per batch, created_ts is the
 * chain clock when each create_series landed (observed drift up to ~70 s). Tiers are far apart, so +-10 min is safe. */
export const TIER_TOLERANCE_SECS = 600n;
export const tierOf = (createdTs: bigint, expiryTs: bigint) => LADDER.find((t) => {
  const d = expiryTs - createdTs - BigInt(t.secs);
  return d <= TIER_TOLERANCE_SECS && d >= -TIER_TOLERANCE_SECS;
});

/** Percent label of a series relative to its tier group's centre (mid of the smallest Down/Up pair). */
export function pctLabel(strike: bigint, centre: bigint): string {
  const bps = ((strike > centre ? strike - centre : centre - strike) * 10_000n + centre / 2n) / centre;
  return `${(Number(bps) / 100).toFixed(1)}%`;
}

/** Tier groups = one ladder batch = series of the same tier sharing an expiry_ts. Returns the newest group per
 * tier (latest expiry). Groups are sorted so g[0] has the earliest created_ts. */
export function latestGroups(series: SeriesRow[]): Map<string, SeriesRow[]> {
  const groups = new Map<string, SeriesRow[]>();
  for (const s of series) {
    const tier = tierOf(s.created_ts, s.expiry_ts);
    if (!tier) continue;
    const k = `${tier.label}:${s.expiry_ts}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const latest = new Map<string, SeriesRow[]>();
  for (const [k, g] of groups) {
    g.sort((a, b) => Number(a.created_ts - b.created_ts));
    const label = k.split(":")[0];
    const cur = latest.get(label);
    if (!cur || g[0].expiry_ts > cur[0].expiry_ts) latest.set(label, g);
  }
  return latest;
}

/** Cap drift refreshes to once an hour per tier (each series locks 0.00052 SOL rent; 20 min burned ~34 series/h). */
export const MIN_TIER_REFRESH_SECS = 60n * 60n;

/** Why a tier needs a new batch now, or null. Shared by the keeper process and the hosted keeper tick (D109). */
export function needsRefresh(t: Tier, g: SeriesRow[] | undefined, spot: bigint, now: bigint): string | null {
  if (!g) return "missing";
  const remaining = g[0].expiry_ts - now;
  if (remaining < BigInt(t.refreshBelowSecs)) return `expiring (${remaining}s left)`;
  if (g.length < t.pctsBps.length * 2) return null; // partial batch (crash mid-ladder): wait for expiry
  const mid = centre(g);
  if (mid && now - g[0].created_ts >= MIN_TIER_REFRESH_SECS) {
    const driftBps = ((spot > mid ? spot - mid : mid - spot) * 10_000n) / mid;
    if (driftBps * 2n > BigInt(t.pctsBps[0])) return `spot drifted ${driftBps} bps from $${mid / 1_000_000n}.${(mid % 1_000_000n).toString().padStart(6, "0")}`;
  }
  return null;
}

/** Centre of a group = mid of its smallest Down/Up pair (= spot at creation, to the cent). */
export function centre(g: SeriesRow[]): bigint | null {
  const downs = g.filter((s) => s.kind === "Down").map((s) => s.strike);
  const ups = g.filter((s) => s.kind === "Up").map((s) => s.strike);
  if (!downs.length || !ups.length) return null;
  return (downs.reduce((a, b) => (a > b ? a : b)) + ups.reduce((a, b) => (a < b ? a : b))) / 2n;
}

