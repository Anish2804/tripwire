// /guard (L1 Autopilot) server side: the wallet's rule and delegation, the "estimated cost if triggered now",
// and the Arm transaction [create TEST USDC account if missing, create_or_update_rule, SPL ApproveChecked].
// Revoke is built in the browser (works without this server). Same decision logic as the keeper agent.
import { PublicKey } from "@solana/web3.js";
import {
  createApproveCheckedInstruction, createAssociatedTokenAccountIdempotentInstruction, getAccount, getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import * as c from "../../../scripts/lib/client";
import { dangerPrice, eligibleSeries, inDangerZone, ruleState } from "../../../scripts/lib/autopilot";
import { devnet, getInputs } from "./cache";
import { buildAndSimulate } from "./tx";
import { explain } from "../shared/errors";

const U64 = /^[0-9]{1,19}$/;
const parseKey = (s: unknown): PublicKey | null => { try { return new PublicKey(String(s)); } catch { return null; } };
const big = (v: unknown, dflt?: bigint): bigint | null => (v === undefined || v === null || v === "" ? dflt ?? null : U64.test(String(v)) ? BigInt(String(v)) : null);

export interface RuleParams { perp_is_long: boolean; liq_price: bigint; trigger_distance_bps: bigint; min_horizon_secs: bigint; payout: bigint; max_total_cost: bigint }

export function parseParams(q: Record<string, unknown>): RuleParams | { error: string; message: string } {
  const side = String(q.side ?? "");
  if (side !== "long" && side !== "short") return { error: "BadRequest", message: "side must be long or short (the side of your perp)." };
  const liq = big(q.liq_price), d = big(q.trigger_distance_bps, 600n), h = big(q.min_horizon_secs, 28_800n), payout = big(q.payout), max = big(q.max_total_cost);
  if (!liq || liq <= 0n) return { error: "BadRequest", message: "Enter your perp's liquidation price." };
  if (d === null || d < 1n || d > 3_000n) return { error: "BadRequest", message: "Danger distance must be between 0.01% and 30%." };
  if (h === null || h < 600n || h > 691_200n) return { error: "BadRequest", message: "Minimum protection horizon must be between 10 minutes and 8 days." };
  if (!payout || payout < 1_000_000n || payout > 1_000_000_000n) return explain("PayoutOutOfRange")!;
  if (max === null || max <= 0n || max > payout) return { error: "BadRequest", message: "Maximum cost must be more than 0 and at most the payout." };
  return { perp_is_long: side === "long", liq_price: liq, trigger_distance_bps: d, min_horizon_secs: h, payout, max_total_cost: max };
}

/** Cheapest shield the agent could buy for these settings if SOL were at the danger-zone edge now (or at spot if
 *  already inside). Uses live series, vault and sigma; the program re-checks everything at fire time. */
export async function estimate(p: RuleParams) {
  const { inputs: i, live_error } = await getInputs();
  const spot = c.pythTo1e6(i.oracle.price, i.oracle.expo);
  const rule = { ...p, trigger_distance_bps: Number(p.trigger_distance_bps), min_horizon_secs: Number(p.min_horizon_secs) };
  const edge = dangerPrice(rule);
  const inZone = inDangerZone(rule, spot);
  const at = inZone ? spot : edge;
  const series = i.series.map((s) => ({ ...s, key: s.key }));
  const mk = { sigmaBps: BigInt(i.market.sigma_bps), locked: i.vault.locked, vaultBalance: i.vault.balance, maxUtilBps: BigInt(i.vault.max_util_bps), feeBps: BigInt(i.vault.fee_bps) };
  // ignore the cost cap for the estimate itself, then report whether the cap would allow it
  const all = eligibleSeries({ ...rule, max_total_cost: p.payout }, series, at, i.chain_time, mk);
  const best = all[0];
  return {
    mode: i.mode, live_error, spot_1e6: spot.toString(), danger_price_1e6: edge.toString(), in_danger_zone_now: inZone,
    evaluated_at_1e6: at.toString(),
    estimate: best ? {
      series: best.series.key, kind: best.series.kind, strike_1e6: best.series.strike.toString(), expiry_ts: best.series.expiry_ts.toString(),
      premium: best.quote.premium.toString(), fee: best.quote.fee.toString(), total: best.quote.total.toString(),
      touch_probability_1e6: best.quote.p1e6.toString(), within_max_cost: best.quote.total <= p.max_total_cost,
    } : null,
    eligible_count: all.length,
    agent: i.vault.keeper,
  };
}

/** The wallet's rule (if any) and the SPL delegation on its TEST USDC account. */
export async function ruleOf(ownerStr: string) {
  const owner = parseKey(ownerStr);
  if (!owner) return { status: 400, body: { error: "BadRequest", message: "owner must be a wallet address." } };
  const conn = await devnet();
  const { inputs: i } = await getInputs();
  const mint = new PublicKey(i.vault.usdc_mint);
  const ata = getAssociatedTokenAddressSync(mint, owner);
  const [r, tok] = await Promise.all([
    c.fetchDecoded<c.Rule>(conn, "Rule", c.rulePda(owner)).catch(() => null),
    getAccount(conn, ata, "confirmed").catch(() => null),
  ]);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const authority = c.authorityPda();
  return {
    status: 200,
    body: {
      owner: owner.toBase58(), rule_address: c.rulePda(owner).toBase58(), authority: authority.toBase58(), agent_default: i.vault.keeper,
      rule: r ? {
        state: ruleState(r, now), agent: r.agent.toBase58(), perp_is_long: r.perp_is_long, liq_price_1e6: r.liq_price.toString(),
        trigger_distance_bps: r.trigger_distance_bps, min_horizon_secs: r.min_horizon_secs, payout: r.payout.toString(),
        max_total_cost: r.max_total_cost.toString(), expiry_ts: r.expiry_ts.toString(),
      } : null,
      token: tok ? {
        address: ata.toBase58(), balance: tok.amount.toString(),
        delegate: tok.delegate?.toBase58() ?? null, delegated_amount: tok.delegatedAmount.toString(),
        delegate_is_tripwire: !!tok.delegate && tok.delegate.equals(authority),
      } : null,
    },
  };
}

/** Arm = ONE transaction: [create ATA if missing, create_or_update_rule, ApproveChecked(max_total_cost) to the Authority PDA]. */
export async function buildArm(body: Record<string, unknown>) {
  const wallet = parseKey(body.wallet);
  if (!wallet) return { status: 400, body: { error: "BadRequest", message: "wallet must be a valid address." } };
  const p = parseParams(body);
  if ("error" in p) return { status: 400, body: p };
  const { inputs: i } = await getInputs();
  if (i.mode !== "LIVE") return { status: 503, body: explain("Snapshot") ?? { error: "Snapshot", message: "Devnet is unreachable right now." } };
  const agent = new PublicKey(i.vault.keeper); // the Tripwire keeper is the agent
  const expiresIn = big(body.rule_expiry_secs, 7n * 86_400n);
  if (expiresIn === null || expiresIn < 600n || expiresIn > 30n * 86_400n) return { status: 400, body: { error: "BadRequest", message: "Rule lifetime must be between 10 minutes and 30 days." } };
  const mint = new PublicKey(i.vault.usdc_mint);
  const ata = getAssociatedTokenAddressSync(mint, wallet);
  const ixs = [
    createAssociatedTokenAccountIdempotentInstruction(wallet, ata, wallet, mint),
    c.ix("create_or_update_rule", { owner: wallet, market: c.marketPda("SOL/USD"), rule: c.rulePda(wallet) }, {
      agent, perp_is_long: p.perp_is_long, liq_price: p.liq_price, trigger_distance_bps: Number(p.trigger_distance_bps),
      min_horizon_secs: Number(p.min_horizon_secs), payout: p.payout, max_total_cost: p.max_total_cost,
      expiry_ts: BigInt(Math.floor(Date.now() / 1000)) + expiresIn,
    }),
    createApproveCheckedInstruction(ata, mint, c.authorityPda(), wallet, p.max_total_cost, 6),
  ];
  const b = await buildAndSimulate(wallet, ixs, 120_000);
  if ("error" in b) return { status: 409, body: b };
  return { status: 200, body: { ...b, rule: c.rulePda(wallet).toBase58(), agent: agent.toBase58(), approved: p.max_total_cost.toString() } };
}
