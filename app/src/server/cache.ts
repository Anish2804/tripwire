// 30-second in-memory cache with in-flight de-duplication, and the LIVE -> SNAPSHOT fallback.
// The SOL/USD price alone is re-read every 5 s (one getAccountInfo), so the breaker badge tracks the chain:
// with a 30 s price, a feed the keeper had already refreshed could still be shown as STALE_ORACLE.
import { Connection } from "@solana/web3.js";
import * as c from "../../../scripts/lib/client";
import { Inputs, readLiveInputs, readSnapshot } from "./inputs";

export const CACHE_MS = 30_000;
export const ORACLE_CACHE_MS = 5_000;
const GENESIS_DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

let conn: Connection | null = null;
let genesisOk: Promise<void> | null = null;

/** Devnet connection from RPC_URL / WS_URL (.env). Refuses any non-devnet cluster (ADDENDUM A16). */
export async function devnet(): Promise<Connection> {
  if (!conn) {
    c.loadEnv();
    conn = new Connection(c.requireEnv("RPC_URL"), { commitment: "confirmed", wsEndpoint: process.env.WS_URL });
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

/** LIVE inputs (30 s cache). If devnet cannot be read, the committed snapshot, labelled SNAPSHOT. */
export async function getInputs(): Promise<Sourced> {
  try {
    const { value } = await cached("inputs", CACHE_MS, async () => readLiveInputs(await devnet()));
    return { inputs: await withFreshOracle(value) };
  } catch (e) {
    return { inputs: readSnapshot(), live_error: (e as Error).message.slice(0, 200) };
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
