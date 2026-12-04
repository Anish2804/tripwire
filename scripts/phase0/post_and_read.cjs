// HISTORICAL (Phase 0): targeted the pyth_smoke program, closed on devnet after Phase 2.
// Phase 0: post a Hermes update (Full verification, multi-tx) to devnet, have pyth_smoke read it
// with window_read (no age check) in the SAME builder batch, then close the accounts to reclaim rent.
// Usage: node post_and_read.cjs <hermes_response.json> <label>
const { Connection, PublicKey, Keypair, TransactionInstruction } = require("@solana/web3.js");
const { Wallet } = require("@coral-xyz/anchor");
const { PythSolanaReceiver } = require("@pythnetwork/pyth-solana-receiver");
const { sendTransactions } = require("@pythnetwork/solana-utils");
const crypto = require("crypto"); const fs = require("fs"); const os = require("os");
const FEED = "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
const PROG = new PublicKey("3a1Mrm3y4Tz1ff6mXzg235cdDjnFTZdz6XmwYvVD4Bfo");
const disc = (n) => crypto.createHash("sha256").update("global:" + n).digest().subarray(0, 8);
const i64 = (v) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
(async () => {
  const [file, label] = process.argv.slice(2);
  const h = JSON.parse(fs.readFileSync(file)); const pt = h.parsed[0].price.publish_time;
  const now0 = Math.floor(Date.now() / 1000);
  console.log(`[${label}] hermes publish_time=${pt} price=${h.parsed[0].price.price} age_at_post=${now0 - pt}s`);
  const conn = new Connection(process.env.RPC_URL || "https://api.devnet.solana.com", "confirmed");
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(os.homedir() + "/.config/solana/id.json"))));
  const wallet = new Wallet(kp);
  const bal0 = await conn.getBalance(kp.publicKey);
  const recv = new PythSolanaReceiver({ connection: conn, wallet });
  const tb = recv.newTransactionBuilder({ closeUpdateAccounts: true });
  await tb.addPostPriceUpdates(h.binary.data);
  const acct = tb.getPriceUpdateAccount(FEED);
  console.log(`[${label}] price update account: ${acct.toBase58()}`);
  await tb.addPriceConsumerInstructions(async (get) => [{
    instruction: new TransactionInstruction({ programId: PROG, keys: [{ pubkey: get(FEED), isSigner: false, isWritable: false }],
      data: Buffer.concat([disc("window_read"), i64(pt - 1), i64(pt)]) }), signers: [] }]);
  const txs = await tb.buildVersionedTransactions({ computeUnitPriceMicroLamports: 1000, tightComputeBudget: true });
  console.log(`[${label}] transactions in batch: ${txs.length}`);
  const sigs = await sendTransactions(txs, conn, wallet);
  for (const s of sigs) {
    const t = await conn.getTransaction(s, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    const keyLogs = (t?.meta?.logMessages || []).filter(l => /Instruction: |WINDOW_OK|Error|failed/.test(l)).map(l => l.replace("Program log: ", ""));
    console.log(`  ${s}  err=${JSON.stringify(t?.meta?.err)}  ${keyLogs.join(" ; ")}`);
  }
  const bal1 = await conn.getBalance(kp.publicKey);
  console.log(`[${label}] net SOL cost: ${(bal0 - bal1) / 1e9}  account still open after close ix: ${!!(await conn.getAccountInfo(acct))}`);
})().catch(e => { console.error("ERR", e.message, e.logs || ""); process.exit(1); });
