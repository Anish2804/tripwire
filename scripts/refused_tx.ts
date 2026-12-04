// SPEC "TESTS AND PROOF" live proof: ONE refused transaction landed on devnet, with its program log.
// The farm ("keeper test wallet") sends buy_shield on a series whose strike SOL has already crossed, with
// preflight skipped so the failed transaction is recorded on chain. Cost: one transaction fee.
// Usage: npx tsx scripts/refused_tx.ts <series address>
import { readFileSync, writeFileSync } from "fs";
import { ComputeBudgetProgram, Connection, PublicKey, Transaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import * as c from "./lib/client";
import * as m from "./lib/math";
import { errorName } from "./lib/chain";

(async () => {
  c.loadEnv();
  const conn = new Connection(c.requireEnv("RPC_URL"), "confirmed");
  if ((await conn.getGenesisHash()) !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") throw new Error("not devnet");
  const farm = c.loadKeypair(c.requireEnv("FARM_KEYPAIR_PATH"));
  const series = new PublicKey(process.argv[2]);
  const s = (await c.fetchDecoded<c.Series>(conn, "Series", series))!;
  const vault = (await c.fetchDecoded<c.VaultState>(conn, "VaultState", c.vaultPda()))!;
  const px = await c.readPushFeed(conn);
  const spot = c.pythTo1e6(px.price, px.expo);
  const expected = m.buyableSide(s.kind, spot, s.strike);
  console.log(`series ${s.kind} strike ${c.fmtUsd(s.strike)}; spot ${c.fmtUsd(spot)} -> expected: ${expected}`);
  if (expected === "ok") throw new Error("this series is buyable right now; pick one SOL has crossed");
  const nonce = BigInt(Date.now());
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 120_000 }), c.ix("buy_shield", {
    buyer: farm.publicKey, vault_state: c.vaultPda(), market: c.marketPda("SOL/USD"), series, price_update: c.SOL_USD_PUSH_FEED,
    usdc_mint: vault.usdc_mint, buyer_token: getAssociatedTokenAddressSync(vault.usdc_mint, farm.publicKey),
    vault_token: c.vaultTokenPda(), fee_token: c.feeTokenPda(), position: c.positionPda(series, farm.publicKey, nonce),
  }, { payout: 1_000_000n, max_cost: 1_000_000n, nonce }));
  const sig = await conn.sendTransaction(tx, [farm], { skipPreflight: true });
  await conn.confirmTransaction(sig, "confirmed").catch(() => undefined);
  let t = null;
  for (let i = 0; i < 10 && !t; i++) { t = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }); if (!t) await new Promise((r) => setTimeout(r, 2_000)); }
  const logs = t?.meta?.logMessages ?? [];
  console.log("signature", sig, "err", JSON.stringify(t?.meta?.err)); logs.forEach((l) => console.log("  ", l));
  const name = errorName(logs);
  if (!t?.meta?.err || name !== expected) throw new Error(`expected a landed failure with ${expected}, got ${name}`);
  const dep = JSON.parse(readFileSync("deployments/devnet.json", "utf8"));
  dep.refused_tx = { signature: sig, error: name, signer_label: "keeper test wallet", series: series.toBase58(), strike_1e6: s.strike.toString(), spot_1e6: spot.toString(), logs };
  writeFileSync("deployments/devnet.json", JSON.stringify(dep, null, 2) + "\n");
})().catch((e) => { console.error(e); process.exit(1); });
