// POST /api/series/custom: create a custom strike on demand (D102). The keeper key signs create_series (the program
// allows admin or keeper); the buyer then buys it like any ladder strike. Rules: scripts/lib/custom.ts.
import { PublicKey } from "@solana/web3.js";
import * as c from "@lib/client";
import { sendIxs } from "@lib/chain";
import { LADDER, tierOf } from "@lib/ladder";
import { checkCustom, customExpiry, GLOBAL_PER_HOUR, parseStrikeUsd, PER_IP_PER_HOUR } from "@lib/custom";

import { devnet, getInputs, invalidate } from "./cache";
import { devnetTrouble } from "./http";
import { breakerOf, nowFor } from "./markets";
import type { Inputs } from "./inputs";

type Res = { status: number; body: Record<string, unknown> };
const refuse = (status: number, error: string, message: string): Res => ({ status, body: { error, message } });

const perIp = new Map<string, number[]>();
let chain: Promise<unknown> = Promise.resolve(); // one create at a time per server instance (series ids are sequential)

/** Newest live ladder batch expiry for a tier (same grouping as /api/markets). */
export function batchExpiry(i: Inputs, tier: string, now: bigint): bigint | null {
  let best: bigint | null = null;
  for (const s of i.series) {
    if (s.expiry_ts <= now || tierOf(s.created_ts, s.expiry_ts)?.label !== tier) continue;
    if (best === null || s.expiry_ts > best) best = s.expiry_ts;
  }
  return best;
}

/** Custom series created in the last hour, read from chain (a series whose expiry is 1 s before another's). */
export function customCreatedLastHour(i: Inputs, now: bigint): number {
  const expiries = new Set(i.series.map((s) => s.expiry_ts));
  return i.series.filter((s) => s.created_ts > now - 3_600n && expiries.has(s.expiry_ts + 1n)).length;
}

export async function createCustom(body: Record<string, unknown>, ip: string): Promise<Res> {
  const kind = body.kind, tier = body.tier;
  if (kind !== "Down" && kind !== "Up") return refuse(400, "BadRequest", "kind must be Down or Up.");
  if (!LADDER.some((t) => t.label === tier)) return refuse(400, "BadRequest", "tier must be 1h, 8h, 24h or 7d.");
  const strike = parseStrikeUsd(String(body.strike ?? ""));
  if (strike === null) return refuse(400, "BadStrike", "Enter a strike in dollars with at most 2 decimals, for example 57.25.");

  const nowMs = Date.now();
  const recent = (perIp.get(ip) ?? []).filter((t) => nowMs - t < 3_600_000);
  if (recent.length >= PER_IP_PER_HOUR) return refuse(429, "TooManyCustom", `You can add ${PER_IP_PER_HOUR} custom strikes an hour. Pick one of the strikes already listed, or try later.`);

  const run = chain.then(async (): Promise<Res> => {
    invalidate();
    const { inputs: i } = await getInputs();
    if (i.mode !== "LIVE") return refuse(503, "ChainUnavailable", "Could not read devnet right now, so no strike was added. Try again in a minute.");
    const now = nowFor(i);
    if (breakerOf(i, now) !== "LIVE") return refuse(409, "NotLive", "Buying is not open right now (the price is stale or buying is paused), so no strike was added.");
    const batch = batchExpiry(i, tier as string, now);
    if (batch === null) return refuse(409, "NoLadder", `No live ${tier} ladder right now; the keeper recreates it within a few minutes.`);
    const spot = c.pythTo1e6(i.oracle.price, i.oracle.expo);
    const chk = checkCustom(kind, strike, spot, batch, now);
    if (!chk.ok) return refuse(409, chk.error, chk.message);
    const expiry = customExpiry(batch);
    const existing = i.series.find((s) => s.kind === kind && s.strike === strike && (s.expiry_ts === expiry || s.expiry_ts === batch));
    if (existing) return { status: 200, body: { created: false, series: existing.key, expiry_ts: existing.expiry_ts.toString(), strike_1e6: strike.toString(), kind } };
    if (customCreatedLastHour(i, now) >= GLOBAL_PER_HOUR)
      return refuse(429, "CustomCapReached", "Many custom strikes were added in the last hour. Pick one of the listed strikes, or try again later.");

    const conn = await devnet();
    const keeper = c.keypairFromEnv("KEEPER_KEYPAIR");
    const market = c.marketPda("SOL/USD");
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const id = (await c.fetchDecoded<c.Market>(conn, "Market", market))!.series_count;
      const series: PublicKey = c.seriesPda(market, id);
      try {
        const sig = await sendIxs(conn, [c.ix("create_series", { authority: keeper.publicKey, vault_state: c.vaultPda(), market, series },
          { series_id: id, kind, strike, expiry_ts: expiry })], [keeper], 60_000);
        perIp.set(ip, [...recent, nowMs]);
        invalidate();
        return { status: 200, body: { created: true, series: series.toBase58(), signature: sig, explorer: c.solscanTx(sig), expiry_ts: expiry.toString(), strike_1e6: strike.toString(), kind, created_by: "keeper wallet" } };
      } catch (e) { lastErr = e; } // the keeper ladder may have taken this series id: re-read and retry
    }
    const t = devnetTrouble(lastErr, "add this strike");
    return refuse(502, t.error, t.message);
  });
  chain = run.catch(() => undefined);
  try { return await run; } catch (e) { const t = devnetTrouble(e, "add this strike"); return refuse(502, t.error, t.message); }
}
