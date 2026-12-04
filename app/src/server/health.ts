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

/** The keeper wallet's newest transaction on devnet (public data). Used where the keeper process is not reachable. */
async function keeperLastTx(): Promise<Record<string, unknown>> {
  try {
    const conn = await devnet();
    const [s] = await conn.getSignaturesForAddress(new PublicKey(deployment.keeper), { limit: 1 });
    if (!s) return { last_onchain_tx: null };
    return { last_onchain_tx: { signature: s.signature, block_time: s.blockTime, ok: s.err === null } };
  } catch (e) { return { last_onchain_tx_error: (e as Error).message.slice(0, 120) }; }
}

export async function buildHealth() {
  const [{ inputs, live_error }, k] = await Promise.all([getInputs(), keeperHeartbeat()]);
  const now = nowFor(inputs);
  let keeper: Record<string, unknown>;
  if ("error" in k) {
    // Hosted app: the keeper runs on another machine, so its heartbeat cannot be read here. Say so, and show the
    // keeper wallet's latest devnet transaction as evidence instead of claiming a status.
    const last = await keeperLastTx();
    keeper = {
      status: "not_visible_from_this_server", via: "chain",
      note: "The keeper runs on a separate machine; this server cannot read its heartbeat. Shown: the keeper wallet's latest devnet transaction.",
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
    ok: inputs.mode === "LIVE" && keeper.status === "ok",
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
