// Pure builders for /api/markets and /api/quote. All money is bigint in TEST USDC base units (1e6);
// prices are 1e6 USD. Quotes use the same integer math as the program (scripts/lib/math.ts, parity-tested).
import * as m from "../../../scripts/lib/math";
import { duplicatesLadder, isCustomOf } from "../../../scripts/lib/custom";
import { LADDER, tierOf } from "../../../scripts/lib/ladder";
import { fmtUsd, pythTo1e6 } from "../../../scripts/lib/client";
import { explain } from "../shared/errors";
import type { Inputs } from "./inputs";

export const DISCLAIMER = "Compensates a wick-out with fixed USDC; does not stop liquidation on your perp venue.";
export const LABELS = { network: "DEVNET", currency: "TEST USDC", note: "Devnet test tokens with no value." } as const;
const MIN_HORIZON_SECS = 600n; // program: TooLateToBuy
export const INDICATIVE_PAYOUT = 100_000_000n; // 100 TEST USDC

/** Sigma's origin, from the chain: the market was seeded with the fixed 80% default on 2026-12-04T17:36:43Z; any later
 *  upsert_market is the keeper's realised-vol writer (keeper/sigma.ts, D101), the only code that sets sigma after seeding. */
const SIGMA_SEEDED_TS = 1_796_405_803n;
export function sigmaSource(lastSigmaTs: bigint | undefined): { sigma_source: string; sigma_kind: "realised" | "default"; sigma_set_at: string | null } {
  if (lastSigmaTs === undefined || lastSigmaTs <= SIGMA_SEEDED_TS)
    return { sigma_source: "fixed 80% default set by the admin (not measured)", sigma_kind: "default", sigma_set_at: null };
  return { sigma_source: "realised SOL/USD volatility from the Pyth price, measured by the keeper over up to 24 h", sigma_kind: "realised", sigma_set_at: new Date(Number(lastSigmaTs) * 1000).toISOString() };
}

export type Breaker = "LIVE" | "STALE_ORACLE" | "UTIL_CAP" | "PAUSED" | "SNAPSHOT";

/** Best estimate of the chain clock now: chain time when read + wall time elapsed since (LIVE only). */
export function nowFor(i: Inputs): bigint {
  if (i.mode === "SNAPSHOT") return i.chain_time;
  return i.chain_time + BigInt(Math.max(0, Math.floor((Date.now() - Date.parse(i.as_of)) / 1000)));
}

/** Real age of the oracle price. In SNAPSHOT mode `nowFor` is the snapshot's own clock (so quotes replay the
 *  snapshot), which would make a day-old price look seconds old; the age shown to people uses the wall clock. */
export function oracleAgeSecs(i: Inputs, now: bigint): bigint {
  const ref = i.mode === "SNAPSHOT" ? BigInt(Math.floor(Date.now() / 1000)) : now;
  return ref - i.oracle.publish_time;
}

export function breakerOf(i: Inputs, now: bigint): Breaker {
  if (i.mode === "SNAPSHOT") return "SNAPSHOT";
  if (i.vault.paused) return "PAUSED";
  if (!i.oracle.full || now - i.oracle.publish_time > BigInt(i.vault.buy_max_age_secs)) return "STALE_ORACLE";
  if (i.vault.balance === 0n || i.vault.locked * m.BPS >= i.vault.balance * BigInt(i.vault.max_util_bps)) return "UTIL_CAP";
  return "LIVE";
}

const BREAKER_TEXT: Record<Breaker, string> = {
  LIVE: "Live: shields can be bought.",
  STALE_ORACLE: "Paused automatically: the SOL price feed is older than 60 seconds.",
  UTIL_CAP: "Paused automatically: the vault is at its 80% utilisation cap.",
  PAUSED: "Paused by the operator. Existing shields still trigger and pay.",
  SNAPSHOT: "Devnet could not be reached; showing a saved snapshot. Buying is disabled.",
};

const money = (v: bigint) => ({ base_units: v.toString(), display: `${fmtUsd(v).slice(1)} TEST USDC` });
const usd = (v: bigint) => ({ value_1e6: v.toString(), display: fmtUsd(v) });
const absBps = (a: bigint, b: bigint) => ((a > b ? a - b : b - a) * m.BPS + b / 2n) / b;
const pct = (bps: bigint) => `${bps / 100n}.${(bps % 100n).toString().padStart(2, "0")}%`;

type Row = Inputs["series"][number];

export function quoteFor(i: Inputs, s: Row, payout: bigint, now: bigint) {
  const spot = pythTo1e6(i.oracle.price, i.oracle.expo);
  const tau = s.expiry_ts - now;
  const breaker = breakerOf(i, now);
  let refusal: string | undefined;
  if (breaker === "PAUSED") refusal = "Paused";
  else if (breaker === "STALE_ORACLE") refusal = "StaleOracle";
  else if (payout < m.ONE || payout > 1_000n * m.ONE) refusal = "PayoutOutOfRange";
  else if (tau < MIN_HORIZON_SECS) refusal = "TooLateToBuy";
  else { const side = m.buyableSide(s.kind, spot, s.strike, now - i.oracle.publish_time); if (side !== "ok") refusal = side; }
  const q = tau > 0n ? m.quote({
    spot, strike: s.strike, sigmaBps: BigInt(i.market.sigma_bps), tauSecs: tau, payout,
    locked: i.vault.locked, vaultBalance: i.vault.balance, maxUtilBps: BigInt(i.vault.max_util_bps), feeBps: BigInt(i.vault.fee_bps),
  }) : null;
  if (!refusal && !q) refusal = "UtilizationCapExceeded";
  const buyable = !refusal && breaker === "LIVE";
  return {
    buyable,
    refusal: refusal ? explain(refusal) : breaker === "SNAPSHOT" ? { error: "Snapshot", message: BREAKER_TEXT.SNAPSHOT } : undefined,
    payout: money(payout),
    quote: q && {
      touch_probability_1e6: q.p1e6.toString(),
      touch_probability: pct((q.p1e6 + 50n) / 100n),
      utilisation_multiplier_bps: q.multBps.toString(),
      premium: money(q.premium), fee: money(q.fee), total: money(q.total),
    },
    seconds_to_expiry: tau.toString(),
  };
}

export function buildMarkets(i: Inputs) {
  const now = nowFor(i);
  const spot = pythTo1e6(i.oracle.price, i.oracle.expo);
  const breaker = breakerOf(i, now);
  // newest batch per tier (series sharing a tier and an expiry), as the keeper ladder creates them
  const groups = new Map<string, Row[]>();
  for (const s of i.series) {
    const t = tierOf(s.created_ts, s.expiry_ts);
    if (!t || s.expiry_ts <= now) continue;
    const k = `${t.label}:${s.expiry_ts}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const tiers = LADDER.map((t) => {
    const batches = [...groups.entries()].filter(([k]) => k.startsWith(`${t.label}:`)).map(([, g]) => g);
    const g = batches.sort((a, b) => Number(b[0].expiry_ts - a[0].expiry_ts))[0];
    if (!g) return { tier: t.label, available: false, series: [] };
    const downs = g.filter((s) => s.kind === "Down").map((s) => s.strike);
    const ups = g.filter((s) => s.kind === "Up").map((s) => s.strike);
    const centre = downs.length && ups.length
      ? (downs.reduce((a, b) => (a > b ? a : b)) + ups.reduce((a, b) => (a < b ? a : b))) / 2n : spot;
    return {
      tier: t.label,
      available: true,
      expiry_ts: g[0].expiry_ts.toString(),
      expiry_iso: new Date(Number(g[0].expiry_ts) * 1000).toISOString(),
      ladder_centre: usd(centre),
      series: [...g.map((s) => ({ s, custom: false })), ...i.series.filter((s) => isCustomOf(s.expiry_ts, g[0].expiry_ts) && s.expiry_ts > now && !duplicatesLadder(s, g)).map((s) => ({ s, custom: true }))]
        .sort((a, b) => Number(a.s.strike - b.s.strike)).map(({ s, custom }) => ({
        address: s.key,
        custom,
        series_id: s.series_id.toString(),
        kind: s.kind,
        strike: usd(s.strike),
        ladder_pct: `${s.kind === "Down" ? "-" : "+"}${pct(absBps(s.strike, centre))}`,
        distance_from_spot: pct(absBps(s.strike, spot)),
        indicative: quoteFor(i, s, INDICATIVE_PAYOUT, now),
      })),
    };
  });
  return {
    mode: i.mode,
    as_of: i.as_of,
    ...LABELS,
    disclaimer: DISCLAIMER,
    breaker: { state: breaker, message: BREAKER_TEXT[breaker] },
    program: i.program,
    market: { symbol: i.market.symbol, address: i.market.address, sigma_bps: i.market.sigma_bps, ...sigmaSource(i.market.last_sigma_ts) },
    oracle: {
      source: "Pyth push feed account (devnet)", account: i.oracle.account, spot: usd(spot),
      publish_time: i.oracle.publish_time.toString(), age_seconds: oracleAgeSecs(i, now).toString(), fully_verified: i.oracle.full,
    },
    vault: {
      address: i.vault.address, balance: money(i.vault.balance), locked: money(i.vault.locked),
      utilisation: pct(i.vault.balance === 0n ? 0n : (i.vault.locked * m.BPS) / i.vault.balance),
      max_utilisation: pct(BigInt(i.vault.max_util_bps)), active_shields: i.vault.active_count.toString(),
      fees_collected: money(i.vault.fee_balance), usdc_mint: i.vault.usdc_mint,
    },
    indicative_payout: money(INDICATIVE_PAYOUT),
    tiers,
  };
}
