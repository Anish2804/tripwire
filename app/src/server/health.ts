// Health: keeper heartbeat (ADDENDUM A6) + chain/oracle state. The keeper is "ok" if its heartbeat is < 30 s old.
import { readFileSync } from "fs";
import { join } from "path";
import { PublicKey } from "@solana/web3.js";
import { devnet, getInputs } from "./cache";
import { deployment } from "./wallets";
import { breakerOf, nowFor } from "./markets";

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
    keeper = {
      status: ageS !== null && ageS <= KEEPER_ACTIVE_SECS ? "active_on_chain" : "no_recent_keeper_tx",
      via: "chain", last_signed_tx_age_seconds: ageS,
      note: "The keeper runs on a separate machine, so this server cannot read its heartbeat. Evidence instead: the newest devnet transaction signed by the keeper wallet (active if under 75 min old; the 1h ladder needs a new batch every hour).",
      ...last,
    };
  }
  else {
    const updated = Date.parse(String(k.hb.updated_at));
    const ageMs = Date.now() - updated;
    keeper = {
      status: ageMs < STALE_MS ? "ok" : "stale", heartbeat_age_seconds: Math.floor(ageMs / 1000), via: k.via,
      started_at: k.hb.started_at, last_loop: k.hb.last_loop, last_tx: k.hb.last_tx, last_error: k.hb.last_error,
      counters: k.hb.counters, sigma: k.hb.sigma, farm: k.hb.farm, phoenix: k.hb.phoenix,
    };
  }
  const breaker = breakerOf(inputs, now);
  return {
    mode: inputs.mode,
    as_of: inputs.as_of,
    network: "DEVNET",
    ok: inputs.mode === "LIVE" && (keeper.status === "ok" || keeper.status === "active_on_chain"),
    chain: {
      reachable: inputs.mode === "LIVE", live_error, program: inputs.program,
      chain_time: inputs.chain_time.toString(), breaker,
    },
    oracle: {
      account: inputs.oracle.account, publish_time: inputs.oracle.publish_time.toString(),
      age_seconds: (now - inputs.oracle.publish_time).toString(), fully_verified: inputs.oracle.full,
    },
    hermes: { key_configured: Boolean(process.env.PYTH_API_KEY), note: "Not polled by health checks (key quota); see POST /api/hermes/update." },
    keeper,
  };
}
