// The /positions Claim button flow, headless: POST /api/tx/claim -> sign (as the wallet does) -> POST /api/tx/send.
// Usage: npx tsx scripts/ui_claim.ts <owner keypair.json> <position address>
import { VersionedTransaction } from "@solana/web3.js";
import * as c from "./lib/client";

const APP = process.env.APP_URL ?? "http://127.0.0.1:3000";
const post = async (p: string, b: unknown) => {
  const r = await fetch(APP + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  return { status: r.status, body: (await r.json()) as any };
};
(async () => {
  const kp = c.loadKeypair(process.argv[2]);
  const b = await post("/api/tx/claim", { wallet: kp.publicKey.toBase58(), position: process.argv[3] });
  if (b.status !== 200) { console.log(JSON.stringify(b)); process.exit(1); }
  const tx = VersionedTransaction.deserialize(Buffer.from(b.body.tx_base64, "base64"));
  tx.sign([kp]);
  const s = await post("/api/tx/send", { tx_base64: Buffer.from(tx.serialize()).toString("base64"), last_valid_block_height: b.body.last_valid_block_height });
  console.log(JSON.stringify(s));
  process.exit(s.status === 200 ? 0 : 1);
})();
