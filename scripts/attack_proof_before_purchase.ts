// SPEC test 6 on devnet: the retroactive-proof attack, landed as a real refused transaction.
// The farm ("keeper test wallet") buys a 1-TEST-USDC shield on a far strike, then immediately submits
// trigger_position with a price update published at or before the purchase (the current push-feed account).
// The program must refuse with ProofBeforePurchase. Preflight is skipped so the failure lands on chain with its log.
// If the feed updated in between (publish_time > purchase_ts) the attack is not valid; it buys again (max 3 tries).
// Usage: npx tsx scripts/attack_proof_before_purchase.ts
import { readFileSync, writeFileSync } from "fs";
import { ComputeBudgetProgram, Connection, Transaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import * as c from "./lib/client";
import * as m from "./lib/math";
import { errorName, listSeries, sendIxs } from "./lib/chain";

(async () => {
  c.loadEnv();
  const conn = new Connection(c.requireEnv("RPC_URL"), "confirmed");
  if ((await conn.getGenesisHash()) !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") throw new Error("not devnet");
  const farm = c.loadKeypair(c.requireEnv("FARM_KEYPAIR_PATH"));
  const vault = (await c.fetchDecoded<c.VaultState>(conn, "VaultState", c.vaultPda()))!;
  const buyerToken = getAssociatedTokenAddressSync(vault.usdc_mint, farm.publicKey);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const px = await c.readPushFeed(conn);
    const spot = c.pythTo1e6(px.price, px.expo);
    const now = BigInt(Math.floor(Date.now() / 1000));
    // a far Down strike (>= 8% below spot) that is still buyable for >= 1 h: cheap, will not be touched
    const s = (await listSeries(conn))
      .filter((x) => x.kind === "Down" && x.strike * 100n <= spot * 92n && x.expiry_ts > now + 3_600n && m.buyableSide("Down", spot, x.strike) === "ok")
      .sort((a, b) => (a.strike < b.strike ? -1 : 1))[0];
    if (!s) throw new Error("no far Down series is live");
    const nonce = BigInt(Date.now());
    const position = c.positionPda(s.key, farm.publicKey, nonce);
    const buySig = await sendIxs(conn, [c.ix("buy_shield", {
      buyer: farm.publicKey, vault_state: c.vaultPda(), market: c.marketPda("SOL/USD"), series: s.key, price_update: c.SOL_USD_PUSH_FEED,
      usdc_mint: vault.usdc_mint, buyer_token: buyerToken, vault_token: c.vaultTokenPda(), fee_token: c.feeTokenPda(), position,
    }, { payout: 1_000_000n, max_cost: 1_000_000n, nonce })], [farm], 200_000);
    const pos = (await c.fetchDecoded<c.Position>(conn, "Position", position))!;
    const feed = await c.readPushFeed(conn);
    console.log(`attempt ${attempt}: bought ${position.toBase58()} (${buySig}); purchase_ts ${pos.purchase_ts}, feed publish_time ${feed.publishTime}`);
    if (feed.publishTime > pos.purchase_ts) { console.log("feed already newer than the purchase; not an attack, retrying"); continue; }
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 120_000 }), c.ix("trigger_position", {
      vault_state: c.vaultPda(), market: c.marketPda("SOL/USD"), series: s.key, position, price_update: c.SOL_USD_PUSH_FEED,
    }));
    const sig = await conn.sendTransaction(tx, [farm], { skipPreflight: true });
    await conn.confirmTransaction(sig, "confirmed").catch(() => undefined);
    let t = null;
    for (let i = 0; i < 10 && !t; i++) { t = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }); if (!t) await new Promise((r) => setTimeout(r, 2_000)); }
    const logs = t?.meta?.logMessages ?? [];
    const name = errorName(logs);
    console.log("trigger", sig, "err", JSON.stringify(t?.meta?.err), "->", name); logs.forEach((l) => console.log("  ", l));
    if (name === "NotTouched") { console.log("feed moved past the purchase before landing; retrying"); continue; }
    if (!t?.meta?.err || name !== "ProofBeforePurchase") throw new Error(`expected ProofBeforePurchase, got ${name}`);
    const dep = JSON.parse(readFileSync("deployments/devnet.json", "utf8"));
    dep.attack_tx = {
      what: "Retroactive proof (SPEC A1 / test 6): trigger with a price update published before the purchase",
      signature: sig, error: name, signer_label: "keeper test wallet", buy_signature: buySig, position: position.toBase58(),
      purchase_ts: pos.purchase_ts.toString(), oracle_publish_time: feed.publishTime.toString(), logs,
    };
    writeFileSync("deployments/devnet.json", JSON.stringify(dep, null, 2) + "\n");
    return;
  }
  throw new Error("3 attempts, feed kept updating first");
})().catch((e) => { console.error(e); process.exit(1); });
