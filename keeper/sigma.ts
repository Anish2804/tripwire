// Sigma (every 60 s). SPEC: realised vol from Pyth Benchmarks candles, else the fixed default.
// Phase 0: the Benchmarks TradingView endpoint returns 404, so the fallback (8000 bps) is used (A20).
// The keeper holds no admin key and the program has no keeper-authorised sigma instruction, so the keeper
// never changes on-chain sigma: it reports the source and what is applied on chain (a disclosed trust assumption).
import { Connection } from "@solana/web3.js";
import * as c from "../scripts/lib/client";
import { hb, log, loopDone } from "./log";

export const FALLBACK_SIGMA_BPS = 8_000;
const BENCHMARKS = "https://benchmarks.pyth.network/v1/shims/tradingview/history";

export async function sigmaTick(conn: Connection) {
  const now = Math.floor(Date.now() / 1000);
  let source = "fallback";
  let detail = "";
  try {
    const r = await fetch(`${BENCHMARKS}?symbol=Crypto.SOL/USD&resolution=60&from=${now - 86_400}&to=${now}`);
    detail = `benchmarks HTTP ${r.status}`;
    if (r.ok) {
      // Shape not verified (endpoint has only ever returned 404); keep the fallback until it is.
      source = "fallback";
      detail += " (candle format [UNVERIFIED]; not used)";
    }
  } catch (e) {
    detail = `benchmarks error: ${(e as Error).message}`;
  }
  const m = await c.fetchDecoded<c.Market>(conn, "Market", c.marketPda("SOL/USD"));
  const prev = hb.sigma?.detail;
  hb.sigma = { source, fallback_bps: FALLBACK_SIGMA_BPS, onchain_bps: m?.sigma_bps ?? null, detail, checked_at: new Date().toISOString() };
  if (prev !== detail) log("info", "sigma", "sigma source", hb.sigma);
  loopDone("sigma");
}
