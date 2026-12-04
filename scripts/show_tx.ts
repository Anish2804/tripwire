// Print a devnet transaction's status, block time and decoded Tripwire events. Usage: npx tsx scripts/show_tx.ts <sig>...
import { Connection } from "@solana/web3.js";
import * as c from "./lib/client";

(async () => {
  c.loadEnv();
  const conn = new Connection(c.requireEnv("RPC_URL"), "confirmed");
  for (const sig of process.argv.slice(2)) {
    const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!tx) { console.log(sig, "NOT FOUND"); continue; }
    const t = tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : "?";
    console.log(`${sig.slice(0, 16)}… slot ${tx.slot} ${t} err=${JSON.stringify(tx.meta?.err ?? null)}`);
    for (const e of c.decodeEvents(tx.meta?.logMessages ?? []))
      console.log("   ", e.name, JSON.stringify(e.data, (_, v) => (typeof v === "bigint" ? v.toString() : v && v._bn !== undefined ? v.toString() : v)));
  }
})();
