// Hosted keeper tick (D109): ONE pass of every keeper duty, for a serverless route called about once a minute by an
// external scheduler, so the keeper does not need an always-on machine. Same rules as the keeper process
// (keeper/*.ts); differences:
//  - a ladder tier is created in ONE transaction (all its create_series instructions), so a tier is never left
//    half-built by a timeout (needsRefresh waits for expiry on a partial batch);
//  - touches are checked once per tick (about every 60 s) against the push-feed account, not every 2 s;
//  - no measured sigma (it needs hours of persisted samples): the market keeps its on-chain sigma.
// No local files, no logger: everything that happened is returned in the report.
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { Connection, Keypair } from "@solana/web3.js";
import { getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import * as c from "./client";
import * as m from "./math";
import { listPositions, listRules, listSeries, PositionRow, readState, SeriesRow, sendIxs, touchVerdict, TxFailed } from "./chain";
import { LADDER, latestGroups, needsRefresh, strikeFor, Tier } from "./ladder";
import { eligibleSeries, inDangerZone, ruleState } from "./autopilot";
import { triggerIx } from "./trigger";

/** Constant-time check of the scheduler's secret header. Empty or missing secrets never match. */
export function secretMatches(given: string | null | undefined, expected: string | undefined): boolean {
  if (!given || !expected || expected.length < 16) return false;
  const h = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(h(given), h(expected));
}

export interface PlannedSeries { series_id: bigint; kind: "Down" | "Up"; strike: bigint }
/** One tier batch, in the keeper's order (each percent: Down then Up), with sequential series ids. */
export function ladderBatch(t: Tier, spot1e6: bigint, firstId: bigint): PlannedSeries[] {
  const out: PlannedSeries[] = [];
  for (const bps of t.pctsBps) for (const kind of ["Down", "Up"] as const) out.push({ series_id: firstId + BigInt(out.length), kind, strike: strikeFor(spot1e6, kind, bps) });
  return out;
}

/** Active positions whose grace has passed (keeper rule: expiry + grace + 5 s). */
export function expireDue(positions: PositionRow[], series: Map<string, SeriesRow>, graceSecs: number, now: bigint): PositionRow[] {
  return positions.filter((p) => {
    const s = series.get(p.series.toBase58());
    return p.status === "Active" && !!s && now >= s.expiry_ts + BigInt(graceSecs) + 5n;
  });
}

export const FARM_PAYOUT = 1_000_000n; // 1 TEST USDC
export const FARM_FRESH_SECS = 20n * 60n;
const EXPIRE_PER_TX = 6;

type Step = { done: unknown[]; skipped?: string; error?: string };
export interface TickReport { started_at: string; duration_ms: number; keeper: string; steps: Record<string, Step> }

const msg = (e: unknown) => (e instanceof TxFailed && e.code ? `${e.code}: ${e.message}` : (e as Error)?.message ?? String(e)).slice(0, 200);

export async function runTick(conn: Connection, keeper: Keypair, farm: Keypair | null, budgetMs: number): Promise<TickReport> {
  const t0 = Date.now();
  const over = () => Date.now() - t0 > budgetMs;
  const nowS = () => BigInt(Math.floor(Date.now() / 1000));
  const steps: Record<string, Step> = {};
  const step = async (name: string, fn: (s: Step) => Promise<void>) => {
    const s: Step = { done: [] };
    steps[name] = s;
    if (over()) { s.skipped = "time budget used up; next tick continues"; return; }
    try { await fn(s); } catch (e) { s.error = msg(e); }
  };

  const st = await readState(conn);
  if (!st.vault.keeper.equals(keeper.publicKey)) throw new Error("KEEPER_KEYPAIR is not the vault's keeper");
  const market = c.marketPda("SOL/USD");
  let series = await listSeries(conn);
  const byKey = () => new Map(series.map((s) => [s.key.toBase58(), s]));
  let active = await listPositions(conn, "Active");

  // 1. ladder: each tier that needs a batch gets one atomic transaction
  await step("ladder", async (s) => {
    const now = nowS();
    if (!st.price.full || now - st.price.publishTime > 120n) { s.skipped = `oracle ${now - st.price.publishTime} s old; ladder waits for a fresh price`; return; }
    for (const t of LADDER) {
      if (over()) { s.skipped = "time budget used up; next tick continues"; return; }
      if (!needsRefresh(t, latestGroups(series).get(t.label), st.spot1e6, now)) continue;
      // re-read just before sending, so two overlapping ticks do not both build the same tier
      series = await listSeries(conn);
      const why = needsRefresh(t, latestGroups(series).get(t.label), st.spot1e6, nowS());
      if (!why) continue;
      const first = (await c.fetchDecoded<c.Market>(conn, "Market", market))!.series_count;
      const expiry = nowS() + BigInt(t.secs);
      const plan = ladderBatch(t, st.spot1e6, first);
      const ixs = plan.map((p) => c.ix("create_series", { authority: keeper.publicKey, vault_state: c.vaultPda(), market, series: c.seriesPda(market, p.series_id) },
        { series_id: p.series_id, kind: p.kind, strike: p.strike, expiry_ts: expiry }));
      try {
        const sig = await sendIxs(conn, ixs, [keeper], 20_000 * ixs.length);
        s.done.push({ tier: t.label, reason: why, series_ids: plan.map((p) => p.series_id.toString()), expiry_ts: expiry.toString(), signature: sig });
        series = await listSeries(conn);
      } catch (e) { s.done.push({ tier: t.label, reason: why, failed: msg(e) }); }
    }
  });

  // 2. triggers from the push-feed account (the same evidence the keeper's watcher uses)
  await step("trigger", async (s) => {
    const sm = byKey();
    for (const p of active) {
      if (over()) { s.skipped = "time budget used up; next tick continues"; return; }
      const se = sm.get(p.series.toBase58());
      if (!se || !touchVerdict(p, se, st.price, st.market, st.vault.grace_secs, nowS()).ok) continue;
      try {
        const sig = await sendIxs(conn, [triggerIx(p.key, p.series, c.SOL_USD_PUSH_FEED)], [keeper], 120_000);
        p.status = "Triggered";
        s.done.push({ position: p.key.toBase58(), signature: sig, price: st.price.price.toString(), expo: st.price.expo, publish_time: st.price.publishTime.toString() });
      } catch (e) { s.done.push({ position: p.key.toBase58(), failed: msg(e) }); }
    }
    active = active.filter((p) => p.status === "Active");
  });

  // 3. expire untouched positions after expiry + grace (several per transaction)
  await step("expire", async (s) => {
    const due = expireDue(active, byKey(), st.vault.grace_secs, nowS());
    for (let i = 0; i < due.length; i += EXPIRE_PER_TX) {
      if (over()) { s.skipped = "time budget used up; next tick continues"; return; }
      const chunk = due.slice(i, i + EXPIRE_PER_TX);
      try {
        const sig = await sendIxs(conn, chunk.map((p) => c.ix("expire_position", { vault_state: c.vaultPda(), series: p.series, position: p.key })), [keeper], 25_000 * chunk.length);
        s.done.push({ positions: chunk.map((p) => p.key.toBase58()), signature: sig });
      } catch (e) { s.done.push({ positions: chunk.map((p) => p.key.toBase58()), failed: msg(e) }); }
    }
  });

  // 4. Autopilot: the keeper wallet is the agent users name in their rule
  await step("autopilot", async (s) => {
    const rules = await listRules(conn, keeper.publicKey);
    const now = nowS();
    for (const r of rules) {
      if (ruleState(r, now) !== "Armed" || !inDangerZone(r, st.spot1e6)) continue;
      if (over()) { s.skipped = "time budget used up; next tick continues"; return; }
      const cands = eligibleSeries(r, series, st.spot1e6, st.chainTime, {
        sigmaBps: BigInt(st.market.sigma_bps), locked: st.vault.locked_usdc, vaultBalance: st.vaultBalance,
        maxUtilBps: BigInt(st.vault.max_util_bps), feeBps: BigInt(st.vault.fee_bps),
      }, st.chainTime - st.price.publishTime);
      if (!cands.length) { s.done.push({ rule: r.key.toBase58(), not_bought: "no eligible series" }); continue; }
      const best = cands[0];
      const ownerToken = getAssociatedTokenAddressSync(st.vault.usdc_mint, r.owner);
      const tok = await getAccount(conn, ownerToken, "confirmed").catch(() => null);
      const why = !tok ? "owner has no TEST USDC account"
        : !tok.delegate?.equals(c.authorityPda()) || tok.delegatedAmount < r.max_total_cost ? "approval missing or below max_total_cost"
        : tok.amount < best.quote.total ? "owner balance below the cost" : null;
      if (why) { s.done.push({ rule: r.key.toBase58(), not_bought: why }); continue; }
      const nonce = randomBytes(8).readBigUInt64LE(0);
      try {
        const sig = await sendIxs(conn, [c.ix("auto_buy", {
          agent: keeper.publicKey, vault_state: c.vaultPda(), rule: r.key, market, series: best.series.key,
          price_update: c.SOL_USD_PUSH_FEED, usdc_mint: st.vault.usdc_mint, owner_token: ownerToken,
          authority: c.authorityPda(), vault_token: c.vaultTokenPda(), fee_token: c.feeTokenPda(),
          position: c.positionPda(best.series.key, r.owner, nonce),
        }, { nonce })], [keeper], 200_000);
        s.done.push({ rule: r.key.toBase58(), series: best.series.key.toBase58(), total: best.quote.total.toString(), signature: sig });
      } catch (e) { s.done.push({ rule: r.key.toBase58(), failed: msg(e) }); }
    }
  });

  // 5. touch farm ("keeper test wallet", never a user): claim its triggered shields, buy the fresh 1h 0.6% pair
  await step("farm", async (s) => {
    if (!farm) { s.skipped = "FARM_KEYPAIR_JSON not set"; return; }
    const mine = await listPositions(conn, undefined, farm.publicKey);
    const buyerToken = getAssociatedTokenAddressSync(st.vault.usdc_mint, farm.publicKey);
    for (const p of mine.filter((x) => x.status === "Triggered")) {
      try {
        const sig = await sendIxs(conn, [c.ix("claim_payout", { owner: farm.publicKey, vault_state: c.vaultPda(), position: p.key, usdc_mint: st.vault.usdc_mint, vault_token: c.vaultTokenPda(), owner_token: buyerToken })], [farm], 80_000);
        s.done.push({ claimed: p.key.toBase58(), signature: sig });
      } catch (e) { s.done.push({ claim: p.key.toBase58(), failed: msg(e) }); }
    }
    const g = latestGroups(series).get("1h");
    const now = nowS();
    if (!g || now - g[0].created_ts > FARM_FRESH_SECS) return;
    const owned = new Set(mine.map((p) => p.series.toBase58()));
    const px = await c.readPushFeed(conn);
    const spot = c.pythTo1e6(px.price, px.expo);
    const downs = g.filter((x) => x.kind === "Down").sort((a, b) => (a.strike > b.strike ? -1 : 1));
    const ups = g.filter((x) => x.kind === "Up").sort((a, b) => (a.strike < b.strike ? -1 : 1));
    for (const se of [downs[0], ups[0]].filter(Boolean)) {
      if (owned.has(se.key.toBase58()) || m.buyableSide(se.kind, spot, se.strike, now - px.publishTime) !== "ok") continue;
      const nonce = BigInt(Date.now());
      const position = c.positionPda(se.key, farm.publicKey, nonce);
      try {
        const sig = await sendIxs(conn, [c.ix("buy_shield", {
          buyer: farm.publicKey, vault_state: c.vaultPda(), market, series: se.key, price_update: c.SOL_USD_PUSH_FEED,
          usdc_mint: st.vault.usdc_mint, buyer_token: buyerToken, vault_token: c.vaultTokenPda(), fee_token: c.feeTokenPda(), position,
        }, { payout: FARM_PAYOUT, max_cost: FARM_PAYOUT, nonce })], [farm], 120_000);
        s.done.push({ bought: position.toBase58(), series: se.key.toBase58(), kind: se.kind, signature: sig, label: "keeper test wallet" });
      } catch (e) { s.done.push({ buy: se.key.toBase58(), failed: msg(e) }); }
    }
  });

  return { started_at: new Date(t0).toISOString(), duration_ms: Date.now() - t0, keeper: keeper.publicKey.toBase58(), steps };
}

