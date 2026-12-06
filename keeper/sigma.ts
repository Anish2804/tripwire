// Sigma (every 60 s): realised SOL/USD volatility from the Pyth price the keeper already reads (the devnet push-feed
// account), replacing the fixed 80% default (A20: Pyth Benchmarks returns 404; D101). No extra Hermes calls (A17).
//  - Sample: one (publish_time, price) per minute, kept 25 h in keeper/state/price_samples.jsonl (survives restarts).
//  - Measure: scripts/lib/vol.ts (5-min log returns, gaps skipped, at least 6 h, up to 24 h, clamped [30%, 200%]).
//  - Apply: if ADMIN_KEYPAIR_PATH is set, upsert_market with the measured sigma (symbol, feed id and confidence cap
//    unchanged), at most hourly and only on a change of 1 vol point or more. Without the admin key it only measures.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { Connection, Keypair } from "@solana/web3.js";
import * as c from "../scripts/lib/client";
import { sendIxs } from "../scripts/lib/chain";
import { realisedVol, shouldWrite, WINDOW_SECS, type Sample } from "../scripts/lib/vol";
import { oracle } from "./crank";
import { errored, hb, log, loopDone, STATE_DIR, txDone } from "./log";

export const FALLBACK_SIGMA_BPS = 8_000;
const SAMPLES_PATH = join(STATE_DIR, "price_samples.jsonl");
const KEEP_SECS = WINDOW_SECS + 3600;

let samples: Sample[] = [];
let lastSampleT = 0;
let lastCompact = 0;
let admin: Keypair | null | undefined;

function loadSamples() {
  if (!existsSync(SAMPLES_PATH)) return;
  for (const line of readFileSync(SAMPLES_PATH, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { const o = JSON.parse(line) as { t: number; p: string }; samples.push({ t: o.t, p1e6: BigInt(o.p) }); } catch { /* skip a torn line */ }
  }
  samples.sort((a, b) => a.t - b.t);
  lastSampleT = samples.length ? samples[samples.length - 1].t : 0;
  log("info", "sigma", "price samples loaded", { count: samples.length });
}

function adminKey(): Keypair | null {
  if (admin !== undefined) return admin;
  const p = process.env.ADMIN_KEYPAIR_PATH;
  admin = p ? c.loadKeypair(p) : null;
  log("info", "sigma", admin ? "sigma writer ON (admin key loaded)" : "sigma writer OFF: no ADMIN_KEYPAIR_PATH (measure only)");
  return admin;
}

export async function sigmaTick(conn: Connection) {
  if (!samples.length && !lastSampleT) loadSamples();
  const now = Math.floor(Date.now() / 1000);

  // 1. sample (only verified, new, recent prices)
  const px = oracle.px;
  if (px && px.full && px.feedIdHex === c.SOL_USD_FEED_HEX) {
    const t = Number(px.publishTime);
    if (t > lastSampleT && now - t <= 120 && t - lastSampleT >= 55) {
      const s = { t, p1e6: c.pythTo1e6(px.price, px.expo) };
      samples.push(s); lastSampleT = t;
      appendFileSync(SAMPLES_PATH, JSON.stringify({ t, p: s.p1e6.toString() }) + "\n");
    }
  }
  if (now - lastCompact > 3600) {
    samples = samples.filter((s) => s.t > now - KEEP_SECS);
    writeFileSync(SAMPLES_PATH, samples.map((s) => JSON.stringify({ t: s.t, p: s.p1e6.toString() })).join("\n") + (samples.length ? "\n" : ""));
    lastCompact = now;
  }

  // 2. measure and compare with the chain
  const v = realisedVol(samples, now);
  const m = await c.fetchDecoded<c.Market>(conn, "Market", c.marketPda("SOL/USD"));
  const key = adminKey();
  hb.sigma = {
    source: v.ok ? "realised_pyth_push_feed" : "collecting",
    measured_bps: v.ok ? v.bps : null, raw_bps: v.ok ? v.raw_bps : null, clamped: v.ok ? v.clamped : null,
    returns: v.returns, window_h: Math.round((v.window_secs / 3600) * 10) / 10, note: v.ok ? null : v.reason,
    onchain_bps: m?.sigma_bps ?? null, onchain_set_at: m ? new Date(Number(m.last_sigma_ts) * 1000).toISOString() : null,
    writer: key ? "on" : "off", checked_at: new Date().toISOString(),
  };

  // 3. apply on chain (admin key, hourly, only a real change)
  if (v.ok && m && key && shouldWrite(v.bps, m.sigma_bps, Number(m.last_sigma_ts), now)) {
    try {
      const sig = await sendIxs(conn, [c.ix("upsert_market", { admin: key.publicKey, vault_state: c.vaultPda(), market: c.marketPda("SOL/USD") },
        { symbol: m.symbol, pyth_feed_id: Buffer.from(m.pyth_feed_id), sigma_bps: v.bps, max_conf_bps: m.max_conf_bps })], [key]);
      txDone("set_sigma", sig);
      log("info", "sigma", "sigma updated on chain", { from_bps: m.sigma_bps, to_bps: v.bps, raw_bps: v.raw_bps, returns: v.returns, window_h: hb.sigma.window_h, signature: sig });
    } catch (e) { errored("sigma", e); }
  }
  loopDone("sigma");
}
