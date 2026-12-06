// Hermes-evidenced trigger on devnet (D106). The keeper's push-feed watcher normally triggers every touch first, so
// a trigger with a signed Hermes update had never landed. This run uses its own test wallet, which the keeper is
// told to leave alone (WATCHER_SKIP_OWNERS=<wallet>), and goes through the app's own routes:
//   faucet -> custom Drop and Rise strikes at the 0.5% edge (8h tier) -> buy both (5 TEST USDC payout)
//   -> poll the push feed over RPC every 5 s (no Hermes) -> on a touch, fetch the signed Hermes update for that
//      moment, post it with the Pyth receiver and call trigger_position (keeper wallet pays) -> claim.
// Hermes is called only when a touch is already visible (A17): first the latest update, then, if SOL moved back,
// the update at the push feed's touching publish_time. Real devnet transactions; output in docs/e2e/hermes_trigger.jsonl.
// Usage: APP_URL=https://tripwire-devnet.vercel.app npx tsx scripts/hermes_trigger_proof.ts <keypair.json> [maxWaitMinutes]
import { appendFileSync, mkdirSync, readFileSync } from "fs";
import { Connection, Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import * as c from "./lib/client";
import { readState, touchVerdict } from "./lib/chain";
import { triggerViaHermes, type TriggerResult } from "./lib/trigger";
import { customRange } from "./lib/custom";

c.loadEnv();
const APP = process.env.APP_URL ?? "https://tripwire-devnet.vercel.app";
const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.argv[2], "utf8"))));
const wallet = kp.publicKey.toBase58();
const maxWaitMs = Number(process.argv[3] ?? 240) * 60_000;
const OUT = "docs/e2e/hermes_trigger.jsonl";
mkdirSync("docs/e2e", { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (msg: string, extra: Record<string, unknown> = {}) => {
  const line = JSON.stringify({ ts: new Date().toISOString(), wallet, msg, ...extra }, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  console.log(line); appendFileSync(OUT, line + "\n");
};
async function call(path: string, body?: unknown): Promise<{ status: number; body: any }> {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(APP + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
      return { status: r.status, body: await r.json().catch(() => ({})) };
    } catch (e) { if (attempt >= 3) throw e; await sleep(2_000 * 2 ** attempt); }
  }
}
async function buildSignSend(path: string, body: Record<string, unknown>) {
  const b = await call(path, { ...body, wallet });
  if (b.status !== 200) return { ok: false, body: b.body, built: undefined as any };
  const tx = VersionedTransaction.deserialize(Buffer.from(b.body.tx_base64, "base64"));
  tx.sign([kp]);
  const s = await call("/api/tx/send", { tx_base64: Buffer.from(tx.serialize()).toString("base64"), last_valid_block_height: b.body.last_valid_block_height });
  return { ok: s.status === 200, body: s.body, built: b.body };
}

(async () => {
  const skip = (process.env.WATCHER_SKIP_OWNERS ?? "").split(",");
  log("start", { app: APP, note: skip.includes(wallet) ? "this wallet is in WATCHER_SKIP_OWNERS here" : "make sure the running keeper has WATCHER_SKIP_OWNERS=" + wallet });
  const key = process.env.PYTH_API_KEY;
  if (!key) throw new Error("PYTH_API_KEY missing in .env");
  const conn = new Connection(process.env.RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
  const keeper = c.keypairFromEnv("KEEPER_KEYPAIR");

  const f = await call("/api/faucet", { wallet });
  log("faucet", { status: f.status, signature: f.body.signature, error: f.body.error });
  await sleep(5_000);

  // custom strikes at the 0.5% edge of the 8h tier, one each side
  const m = (await call("/api/markets")).body;
  const spot = BigInt(m.oracle.spot.value_1e6);
  const positions: string[] = [];
  for (const kind of ["Down", "Up"] as const) {
    const { lo, hi } = customRange(kind, spot);
    const strike = kind === "Down" ? hi : lo;
    const usd = `${strike / 1_000_000n}.${((strike % 1_000_000n) / 10_000n).toString().padStart(2, "0")}`;
    const cs = await call("/api/series/custom", { kind, tier: "8h", strike: usd });
    log(`custom ${kind} ${usd}`, { status: cs.status, series: cs.body.series, signature: cs.body.signature, error: cs.body.error, message: cs.body.message });
    if (!cs.body.series) continue;
    const q = (await call(`/api/quote?series=${cs.body.series}&payout=5000000`)).body;
    if (!q.buyable) { log(`not buyable ${kind}`, { refusal: q.refusal }); continue; }
    const total = BigInt(q.quote.total.base_units);
    const b = await buildSignSend("/api/tx/buy", { series: cs.body.series, payout: "5000000", max_cost: (total + (total * 200n + 9_999n) / 10_000n).toString() });
    log(`buy ${kind} ${usd}`, { ok: b.ok, signature: b.body.signature, position: b.built?.position, cost_base_units: total, error: b.body.error, message: b.body.message });
    if (b.ok) positions.push(b.built.position);
  }
  if (!positions.length) throw new Error("no position bought");

  const start = Date.now();
  let hermesNext = 0;
  while (positions.length && Date.now() - start < maxWaitMs) {
    await sleep(5_000);
    let st;
    try { st = await readState(conn); } catch (e) { log("read failed", { error: String(e).slice(0, 100) }); continue; }
    const now = BigInt(Math.floor(Date.now() / 1000));
    for (const addr of [...positions]) {
      const pos = await c.fetchDecoded<c.Position>(conn, "Position", new PublicKey(addr));
      if (!pos) continue;
      if (pos.status !== "Active") { log("position no longer active", { position: addr, status: pos.status }); positions.splice(positions.indexOf(addr), 1); continue; }
      const series = (await c.fetchDecoded<c.Series>(conn, "Series", pos.series))!;
      const v = touchVerdict(pos, series, st.price, st.market, st.vault.grace_secs, now);
      if (!v.ok || Date.now() < hermesNext) continue;
      log("touch visible on the push feed", { position: addr, kind: series.kind, strike_1e6: series.strike, push_price: st.price.price, expo: st.price.expo, publish_time: st.price.publishTime, waited_s: Math.round((Date.now() - start) / 1000) });
      let r: TriggerResult = await triggerViaHermes(conn, keeper, new PublicKey(addr), key);
      log("hermes latest", r as any);
      if (r.status !== "triggered" && r.status !== "refused") {
        await sleep(1_500);
        r = await triggerViaHermes(conn, keeper, new PublicKey(addr), key, st.price.publishTime);
        log("hermes at the touching publish_time", r as any);
      }
      if (r.status === "unavailable" && /429/.test(r.reason)) hermesNext = Date.now() + 5 * 60_000;
      if (r.status !== "triggered") continue;
      positions.splice(positions.indexOf(addr), 1);
      await sleep(3_000);
      const cl = await buildSignSend("/api/tx/claim", { position: addr });
      log("claim", { ok: cl.ok, signature: cl.body.signature, error: cl.body.error, message: cl.body.message });
      log("DONE: Hermes-evidenced trigger landed", { position: addr, trigger_signature: r.signature, publish_time: r.publish_time, price: r.price, expo: r.expo });
      process.exit(0);
    }
  }
  log("stopped without a Hermes trigger", { remaining: positions });
  process.exit(1);
})().catch((e) => { log("error", { error: String(e).slice(0, 300) }); process.exit(1); });
