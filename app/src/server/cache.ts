// 30-second in-memory cache with in-flight de-duplication, and the LIVE -> SNAPSHOT fallback.
// The SOL/USD price alone is re-read every 5 s (one getAccountInfo), so the breaker badge tracks the chain:
// with a 30 s price, a feed the keeper had already refreshed could still be shown as STALE_ORACLE.
import { Connection, type ConnectionConfig } from "@solana/web3.js";
import * as c from "../../../scripts/lib/client";
import { Inputs, readLiveInputs, readSnapshot } from "./inputs";
import { failoverFetch, type FailoverState } from "../../../scripts/lib/rpc";

export const CACHE_MS = 30_000;
export const ORACLE_CACHE_MS = 5_000;
const GENESIS_DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

let conn: Connection | null = null;
let genesisOk: Promise<void> | null = null;
/** Failover counters for /api/health (null until the first connection). */
export let rpcFailover: FailoverState | null = null;

/** Devnet connection from RPC_URL / WS_URL (.env). Refuses any non-devnet cluster (ADDENDUM A16). */
export async function devnet(): Promise<Connection> {
  if (!conn) {
    c.loadEnv();
    const f = failoverFetch();
    rpcFailover = f.state;
    conn = new Connection(c.requireEnv("RPC_URL"), {
      commitment: "confirmed", wsEndpoint: process.env.WS_URL, disableRetryOnRateLimit: true,
      fetch: f.fetch as unknown as ConnectionConfig["fetch"],
    });
  }
  const cn = conn;
  genesisOk ??= cn.getGenesisHash().then((g) => { if (g !== GENESIS_DEVNET) throw new Error("RPC_URL is not devnet"); });
  try { await genesisOk; } catch (e) { genesisOk = null; throw e; }
  return cn;
}

interface Entry<T> { at: number; value?: T; inflight?: Promise<T> }
const store = new Map<string, Entry<unknown>>();

export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<{ value: T; cachedAt: number }> {
  const e = store.get(key) as Entry<T> | undefined;
  if (e?.value !== undefined && Date.now() - e.at < ttlMs) return { value: e.value, cachedAt: e.at };
  if (e?.inflight) return { value: await e.inflight, cachedAt: Date.now() };
  const inflight = fn();
  store.set(key, { ...(e ?? { at: 0 }), inflight });
  try {
    const value = await inflight;
    store.set(key, { at: Date.now(), value });
    return { value, cachedAt: Date.now() };
  } catch (err) {
    store.set(key, { at: e?.at ?? 0, value: e?.value });
    throw err;
  }
}

export interface Sourced { inputs: Inputs; live_error?: string }

/** If a live read fails, the last good live read is served for up to this long (with live_error set) before the
 *  committed snapshot (D111). Its as_of shows when it was read; the price is re-read separately every 5 s. */
export const LAST_GOOD_MS = 5 * 60_000;

/** LIVE inputs (30 s cache). If devnet cannot be read: the last good live read (< 5 min), else the committed
 *  snapshot, labelled SNAPSHOT. */
let lastGood: { at: number; value: Inputs } | null = null; // survives invalidate()

export async function getInputs(): Promise<Sourced> {
  try {
    const { value, cachedAt } = await cached("inputs", CACHE_MS, async () => readLiveInputs(await devnet()));
    if (!lastGood || cachedAt >= lastGood.at) lastGood = { at: cachedAt, value };
    return { inputs: await withFreshOracle(value) };
  } catch (e) {
    const live_error = (e as Error).message.slice(0, 200);
    if (lastGood && Date.now() - lastGood.at < LAST_GOOD_MS) return { inputs: await withFreshOracle(lastGood.value), live_error };
    return { inputs: readSnapshot(), live_error };
  }
}

/** Overlay a 5 s-cached read of the push-feed account if it is newer. On any error keep the 30 s value. */
async function withFreshOracle(i: Inputs): Promise<Inputs> {
  try {
    const { value: px } = await cached("oracle", ORACLE_CACHE_MS, async () => c.readPushFeed(await devnet()));
    if (px.publishTime <= i.oracle.publish_time) return i;
    return { ...i, oracle: { ...i.oracle, full: px.full, price: px.price, conf: px.conf, expo: px.expo, publish_time: px.publishTime } };
  } catch {
    return i;
  }
}

/** Fresh LIVE inputs, bypassing the cache (used right before money moves, e.g. the faucet). */
export function invalidate(key = "inputs") { store.delete(key); }
