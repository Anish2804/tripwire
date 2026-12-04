// The /guard "Arm Autopilot" button flow, headless: POST /api/tx/rule -> sign (as the wallet does) -> POST /api/tx/send.
// Usage: npx tsx scripts/ui_arm.ts <owner keypair.json> long|short <liq_price 1e6> <payout> <max_total_cost> [distance_bps] [min_horizon_secs] [rule_expiry_secs]
import { VersionedTransaction } from "@solana/web3.js";
import * as c from "./lib/client";

const APP = process.env.APP_URL ?? "http://127.0.0.1:3000";
const post = async (p: string, b: unknown) => {
  const r = await fetch(APP + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  return { status: r.status, body: (await r.json()) as any };
};
(async () => {
  const [kpPath, side, liq, payout, max, d = "600", h = "28800", life = "86400"] = process.argv.slice(2);
  const kp = c.loadKeypair(kpPath);
  const b = await post("/api/tx/rule", {
    wallet: kp.publicKey.toBase58(), side, liq_price: liq, payout, max_total_cost: max,
    trigger_distance_bps: d, min_horizon_secs: h, rule_expiry_secs: life,
  });
  if (b.status !== 200) { console.log(JSON.stringify(b)); process.exit(1); }
  const tx = VersionedTransaction.deserialize(Buffer.from(b.body.tx_base64, "base64"));
  tx.sign([kp]);
  const s = await post("/api/tx/send", { tx_base64: Buffer.from(tx.serialize()).toString("base64"), last_valid_block_height: b.body.last_valid_block_height });
  console.log(JSON.stringify({ built: { rule: b.body.rule, agent: b.body.agent, approved: b.body.approved, simulated_units: b.body.simulated_units }, sent: s }));
  process.exit(s.status === 200 ? 0 : 1);
})();
