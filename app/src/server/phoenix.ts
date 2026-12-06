// Phoenix perp mark price (SPEC ADDENDUM A8 S1: "Phoenix mark basis display") and, since D117, a wallet's Phoenix SOL
// position (read-only, below). Tripwire still pays on the Pyth SOL/USD price, never on Phoenix: the position is used
// to prefill perp inputs and to convert Phoenix's liquidation price into a Pyth strike (scripts/lib/basis.ts).
// Source, from the official docs (docs.phoenix.trade/api/exchange/get-mark-price, read 2026-12-05):
//   GET https://perp-api.phoenix.trade/v1/market/{symbol}/mark-price, no auth in the spec (security: []),
//   response { slot, slotIndex, symbol, markPrice: { price: <double>, slot } | null }. Mainnet (no devnet API).
// First probe 2026-12-05: {"symbol":"SOL","markPrice":{"price":56.86,...}} HTTP 200 in 0.63 s.
// The price is read from the raw JSON text as a decimal string and converted to 1e6 fixed point (no floats).

import { parsePhoenixSolPositions, type VenuePosition } from "../../../scripts/lib/basis";

const URL_SOL = "https://perp-api.phoenix.trade/v1/market/SOL/mark-price";
const CACHE_MS = 15_000; // docs: "do not poll market stats in a tight loop"
const TIMEOUT_MS = 5_000;

export type PhoenixMark =
  | { available: true; symbol: "SOL"; mark_1e6: bigint; slot: string; fetched_at: string; source: string }
  | { available: false; reason: string; fetched_at: string; source: string };

let cache: { at: number; value: PhoenixMark } | null = null;

/** "56.86" -> 56_860_000n (1e6 fixed point, truncated past 6 decimals). Null if not a plain positive decimal. */
export function decimalTo1e6(s: string): bigint | null {
  const m = /^([0-9]+)(?:\.([0-9]+))?$/.exec(s);
  if (!m) return null;
  const v = BigInt(m[1]) * 1_000_000n + BigInt(((m[2] ?? "") + "000000").slice(0, 6));
  return v > 0n ? v : null;
}

/** Pull markPrice.price and its slot out of the raw response text without going through a JS number. */
export function parseMarkPrice(raw: string): { mark_1e6: bigint; slot: string } | null {
  const obj = /"markPrice"\s*:\s*(\{[^{}]*\})/.exec(raw)?.[1]; // null markPrice -> no match
  if (!obj) return null;
  const price = /"price"\s*:\s*([0-9]+(?:\.[0-9]+)?)\s*[,}]/.exec(obj)?.[1];
  const slot = /"slot"\s*:\s*([0-9]+)/.exec(obj)?.[1];
  const mark = price ? decimalTo1e6(price) : null;
  return mark !== null && slot ? { mark_1e6: mark, slot } : null;
}

export async function phoenixSolMark(): Promise<PhoenixMark> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const fetched_at = new Date().toISOString();
  let value: PhoenixMark;
  try {
    const r = await fetch(URL_SOL, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    const raw = await r.text();
    const p = r.ok ? parseMarkPrice(raw) : null;
    value = p
      ? { available: true, symbol: "SOL", mark_1e6: p.mark_1e6, slot: p.slot, fetched_at, source: URL_SOL }
      : { available: false, reason: r.ok ? "Phoenix returned no SOL mark price" : `Phoenix API HTTP ${r.status}`, fetched_at, source: URL_SOL };
  } catch (e) {
    value = { available: false, reason: `Phoenix API unreachable: ${(e as Error).message.slice(0, 80)}`, fetched_at, source: URL_SOL };
  }
  cache = { at: Date.now(), value };
  return value;
}

// ---- D117: read a wallet's Phoenix SOL perp position (mainnet, read-only, public endpoint, no keys) ----------------
// GET /v1/trader/state/{authority} (docs.phoenix.trade/api/trader/get-trader-state, `security: []`) and the market
// config GET /v1/view/exchange/market/SOL for baseLotsDecimals. Values are parsed without floats (scripts/lib/basis).

const API = "https://perp-api.phoenix.trade";
let lotsCache: { at: number; decimals: number } | null = null;
const posCache = new Map<string, { at: number; value: PhoenixPositions }>();
const POS_CACHE_MS = 10_000, POS_CACHE_MAX = 500;

export type PhoenixPositions =
  | { available: true; authority: string; positions: VenuePosition[]; slot: string | null; fetched_at: string; source: string }
  | { available: false; reason: string; fetched_at: string; source: string };

async function baseLotsDecimals(): Promise<number> {
  if (lotsCache && Date.now() - lotsCache.at < 3_600_000) return lotsCache.decimals;
  const r = await fetch(`${API}/v1/view/exchange/market/SOL`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  if (!r.ok) throw new Error(`Phoenix market config HTTP ${r.status}`);
  const d = (await r.json()) as { baseLotsDecimals?: unknown };
  if (typeof d.baseLotsDecimals !== "number" || !Number.isInteger(d.baseLotsDecimals) || d.baseLotsDecimals < 0 || d.baseLotsDecimals > 12) throw new Error("Phoenix market config has no baseLotsDecimals");
  lotsCache = { at: Date.now(), decimals: d.baseLotsDecimals };
  return d.baseLotsDecimals;
}

/** authority must already be a validated base58 public key. */
export async function phoenixSolPositions(authority: string): Promise<PhoenixPositions> {
  const hit = posCache.get(authority);
  if (hit && Date.now() - hit.at < POS_CACHE_MS) return hit.value;
  const source = `${API}/v1/trader/state/${authority}`;
  const fetched_at = new Date().toISOString();
  let value: PhoenixPositions;
  try {
    const [dec, r] = await Promise.all([baseLotsDecimals(), fetch(source, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" })]);
    if (!r.ok) throw new Error(`Phoenix API HTTP ${r.status}`);
    const body = (await r.json()) as { slot?: unknown };
    value = { available: true, authority, positions: parsePhoenixSolPositions(body, dec), slot: body.slot != null ? String(body.slot) : null, fetched_at, source };
  } catch (e) {
    value = { available: false, reason: `Could not read Phoenix: ${(e as Error).message.slice(0, 100)}`, fetched_at, source };
  }
  if (posCache.size >= POS_CACHE_MAX) posCache.clear();
  posCache.set(authority, { at: Date.now(), value });
  return value;
}
