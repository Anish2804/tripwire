// Health: keeper heartbeat (ADDENDUM A6) + chain/oracle state. The keeper is "ok" if its heartbeat is < 30 s old
// (same machine) or, on the hosted app, if devnet shows it keeping up its duties. `ok` also requires buying open.
import { readFileSync } from "fs";
import { join } from "path";
import { PublicKey } from "@solana/web3.js";
import { devnet, getInputs, rpcFailover } from "./cache";
import { deployment } from "./wallets";
import { breakerOf, nowFor, oracleAgeSecs } from "./markets";
import { tierOf } from "../../../scripts/lib/ladder";
import type { Inputs } from "./inputs";

const KEEPER_URL = `http://127.0.0.1:${process.env.KEEPER_PORT ?? 8787}/health`;
const HEARTBEAT_FILE = join(process.cwd().endsWith("app") ? join(process.cwd(), "..") : process.cwd(), "keeper", "state", "heartbeat.json");
const STALE_MS = 30_000;

async function keeperHeartbeat(): Promise<{ via: "keeper_http" | "heartbeat_file"; hb: Record<string, unknown> } | { via: "none"; error: string }> {
  try {
    const r = await fetch(KEEPER_URL, { signal: AbortSignal.timeout(1_500), cache: "no-store" });
    if (r.ok) return { via: "keeper_http", hb: (await r.json()) as Record<string, unknown> };
  } catch { /* fall through to the heartbeat file */ }
  try { return { via: "heartbeat_file", hb: JSON.parse(readFileSync(HEARTBEAT_FILE, "utf8")) }; }
  catch (e) { return { via: "none", error: (e as Error).message.slice(0, 120) }; }
}

/**
 * The newest devnet transaction SIGNED by the keeper wallet (fee payer = keeper). Transactions that only mention the
 * keeper (e.g. a SOL transfer to it) are skipped. Public data; cached 30 s to spare the RPC.
 */
const KEEPER_ACTIVE_SECS = 75 * 60; // the 1h ladder tier expires hourly, so a live keeper signs at least about hourly
let lastSignedCache: { at: number; value: Record<string, unknown> } | undefined;
async function keeperLastSignedTx(): Promise<Record<string, unknown>> {
  if (lastSignedCache && Date.now() - lastSignedCache.at < 30_000) return lastSignedCache.value;
  let value: Record<string, unknown>;
  try {
    const conn = await devnet();
    const keeper = new PublicKey(deployment.keeper);
    const sigs = await conn.getSignaturesForAddress(keeper, { limit: 25 });
    let found: Record<string, unknown> | null = null;
    for (const s of sigs.slice(0, 8)) {
      const tx = await conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      if (tx && tx.transaction.message.getAccountKeys().get(0)?.equals(keeper)) {
        found = { signature: s.signature, block_time: s.blockTime, ok: s.err === null };
        break;
      }
    }
    value = { last_keeper_signed_tx: found, checked_recent_txs: Math.min(sigs.length, 8) };
  } catch (e) { value = { last_keeper_signed_tx_error: (e as Error).message.slice(0, 120) }; }
  lastSignedCache = { at: Date.now(), value };
  return value;
}

/**
 * On-chain duties a running keeper always keeps up (keeper/crank.ts, keeper/feed.ts). When either lapses, the
 * keeper is not doing its job, whatever its last transaction says:
 *  - it rolls every ladder tier BEFORE it expires (5-min ladder loop), so the newest 1h batch never expires;
 *  - it refreshes the push feed once it is > 30 s old (worst case 55 s), so a feed > 90 s old means no refresh.
 */
const LADDER_LAPSE_TOLERANCE_SECS = 300n; // one missed 5-min ladder tick
const FEED_NOT_REFRESHED_SECS = 90n;
export function keeperDutyProblems(i: Inputs, now: bigint): string[] {
  if (i.mode !== "LIVE") return [];
  const problems: string[] = [];
  const newest1h = i.series.filter((s) => tierOf(s.created_ts, s.expiry_ts)?.label === "1h")
    .reduce<bigint | null>((m, s) => (m === null || s.expiry_ts > m ? s.expiry_ts : m), null);
  if (newest1h === null || newest1h + LADDER_LAPSE_TOLERANCE_SECS < now)
    problems.push(newest1h === null ? "no 1h ladder series exists" : `the 1h ladder lapsed ${now - newest1h} s ago (a running keeper rolls it before expiry)`);
  const feedAge = now - i.oracle.publish_time;
  if (feedAge > FEED_NOT_REFRESHED_SECS) problems.push(`the SOL/USD feed is ${feedAge} s old (a running keeper refreshes it after 30 s)`);
  return problems;
}

export async function buildHealth() {
  const [{ inputs, live_error }, k] = await Promise.all([getInputs(), keeperHeartbeat()]);
  const now = nowFor(inputs);
  let keeper: Record<string, unknown>;
  if ("error" in k) {
    // Hosted app: the keeper runs on another machine, so its heartbeat cannot be read here. Say so, and show the
    // keeper wallet's latest devnet transaction as evidence instead of claiming a status.
    const last = await keeperLastSignedTx();
    const t = (last.last_keeper_signed_tx as { block_time?: number | null } | null | undefined)?.block_time;
    const ageS = typeof t === "number" ? Math.floor(Date.now() / 1000) - t : null;
    const problems = keeperDutyProblems(inputs, now);
    if (ageS === null || ageS > KEEPER_ACTIVE_SECS) problems.unshift("no keeper-signed transaction in the last 75 min");
    keeper = {
      status: problems.length === 0 ? "active_on_chain" : "not_keeping_up",
      via: "chain", last_signed_tx_age_seconds: ageS, problems,
      note: "The keeper runs as a scheduled pass (POST /api/keeper/tick, about once a minute) or as a separate process, so this server has no live heartbeat to read. Evidence instead, all from devnet: a keeper-signed transaction in the last 75 min, a 1h ladder that has not lapsed, and a SOL/USD feed no older than 90 s (the keeper refreshes it after 30 s).",
      ...last,
    };
  }
  else {
    const updated = Date.parse(String(k.hb.updated_at));
    const ageMs = Date.now() - updated;
    // Same machine: a fresh heartbeat is required, and so are the on-chain duties (same rule as the hosted path).
    const problems = keeperDutyProblems(inputs, now);
    keeper = {
      status: ageMs >= STALE_MS ? "stale" : problems.length ? "not_keeping_up" : "ok", problems, heartbeat_age_seconds: Math.floor(ageMs / 1000), via: k.via,
      started_at: k.hb.started_at, last_loop: k.hb.last_loop, last_tx: k.hb.last_tx, last_error: k.hb.last_error,
      counters: k.hb.counters, sigma: k.hb.sigma, farm: k.hb.farm, phoenix: k.hb.phoenix,
    };
  }
  const breaker = breakerOf(inputs, now);
  const keeperOk = (keeper.status === "ok" || keeper.status === "active_on_chain");
  return {
    mode: inputs.mode,
    as_of: inputs.as_of,
    network: "DEVNET",
    // ok only when a user can buy right now AND the keeper is doing its job (HTTP 503 otherwise)
    ok: inputs.mode === "LIVE" && breaker === "LIVE" && keeperOk,
    buying_open: breaker === "LIVE",
    chain: {
      reachable: inputs.mode === "LIVE", live_error, program: inputs.program,
      chain_time: inputs.chain_time.toString(), breaker,
    },
    oracle: {
      account: inputs.oracle.account, publish_time: inputs.oracle.publish_time.toString(),
      age_seconds: oracleAgeSecs(inputs, now).toString(), fully_verified: inputs.oracle.full,
    },
    rpc: { failovers_to_public_devnet: rpcFailover?.failovers ?? 0, last_reason: rpcFailover?.lastReason ?? null,
      using_fallback_now: rpcFailover ? Date.now() < rpcFailover.primaryDownUntil : false },
    hermes: { key_configured: Boolean(process.env.PYTH_API_KEY), note: "Not polled by health checks (key quota); see POST /api/hermes/update." },
    keeper,
  };
}
