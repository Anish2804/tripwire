// Phoenix perp mark price (SPEC ADDENDUM A8 S1: "Phoenix mark basis display"). DISPLAY ONLY: Tripwire pays on the
// Pyth SOL/USD price, never on Phoenix, and perp inputs stay MANUAL (Phoenix positions are not read).
// Source, from the official docs (docs.phoenix.trade/api/exchange/get-mark-price, read 2026-12-05):
//   GET https://perp-api.phoenix.trade/v1/market/{symbol}/mark-price, no auth in the spec (security: []),
//   response { slot, slotIndex, symbol, markPrice: { price: <double>, slot } | null }. Mainnet (no devnet API).
// First probe 2026-12-05: {"symbol":"SOL","markPrice":{"price":56.86,...}} HTTP 200 in 0.63 s.
// The price is read from the raw JSON text as a decimal string and converted to 1e6 fixed point (no floats).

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
