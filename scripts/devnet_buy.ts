// DEVNET ONLY. One real buy_shield by the farm wallet ("keeper test wallet", not a user) against the
// live Pyth SOL/USD push-feed account. Pays TEST USDC (no value).
//
// Usage: npx tsx scripts/devnet_buy.ts "<series label from deployments/devnet.json>" [payout_usdc=1]
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { ComputeBudgetProgram, Connection, PublicKey, SendTransactionError, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import * as c from "./lib/client";

c.loadEnv();
const OUT = join(__dirname, "../deployments/devnet.json");

async function main() {
  const [label, payoutArg] = process.argv.slice(2);
  if (!label) throw new Error("usage: devnet_buy.ts <series label> [payout_usdc]");
  const rec = JSON.parse(readFileSync(OUT, "utf8"));
  const entry = rec.series.find((s: { label: string }) => s.label === label);
  if (!entry) throw new Error(`no series "${label}" in deployments/devnet.json`);
  const conn = new Connection(process.env.RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
  const buyer = c.loadKeypair(c.requireEnv("FARM_KEYPAIR_PATH"));
  const mint = new PublicKey(rec.test_usdc_mint);
  const buyerToken = getAssociatedTokenAddressSync(mint, buyer.publicKey);
  const market = c.marketPda("SOL/USD");
  const series = new PublicKey(entry.series);
  const s = (await c.fetchDecoded<c.Series>(conn, "Series", series))!;
  const payout = BigInt(payoutArg ?? "1") * c.USDC;
  const maxCost = payout; // premium <= 95% of payout, fee 0.3% of premium, so total < payout
  const nonce = BigInt(Date.now());
  const position = c.positionPda(series, buyer.publicKey, nonce);

  const px = await c.readPushFeed(conn);
  const spot = c.pythTo1e6(px.price, px.expo);
  const now = BigInt(Math.floor(Date.now() / 1000));
  console.log(`series ${label}: ${s.kind} strike ${c.fmtUsd(s.strike)} expiry ${new Date(Number(s.expiry_ts) * 1000).toISOString()}`);
  console.log(`live Pyth SOL/USD (push feed ${c.SOL_USD_PUSH_FEED.toBase58()}): ${c.fmtUsd(spot)} conf ${px.conf} expo ${px.expo} publish_time ${px.publishTime} age ~${now - px.publishTime}s full=${px.full}`);
  console.log(`buyer (keeper test wallet) ${buyer.publicKey.toBase58()} payout ${payout / c.USDC} TEST USDC, max_cost ${c.fmtUsd(maxCost)}`);

  const tx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 120_000 }),
    c.ix("buy_shield", {
      buyer: buyer.publicKey, vault_state: c.vaultPda(), market, series, price_update: c.SOL_USD_PUSH_FEED,
      usdc_mint: mint, buyer_token: buyerToken, vault_token: c.vaultTokenPda(), fee_token: c.feeTokenPda(), position,
    }, { payout, max_cost: maxCost, nonce }),
  );
  let sig: string;
  try {
    sig = await sendAndConfirmTransaction(conn, tx, [buyer], { commitment: "confirmed" });
  } catch (e) {
    if (e instanceof SendTransactionError) console.error("buy_shield FAILED. Logs:\n" + ((await e.getLogs(conn).catch(() => e.logs)) ?? []).join("\n"));
    throw e;
  }
  const t = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  const logs = t?.meta?.logMessages ?? [];
  const ev = c.decodeEvents(logs).find((e) => e.name === "ShieldBought");
  const p = (await c.fetchDecoded<c.Position>(conn, "Position", position))!;
  console.log(`\nbuy_shield OK  ${sig}\n  ${c.solscanTx(sig)}`);
  console.log(`  position ${position.toBase58()} status ${p.status} purchase_ts ${p.purchase_ts}`);
  console.log(`  premium ${c.fmtUsd(p.premium_paid)} fee ${c.fmtUsd(p.fee_paid)} payout ${c.fmtUsd(p.payout)}  compute ${t?.meta?.computeUnitsConsumed}`);
  if (ev) console.log(`  event ShieldBought: p=${ev.data.p_1e6} spot=${c.fmtUsd(ev.data.spot_1e6 as bigint)} oracle_publish_time=${ev.data.oracle_publish_time} purchase_ts=${ev.data.purchase_ts}`);
  rec.first_buy = {
    signature: sig, buyer_label: "keeper test wallet (farm)", buyer: buyer.publicKey.toBase58(), series_label: label,
    series: series.toBase58(), position: position.toBase58(), payout: p.payout.toString(), premium_paid: p.premium_paid.toString(),
    fee_paid: p.fee_paid.toString(), purchase_ts: p.purchase_ts.toString(),
    oracle_spot_1e6: ev ? String(ev.data.spot_1e6) : undefined, oracle_publish_time: ev ? String(ev.data.oracle_publish_time) : undefined,
    p_1e6: ev ? String(ev.data.p_1e6) : undefined, compute_units: t?.meta?.computeUnitsConsumed,
  };
  writeFileSync(OUT, JSON.stringify(rec, null, 2) + "\n");
}

main().catch((e) => { console.error(e?.message ?? e); process.exit(1); });
