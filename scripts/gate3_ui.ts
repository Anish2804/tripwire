// Gate 3 driver: exercises the app's Buy / Trigger / Claim flows through the SAME HTTP routes the buttons call,
// signing exactly where Phantom/Solflare would (wallet.signTransaction on the server-built v0 transaction).
// Real devnet transactions. The only thing not exercised is the browser extension UI itself.
// Usage: npx tsx scripts/gate3_ui.ts <keypair.json> [maxMinutes]
import { appendFileSync } from "fs";
import { VersionedTransaction } from "@solana/web3.js";
import * as c from "./lib/client";

const APP = process.env.APP_URL ?? "http://127.0.0.1:3000";
const LOG = "keeper/logs/gate3.jsonl";
const kp = c.loadKeypair(process.argv[2]);
const maxMs = Number(process.argv[3] ?? 150) * 60_000;
const wallet = kp.publicKey.toBase58();
const log = (msg: string, extra: Record<string, unknown> = {}) => {
  const line = JSON.stringify({ ts: new Date().toISOString(), msg, ...extra });
  console.log(line); appendFileSync(LOG, line + "\n");
};
async function call<T = any>(path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const r = await fetch(APP + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  return { status: r.status, body: (await r.json()) as T };
}
/** what the UI's buildSignSend does: build (server) -> signTransaction (wallet) -> send (server) */
async function buildSignSend(buildPath: string, body: Record<string, unknown>) {
  const b = await call(buildPath, { ...body, wallet });
  if (b.status !== 200) return { ok: false as const, step: "build", ...b };
  const tx = VersionedTransaction.deserialize(Buffer.from(b.body.tx_base64, "base64"));
  tx.sign([kp]);
  const s = await call("/api/tx/send", { tx_base64: Buffer.from(tx.serialize()).toString("base64"), last_valid_block_height: b.body.last_valid_block_height });
  return { ok: s.status === 200, step: "send", built: b.body, ...s };
}

(async () => {
  log("gate3 start", { app: APP, wallet });
  const m = (await call("/api/markets")).body;
  if (m.mode !== "LIVE") throw new Error("markets not LIVE");
  // closest buyable strike per (tier, kind) for 1h and 8h
  const picks: any[] = [];
  for (const tier of ["1h", "8h"]) for (const kind of ["Down", "Up"]) {
    const rows = (m.tiers.find((t: any) => t.tier === tier)?.series ?? []).filter((s: any) => s.kind === kind && s.indicative.buyable);
    rows.sort((a: any, b: any) => parseFloat(a.distance_from_spot) - parseFloat(b.distance_from_spot));
    if (rows[0]) picks.push({ tier, ...rows[0] });
  }
  const PAYOUT = 5_000_000n;
  const mine: string[] = [];
  for (const s of picks) {
    const q = (await call(`/api/quote?series=${s.address}&payout=${PAYOUT}`)).body;
    if (!q.buyable) { log("skip (not buyable)", { series: s.address, refusal: q.refusal }); continue; }
    const total = BigInt(q.quote.total.base_units);
    const maxCost = total + (total * 200n + 9_999n) / 10_000n; // same 2% cap as /trade
    const r = await buildSignSend("/api/tx/buy", { series: s.address, payout: PAYOUT.toString(), max_cost: maxCost.toString() });
    log("buy", { tier: s.tier, kind: s.kind, strike: s.strike.display, distance: s.distance_from_spot, quoted_total: total.toString(), status: r.status, result: r.body });
    if (r.ok) mine.push((r as any).built.position);
  }
  if (!mine.length) throw new Error("no buy succeeded");

  const deadline = Date.now() + maxMs;
  let done = false;
  while (!done && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 15_000));
    const pr = await call(`/api/positions?owner=${wallet}`);
    if (pr.status !== 200) { log("positions read failed", pr.body); continue; }
    for (const p of pr.body.positions.filter((x: any) => mine.includes(x.address))) {
      if (p.status === "Active" && p.trigger_ready_now) {
        const t = await call("/api/hermes/update", { position: p.address }); // the Trigger button's exact request
        log("trigger button", { position: p.address, status: t.status, result: t.body });
      }
      if (p.status === "Triggered") {
        const r = await buildSignSend("/api/tx/claim", { position: p.address }); // the Claim button
        log("claim button", { position: p.address, status: r.status, result: r.body });
        if (r.ok) {
          const proof = await call(`/api/positions/${p.address}`);
          log("proof explorer", { position: p.address, status: proof.status, evidence: proof.body.evidence, transactions: proof.body.transactions });
          done = true;
        }
      }
    }
  }
  log(done ? "GATE3 PASS: buy, trigger and claim through the app routes" : "GATE3 TIMEOUT: no touch within the window", { positions: mine });
  process.exit(done ? 0 : 2);
})().catch((e) => { log("gate3 error", { error: String(e) }); process.exit(1); });
