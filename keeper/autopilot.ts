// L1 Autopilot agent. Every 2 s: for every live Rule whose agent is this keeper, check the danger zone against
// the latest push-feed price; when inside, pick the cheapest series the program will accept and call auto_buy.
// The agent pays only the Position rent (SOL). The cost is pulled from the rule owner via the SPL delegation;
// the Position owner is the rule owner (program-enforced). Rules are re-read every 30 s and after each fire.
import { randomBytes } from "crypto";
import { Connection, Keypair } from "@solana/web3.js";
import { getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import * as c from "../scripts/lib/client";
import { listRules, readState, RuleRow, sendIxs, TxFailed } from "../scripts/lib/chain";
import { eligibleSeries, inDangerZone, ruleState } from "../scripts/lib/autopilot";
import { cache, oracle } from "./crank";
import { count, errored, hb, log, loopDone, txDone } from "./log";

const rules: { rows: RuleRow[] } = { rows: [] };
const inflight = new Set<string>();
const backoff = new Map<string, number>(); // rule -> unix ms before which we do not retry
const nowS = () => BigInt(Math.floor(Date.now() / 1000));

export async function refreshRules(conn: Connection, agent: Keypair) {
  rules.rows = await listRules(conn, agent.publicKey);
  const now = nowS();
  hb.counters.autopilot_rules_armed = rules.rows.filter((r) => ruleState(r, now) === "Armed").length;
  loopDone("autopilot_rules");
}

export async function autopilotTick(conn: Connection, agent: Keypair, mint: import("@solana/web3.js").PublicKey) {
  loopDone("autopilot");
  const px = oracle.px;
  if (!px) return;
  const now = nowS();
  const spot = c.pythTo1e6(px.price, px.expo);
  for (const r of rules.rows) {
    const key = r.key.toBase58();
    if (ruleState(r, now) !== "Armed" || inflight.has(key) || (backoff.get(key) ?? 0) > Date.now()) continue;
    if (!inDangerZone(r, spot)) continue;
    inflight.add(key);
    try {
      const st = await readState(conn); // fresh vault/market numbers for the exact quote
      const cands = eligibleSeries(r, [...cache.series.values()], st.spot1e6, st.chainTime, {
        sigmaBps: BigInt(st.market.sigma_bps), locked: st.vault.locked_usdc, vaultBalance: st.vaultBalance,
        maxUtilBps: BigInt(st.vault.max_util_bps), feeBps: BigInt(st.vault.fee_bps),
      }, st.chainTime - st.price.publishTime);
      if (!inDangerZone(r, st.spot1e6)) continue;
      if (!cands.length) {
        count("autopilot_no_eligible_series");
        log("info", "autopilot", "in danger zone but no eligible series", { rule: key, spot_1e6: st.spot1e6 });
        backoff.set(key, Date.now() + 60_000);
        continue;
      }
      const best = cands[0];
      const nonce = randomBytes(8).readBigUInt64LE(0);
      const ownerToken = getAssociatedTokenAddressSync(mint, r.owner);
      // the program would refuse (NoDelegation / insufficient funds): do not send, check again in 5 min
      const tok = await getAccount(conn, ownerToken, "confirmed").catch(() => null);
      const why = !tok ? "owner has no TEST USDC account"
        : !tok.delegate?.equals(c.authorityPda()) || tok.delegatedAmount < r.max_total_cost ? "approval missing or below max_total_cost"
        : tok.amount < best.quote.total ? "owner balance below the cost" : null;
      if (why) {
        count("autopilot_skipped");
        log("info", "autopilot", "in danger zone but cannot buy", { rule: key, reason: why });
        backoff.set(key, Date.now() + 5 * 60_000);
        continue;
      }
      log("info", "autopilot", "danger zone: auto_buy", { rule: key, owner: r.owner.toBase58(), series: best.series.key.toBase58(), strike_1e6: best.series.strike, total: best.quote.total, spot_1e6: st.spot1e6 });
      const sig = await sendIxs(conn, [c.ix("auto_buy", {
        agent: agent.publicKey, vault_state: c.vaultPda(), rule: r.key, market: c.marketPda("SOL/USD"),
        series: best.series.key, price_update: c.SOL_USD_PUSH_FEED, usdc_mint: mint, owner_token: ownerToken,
        authority: c.authorityPda(), vault_token: c.vaultTokenPda(), fee_token: c.feeTokenPda(),
        position: c.positionPda(best.series.key, r.owner, nonce),
      }, { nonce })], [agent], 200_000);
      txDone("auto_buy", sig);
      r.fired = true;
    } catch (e) {
      count("auto_buy_refused");
      errored("autopilot", e instanceof TxFailed && e.code ? new Error(`auto_buy refused: ${e.code}`) : e);
      backoff.set(key, Date.now() + 60_000);
    } finally {
      inflight.delete(key);
    }
  }
}
