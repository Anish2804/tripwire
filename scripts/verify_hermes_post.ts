// Proof script for SPEC "DAY-1 VERIFY LIST": can an OLDER Hermes update be posted to devnet with Full
// verification, and does trigger_position accept the resulting account as evidence?
//   1. Fetch a SOL/USD update published AGE_SECS ago from Hermes (server-side key, never logged).
//   2. Post it with the Pyth receiver SDK (addPostPriceUpdates = Full verification, several transactions).
//   3. Read the posted PriceUpdateV2 back from chain: owner, verification level, feed id, publish_time.
//   4. SIMULATE trigger_position against a real Active position (no fee, no state change) and report the result.
//      A refusal such as NotTouched / ProofBeforePurchase means the account passed the owner, Full-verification
//      and feed-id checks and the program evaluated the window and the crossing.
//   5. Close the price-update account and the payer's encoded-VAA accounts to reclaim rent.
// Usage: RPC_URL=https://api.devnet.solana.com npx tsx scripts/verify_hermes_post.ts [age_secs=1800]
import { ComputeBudgetProgram, Connection, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import * as c from "./lib/client";
import { errorName, listPositions, listSeries } from "./lib/chain";
import { fetchHermes, triggerIx } from "./lib/trigger";

const nodeRequire = (id: string): any => eval("require")(id);

async function main() {
  c.loadEnv();
  const ageSecs = BigInt(process.argv[2] ?? "1800");
  const conn = new Connection(c.requireEnv("RPC_URL"), "confirmed");
  const payer = c.keypairFromEnv("KEEPER_KEYPAIR");
  const apiKey = c.requireEnv("PYTH_API_KEY");
  const now = BigInt(Math.floor(Date.now() / 1000));
  const target = now - ageSecs;

  // 1. Hermes, older update
  const h = await fetchHermes(apiKey, target);
  if ("error" in h) throw new Error(`Hermes HTTP ${h.http}: ${h.error}`);
  const pp = h.parsed[0].price;
  console.log(`1. Hermes: requested publish_time ${target} (${ageSecs}s ago) -> got ${pp.publish_time}, price ${pp.price} e${pp.expo}, conf ${pp.conf}`);

  // 2. Post it (Full verification), keep the account open so it can be inspected
  const { PythSolanaReceiver } = nodeRequire("@pythnetwork/pyth-solana-receiver");
  const { sendTransactions } = nodeRequire("@pythnetwork/solana-utils");
  const { Wallet } = nodeRequire("@coral-xyz/anchor");
  const wallet = new Wallet(payer);
  const receiver = new PythSolanaReceiver({ connection: conn, wallet });
  const tb = receiver.newTransactionBuilder({ closeUpdateAccounts: false });
  await tb.addPostPriceUpdates(h.binary.data);
  let priceAccount: PublicKey | undefined;
  await tb.addPriceConsumerInstructions(async (get: (id: string) => PublicKey) => {
    priceAccount = get("0x" + c.SOL_USD_FEED_HEX);
    return [];
  });
  const txs = await tb.buildVersionedTransactions({ computeUnitPriceMicroLamports: 1_000, tightComputeBudget: true });
  const postSigs: string[] = await sendTransactions(txs, conn, wallet);
  console.log(`2. Posted in ${postSigs.length} transactions; last: ${c.solscanTx(postSigs[postSigs.length - 1])}`);

  // 3. Read it back
  const ai = await conn.getAccountInfo(priceAccount!, "confirmed");
  if (!ai) throw new Error("posted price account not found");
  const px = c.decodePriceUpdateV2(ai.owner, ai.data);
  const pushNow = await c.readPushFeed(conn);
  console.log(`3. Account ${priceAccount!.toBase58()}: owner = Pyth receiver: ${ai.owner.equals(c.PYTH_RECEIVER_ID)}, ` +
    `Full: ${px.full}, feed matches: ${px.feedIdHex === c.SOL_USD_FEED_HEX}, publish_time ${px.publishTime} ` +
    `(${now - px.publishTime}s before this run; push feed now at ${pushNow.publishTime})`);

  // 4. Simulate trigger_position against a real Active position
  const [active, series] = await Promise.all([listPositions(conn, "Active"), listSeries(conn)]);
  const byKey = new Map(series.map((s) => [s.key.toBase58(), s]));
  const inWindow = active.filter((p) => {
    const s = byKey.get(p.series.toBase58());
    return s && BigInt(p.purchase_ts) < px.publishTime && px.publishTime <= BigInt(s.expiry_ts);
  });
  const pick = inWindow[0] ?? active[0];
  if (!pick) {
    console.log("4. No Active position on chain to simulate against (skipped).");
  } else {
    const msg = new TransactionMessage({
      payerKey: payer.publicKey,
      recentBlockhash: (await conn.getLatestBlockhash()).blockhash,
      instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }), triggerIx(pick.key, pick.series, priceAccount!)],
    }).compileToV0Message();
    const sim = await conn.simulateTransaction(new VersionedTransaction(msg), { sigVerify: false, replaceRecentBlockhash: true });
    const logs = sim.value.logs ?? [];
    const result = sim.value.err ? `refused: ${errorName(logs) ?? JSON.stringify(sim.value.err)}` : "WOULD TRIGGER (simulation ok; not sent)";
    console.log(`4. Simulated trigger_position on ${pick.key.toBase58()} (publish_time inside its window: ${inWindow.length > 0}): ${result}`);
  }

  // 5. Reclaim rent
  const closeIxs = [await receiver.buildClosePriceUpdateInstruction(priceAccount!)];
  for (const vaa of await receiver.findOwnedEncodedVaaAccounts()) closeIxs.push(await receiver.buildCloseEncodedVaaInstruction(vaa));
  const closeTxs = await receiver.batchIntoVersionedTransactions(closeIxs, { computeUnitPriceMicroLamports: 1_000 });
  const closeSigs: string[] = await sendTransactions(closeTxs, conn, wallet);
  const gone = (await conn.getAccountInfo(priceAccount!, "confirmed")) === null;
  console.log(`5. Closed ${closeIxs.length} account(s) in ${closeSigs.length} tx; price account closed: ${gone}`);
}

main().catch((e) => { console.error("FAILED:", e instanceof Error ? e.message : e); process.exit(1); });
