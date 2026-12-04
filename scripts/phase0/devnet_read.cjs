// HISTORICAL (Phase 0): targeted the pyth_smoke program, closed on devnet after Phase 2.
// Phase 0: call pyth_smoke on devnet against a PriceUpdateV2 account. Usage: node devnet_read.cjs <priceUpdatePubkey> [maxAge]
const { Connection, PublicKey, Keypair, Transaction, TransactionInstruction, sendAndConfirmTransaction } = require("@solana/web3.js");
const crypto = require("crypto"); const fs = require("fs"); const os = require("os");
const PROG = new PublicKey("3a1Mrm3y4Tz1ff6mXzg235cdDjnFTZdz6XmwYvVD4Bfo");
const disc = (n) => crypto.createHash("sha256").update("global:" + n).digest().subarray(0, 8);
const i64 = (v) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
async function call(conn, payer, acct, name, args) {
  const ix = new TransactionInstruction({ programId: PROG, keys: [{ pubkey: acct, isSigner: false, isWritable: false }], data: Buffer.concat([disc(name), ...args]) });
  try {
    const sig = await sendAndConfirmTransaction(conn, new Transaction().add(ix), [payer], { commitment: "confirmed" });
    const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    console.log(`${name} OK sig=${sig}`); tx.meta.logMessages.filter(l => l.includes("_OK")).forEach(l => console.log("  ", l));
  } catch (e) { console.log(`${name} FAILED:`, (e.logs || [e.message]).filter(l => /Error|failed|_OK/.test(l)).join(" | ")); }
}
(async () => {
  const conn = new Connection(process.env.RPC_URL || "https://api.devnet.solana.com", "confirmed");
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(os.homedir() + "/.config/solana/id.json"))));
  const acct = new PublicKey(process.argv[2]); const maxAge = BigInt(process.argv[3] || 60);
  const ai = await conn.getAccountInfo(acct);
  const pt = Number(ai.data.readBigInt64LE(8 + 32 + 1 + 32 + 8 + 8 + 4)); // disc+auth+level(Full=1)+feed+price+conf+expo
  console.log("account publish_time", pt, "age_now", Math.floor(Date.now() / 1000) - pt);
  const b = Buffer.alloc(8); b.writeBigUInt64LE(maxAge);
  await call(conn, payer, acct, "fresh_read", [b]);
  await call(conn, payer, acct, "window_read", [i64(pt - 1), i64(pt)]);      // in window
  await call(conn, payer, acct, "window_read", [i64(pt), i64(pt + 100)]);    // publish_time == after -> must fail
})().catch(e => { console.error(e); process.exit(1); });
