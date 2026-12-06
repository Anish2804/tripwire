// Fresh-judge end-to-end run: a brand-new keypair goes through the app's own HTTP routes, the same ones the
// buttons call, signing where Phantom/Solflare would (signTransaction on the server-built transaction):
//   faucet -> buy (the closest buyable 1h Down and Up strikes) -> trigger (POST /api/hermes/update, the Trigger
//   button's relay, keeper wallet pays) -> claim (build, sign, send) -> proof explorer read.
// Real devnet transactions. Each step is timed; a step over 30 s is flagged SLOW. Waiting for SOL to touch a strike
// is market time, not a step, and is reported separately. If the keeper's own watcher triggers first (it watches
// every position), that is recorded as "triggered by the keeper watcher" instead of the relay.
// The new keypair is saved under keeper/state/ (gitignored) so a run that stops can still be claimed by hand.
// Usage: APP_URL=https://tripwire-devnet.vercel.app npx tsx scripts/judge_e2e.ts [maxWaitMinutes] [label]
import { appendFileSync, mkdirSync, writeFileSync } from "fs";
import { Connection, Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import dep from "../deployments/devnet.json";

const APP = process.env.APP_URL ?? "https://tripwire-devnet.vercel.app";
const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const maxWaitMs = Number(process.argv[2] ?? 120) * 60_000;
const label = process.argv[3] ?? "run";
const OUT = "docs/e2e/judge_e2e.jsonl";
mkdirSync("docs/e2e", { recursive: true });
mkdirSync("keeper/state", { recursive: true });

const kp = Keypair.generate();
const wallet = kp.publicKey.toBase58();
writeFileSync(`keeper/state/judge-${wallet}.json`, JSON.stringify(Array.from(kp.secretKey))); // gitignored
const conn = new Connection(RPC, "confirmed");
const t0 = Date.now();
const log = (msg: string, extra: Record<string, unknown> = {}) => {
  const line = JSON.stringify({ ts: new Date().toISOString(), label, wallet, t_s: Math.round((Date.now() - t0) / 100) / 10, msg, ...extra });
  console.log(line); appendFileSync(OUT, line + "\n");
};
/** One app call. Network errors ("fetch failed": the laptop's connection dropped) are retried 3 times with backoff;
 *  HTTP error responses are returned as they are. Every call here is safe to repeat: builds are read-only, re-sending
 *  a signed transaction keeps its signature, the faucet refuses a second drip on chain (D103), and a trigger on a
 *  shield that is no longer active is refused. */
async function call<T = any>(path: string, body?: unknown): Promise<{ status: number; body: T }> {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(APP + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
      return { status: r.status, body: (await r.json().catch(() => ({}))) as T };
    } catch (e) {
      if (attempt >= 3) throw e;
      log("network error, retrying", { path, attempt: attempt + 1, error: String(e).slice(0, 120) });
      await sleep(2_000 * 2 ** attempt);
    }
  }
}
async function buildSignSend(buildPath: string, body: Record<string, unknown>) {
  const b = await call(buildPath, { ...body, wallet });
  if (b.status !== 200) return { ok: false as const, status: b.status, body: b.body as any };
  const tx = VersionedTransaction.deserialize(Buffer.from(b.body.tx_base64, "base64"));
  tx.sign([kp]);
  const s = await call("/api/tx/send", { tx_base64: Buffer.from(tx.serialize()).toString("base64"), last_valid_block_height: b.body.last_valid_block_height });
  return { ok: s.status === 200, status: s.status, body: s.body as any, built: b.body };
}
const steps: { step: string; secs: number; ok: boolean; signature?: string; note?: string }[] = [];
async function timed<T>(step: string, f: () => Promise<{ ok: boolean; signature?: string; note?: string; value?: T }>) {
  const s = Date.now();
  const r = await f();
  const secs = Math.round((Date.now() - s) / 100) / 10;
  steps.push({ step, secs, ok: r.ok, signature: r.signature, note: r.note });
  log(`${step}: ${r.ok ? "ok" : "FAILED"}${secs > 30 ? " SLOW (>30 s)" : ""}`, { secs, signature: r.signature, note: r.note });
  return r;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

(async () => {
  log("start", { app: APP });
  // 1. faucet, then wait until both balances are visible on devnet (what the judge sees before buying)
  const f = await timed("faucet (0.02 SOL + 1,000 TEST USDC)", async () => {
    const r = await call("/api/faucet", { wallet });
    if (r.status !== 200) return { ok: false, note: `${r.status} ${JSON.stringify(r.body).slice(0, 200)}` };
    const mint = new PublicKey(dep.test_usdc_mint);
    for (let i = 0; i < 30; i++) {
      const [sol, toks] = await Promise.all([conn.getBalance(kp.publicKey), conn.getParsedTokenAccountsByOwner(kp.publicKey, { mint })]);
      if (sol > 0 && toks.value.length) return { ok: true, signature: r.body.signature };
      await sleep(1000);
    }
    return { ok: false, note: "funds not visible after 30 s" };
  });
  if (!f.ok) throw new Error("faucet failed");

  // 2. buy the closest buyable 1h Down and Up strikes (5 TEST USDC payout each), with /trade's 2% max-cost allowance
  const m = (await call("/api/markets")).body;
  if (m.mode !== "LIVE") throw new Error(`markets not LIVE (${m.mode})`);
  const mine: string[] = [];
  for (const kind of ["Down", "Up"]) {
    const rows = (m.tiers.find((t: any) => t.tier === "1h")?.series ?? []).filter((s: any) => s.kind === kind && s.indicative.buyable);
    rows.sort((a: any, b: any) => parseFloat(a.distance_from_spot) - parseFloat(b.distance_from_spot));
    const s = rows[0];
    if (!s) { log(`no buyable 1h ${kind} strike`); continue; }
    const r = await timed(`buy 1h ${kind} ${s.strike.display} (${s.distance_from_spot} away)`, async () => {
      const q = (await call(`/api/quote?series=${s.address}&payout=5000000`)).body;
      if (!q.buyable) return { ok: false, note: `not buyable: ${q.refusal?.message}` };
      const total = BigInt(q.quote.total.base_units);
      const maxCost = total + (total * 200n + 9_999n) / 10_000n;
      const b = await buildSignSend("/api/tx/buy", { series: s.address, payout: "5000000", max_cost: maxCost.toString() });
      if (b.ok) mine.push(b.built.position);
      return { ok: b.ok, signature: b.body.signature, note: b.ok ? `position ${b.built.position}, cost ${total} base units` : `${b.status} ${b.body.message ?? ""}` };
    });
    void r;
  }
  if (!mine.length) throw new Error("no buy succeeded");

  // 3. wait for a touch (market time); trigger through the Trigger button's relay as soon as the app says it can
  const waitStart = Date.now();
  let claimed = false;
  while (!claimed && Date.now() - waitStart < maxWaitMs) {
    await sleep(10_000);
    const pr = await call(`/api/positions?owner=${wallet}`);
    if (pr.status !== 200) { log("positions read failed", { status: pr.status }); continue; }
    for (const p of pr.body.positions.filter((x: any) => mine.includes(x.address))) {
      if (p.status === "Active" && p.trigger_ready_now) {
        log("touch seen by the app", { position: p.address, waited_s: Math.round((Date.now() - waitStart) / 1000), price: p.trigger_price });
        await timed("trigger (Trigger button relay, keeper wallet pays)", async () => {
          const t = await call("/api/hermes/update", { position: p.address });
          return { ok: t.status === 200 && t.body.result?.status === "triggered", signature: t.body.result?.signature, note: t.status === 200 ? undefined : `${t.status} ${t.body.error ?? ""}: ${t.body.message ?? ""}` };
        });
      }
      if (p.status === "Triggered") {
        if (!steps.some((s) => s.step.startsWith("trigger"))) log("triggered by the keeper watcher before the relay was pressed", { position: p.address, waited_s: Math.round((Date.now() - waitStart) / 1000) });
        const c = await timed("claim (build, sign, send)", async () => {
          const b = await buildSignSend("/api/tx/claim", { position: p.address });
          return { ok: b.ok, signature: b.body.signature, note: b.ok ? undefined : `${b.status} ${b.body.message ?? ""}` };
        });
        if (c.ok) {
          const proof = await call(`/api/positions/${p.address}`);
          log("proof explorer read", { position: p.address, status: proof.status, window_inside: proof.body?.evidence?.window?.inside, touch_holds: proof.body?.evidence?.touch?.holds, url: `${APP}/positions/${p.address}` });
          claimed = true;
          break;
        }
      }
    }
  }
  const slow = steps.filter((s) => s.secs > 30 || !s.ok).map((s) => s.step);
  log(claimed ? "E2E PASS: faucet, buy, trigger, claim" : `E2E NO TOUCH: SOL did not touch either strike within ${maxWaitMs / 60_000} min`,
    { steps, flagged: slow, positions: mine, wait_s: Math.round((Date.now() - waitStart) / 1000) });
  process.exit(claimed ? 0 : 2);
})().catch((e) => { log("E2E ERROR", { error: String(e), steps }); process.exit(1); });
