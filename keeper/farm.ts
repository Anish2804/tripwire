// Touch farm: on each fresh 1h tier, the "keeper test wallet" (farm) buys a 1-TEST-USDC shield on the
// Down 0.6% and Up 0.6% series, and claims its own triggered positions. These are NOT users; every
// artefact they produce is labelled "keeper test wallet".
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import * as c from "../scripts/lib/client";
import { listPositions, listSeries, sendIxs, TxFailed } from "../scripts/lib/chain";
import * as m from "../scripts/lib/math";
import { latestGroups } from "./crank";
import { count, errored, hb, log, loopDone, txDone } from "./log";

const PAYOUT = 1_000_000n; // 1 TEST USDC
const FRESH_SECS = 20n * 60n; // only buy a 1h series within 20 min of its creation

export async function farmTick(conn: Connection, farm: Keypair, mint: PublicKey) {
  hb.farm = { wallet: farm.publicKey.toBase58(), label: "keeper test wallet" };
  const now = BigInt(Math.floor(Date.now() / 1000));
  const mine = await listPositions(conn, undefined, farm.publicKey);
  const owned = new Set(mine.map((p) => p.series.toBase58()));
  const buyerToken = getAssociatedTokenAddressSync(mint, farm.publicKey);

  // 1) claim our triggered positions
  for (const p of mine.filter((x) => x.status === "Triggered")) {
    try {
      const sig = await sendIxs(conn, [c.ix("claim_payout", {
        owner: farm.publicKey, vault_state: c.vaultPda(), position: p.key, usdc_mint: mint,
        vault_token: c.vaultTokenPda(), owner_token: buyerToken,
      })], [farm], 80_000);
      txDone("claim_payout", sig);
    } catch (e) { errored("farm", e); }
  }

  // 2) buy the fresh 1h +-0.6% pair
  const g = latestGroups(await listSeries(conn)).get("1h");
  if (!g || now - g[0].created_ts > FRESH_SECS) { loopDone("farm"); return; }
  const downs = g.filter((s) => s.kind === "Down").sort((a, b) => (a.strike > b.strike ? -1 : 1)); // closest first
  const ups = g.filter((s) => s.kind === "Up").sort((a, b) => (a.strike < b.strike ? -1 : 1));
  const px = await c.readPushFeed(conn);
  const spot = c.pythTo1e6(px.price, px.expo);
  for (const s of [downs[0], ups[0]].filter(Boolean)) {
    if (owned.has(s.key.toBase58())) continue;
    const side = m.buyableSide(s.kind, spot, s.strike, now - px.publishTime);
    if (side !== "ok") { log("info", "farm", "skip: not buyable now", { series: s.key.toBase58(), reason: side }); continue; }
    const nonce = BigInt(Date.now());
    const position = c.positionPda(s.key, farm.publicKey, nonce);
    try {
      const sig = await sendIxs(conn, [c.ix("buy_shield", {
        buyer: farm.publicKey, vault_state: c.vaultPda(), market: c.marketPda("SOL/USD"), series: s.key,
        price_update: c.SOL_USD_PUSH_FEED, usdc_mint: mint, buyer_token: buyerToken, vault_token: c.vaultTokenPda(),
        fee_token: c.feeTokenPda(), position,
      }, { payout: PAYOUT, max_cost: PAYOUT, nonce })], [farm], 120_000);
      txDone("farm_buy_shield", sig);
      log("info", "farm", "keeper test wallet bought", { series: s.key.toBase58(), kind: s.kind, strike_1e6: s.strike, position: position.toBase58() });
    } catch (e) {
      count("farm_buy_refused");
      errored("farm", e instanceof TxFailed && e.code ? new Error(`buy refused: ${e.code}`) : e);
    }
  }
  loopDone("farm");
}
