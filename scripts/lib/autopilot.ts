// L1 Autopilot decision logic, shared by the keeper (keeper/autopilot.ts) and the /guard estimate.
// Mirrors the auto_buy checks in programs/tripwire/src/lib.rs exactly, in integers (1e6 USD, bigint).
import * as m from "./math";
import type { Rule, Series } from "./client";

export type Ineligible =
  | "RuleRevoked" | "RuleFired" | "RuleExpired" | "NotInDangerZone" | "NoEligibleSeries";

export const ruleState = (r: Pick<Rule, "revoked" | "fired" | "expiry_ts">, now: bigint): "Armed" | "Revoked" | "Fired" | "Expired" =>
  r.revoked ? "Revoked" : r.fired ? "Fired" : now >= r.expiry_ts ? "Expired" : "Armed";

/** long: spot <= liq*(1+d); short: spot >= liq*(1-d). */
export function inDangerZone(r: Pick<Rule, "perp_is_long" | "liq_price" | "trigger_distance_bps">, spot1e6: bigint): boolean {
  const d = BigInt(r.trigger_distance_bps);
  return r.perp_is_long ? spot1e6 * m.BPS <= r.liq_price * (m.BPS + d) : spot1e6 * m.BPS >= r.liq_price * (m.BPS - d);
}

/** The spot price at which the rule starts to fire (1e6, floor for long / ceil for short). */
export function dangerPrice(r: Pick<Rule, "perp_is_long" | "liq_price" | "trigger_distance_bps">): bigint {
  const d = BigInt(r.trigger_distance_bps);
  return r.perp_is_long ? (r.liq_price * (m.BPS + d)) / m.BPS : (r.liq_price * (m.BPS - d) + m.BPS - 1n) / m.BPS;
}

export interface Market { sigmaBps: bigint; locked: bigint; vaultBalance: bigint; maxUtilBps: bigint; feeBps: bigint }
export interface Candidate<S> { series: S; quote: m.Quote }

/** Series the program would accept for this rule at `spot` (kind, strike bound, buy side + buffer, horizon,
 *  >= 10 min to expiry, cost cap, utilisation), cheapest total first. */
export function eligibleSeries<S extends Pick<Series, "kind" | "strike" | "expiry_ts">>(
  r: Pick<Rule, "perp_is_long" | "liq_price" | "min_horizon_secs" | "payout" | "max_total_cost">,
  series: S[], spot1e6: bigint, now: bigint, mk: Market, priceAgeSecs: bigint = 0n,
): Candidate<S>[] {
  const want = r.perp_is_long ? "Down" : "Up";
  const out: Candidate<S>[] = [];
  for (const s of series) {
    if (s.kind !== want) continue;
    if (r.perp_is_long ? s.strike < r.liq_price : s.strike > r.liq_price) continue; // strike bound
    if (s.expiry_ts < now + BigInt(r.min_horizon_secs)) continue; // horizon
    if (s.expiry_ts - now < 600n) continue; // TooLateToBuy
    if (m.buyableSide(s.kind, spot1e6, s.strike, priceAgeSecs) !== "ok") continue;
    const q = m.quote({
      spot: spot1e6, strike: s.strike, sigmaBps: mk.sigmaBps, tauSecs: s.expiry_ts - now, payout: r.payout,
      locked: mk.locked, vaultBalance: mk.vaultBalance, maxUtilBps: mk.maxUtilBps, feeBps: mk.feeBps,
    });
    if (!q || q.total > r.max_total_cost) continue;
    out.push({ series: s, quote: q });
  }
  return out.sort((a, b) => (a.quote.total < b.quote.total ? -1 : a.quote.total > b.quote.total ? 1 : 0));
}

/**
 * Keeper-side fire cap (audit 2 #7). Each auto_buy makes the keeper wallet pay the new Position's rent, and TEST
 * USDC is free, so a stream of throwaway rules could drain keeper SOL. The program allows any number of fires; the
 * hosted keeper stops firing once this many Autopilot buys happened in the last hour. Counted from chain: Active
 * positions bought in the last hour by an owner whose rule (with this keeper as agent) has fired. A fired shield
 * that already triggered is not Active, so this can undercount slightly; it still bounds the drain.
 */
export const AUTOPILOT_FIRES_PER_HOUR = 6;
export function autopilotFiresLastHour(
  rules: { owner: { toBase58(): string }; fired: boolean }[], active: { owner: { toBase58(): string }; purchase_ts: bigint }[], now: bigint,
): number {
  const firedOwners = new Set(rules.filter((r) => r.fired).map((r) => r.owner.toBase58()));
  return active.filter((p) => firedOwners.has(p.owner.toBase58()) && now - p.purchase_ts < 3_600n).length;
}
