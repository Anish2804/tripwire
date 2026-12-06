// Crank: ladder (every 5 min), position watcher (every 2 s), expire after grace (every 60 s).
import { Connection, Keypair } from "@solana/web3.js";
import * as c from "../scripts/lib/client";
import { listPositions, listSeries, PositionRow, readState, SeriesRow, sendIxs, touchVerdict, TxFailed } from "../scripts/lib/chain";
import { centre, LADDER, latestGroups, strikeFor, Tier } from "../scripts/lib/ladder";
export { latestGroups };
import { triggerIx } from "../scripts/lib/trigger";
import { count, errored, hb, log, loopDone, txDone } from "./log";

const nowS = () => BigInt(Math.floor(Date.now() / 1000));
const MIN_TIER_REFRESH_SECS = 60n * 60n; // cap drift refreshes to once an hour per tier (each series locks 0.00052 SOL rent; 20 min burned ~34 series/h)

/** Latest price seen on the push-feed account (WebSocket subscription, polling fallback). */
export const oracle: { px: c.PythPrice | null; source: string } = { px: null, source: "none" };
export function setPrice(px: c.PythPrice, source: string) {
  if (oracle.px && px.publishTime <= oracle.px.publishTime) return;
  oracle.px = px; oracle.source = source;
  const p1e6 = c.pythTo1e6(px.price, px.expo);
  hb.oracle = { price_1e6: p1e6.toString(), publish_time: px.publishTime.toString(), age_s: Number(nowS() - px.publishTime), source };
}

// ------------------------------------------------------------------ ladder

function needsRefresh(t: Tier, g: SeriesRow[] | undefined, spot: bigint, now: bigint): string | null {
  if (!g) return "missing";
  const remaining = g[0].expiry_ts - now;
  if (remaining < BigInt(t.refreshBelowSecs)) return `expiring (${remaining}s left)`;
  if (g.length < t.pctsBps.length * 2) return null; // partial batch (crash mid-ladder): wait for expiry
  const mid = centre(g);
  if (mid && now - g[0].created_ts >= MIN_TIER_REFRESH_SECS) {
    const driftBps = ((spot > mid ? spot - mid : mid - spot) * 10_000n) / mid;
    if (driftBps * 2n > BigInt(t.pctsBps[0])) return `spot drifted ${driftBps} bps from ${c.fmtUsd(mid)}`;
  }
  return null;
}

export async function ladderTick(conn: Connection, keeper: Keypair): Promise<SeriesRow[]> {
  const st = await readState(conn);
  const now = nowS();
  if (!st.price.full || now - st.price.publishTime > 120n) {
    log("warn", "ladder", "oracle stale; skipping ladder", { age_s: Number(now - st.price.publishTime) });
    loopDone("ladder");
    return [];
  }
  const latest = latestGroups(await listSeries(conn));
  const created: SeriesRow[] = [];
  let nextId = st.market.series_count;
  const market = c.marketPda("SOL/USD");
  for (const t of LADDER) {
    const why = needsRefresh(t, latest.get(t.label), st.spot1e6, now);
    if (!why) continue;
    log("info", "ladder", `refreshing ${t.label} tier`, { reason: why, spot_1e6: st.spot1e6 });
    const expiry = now + BigInt(t.secs);
    for (const bps of t.pctsBps) {
      for (const kind of ["Down", "Up"] as const) {
        const strike = strikeFor(st.spot1e6, kind, bps);
        const series = c.seriesPda(market, nextId);
        try {
          const sig = await sendIxs(conn, [c.ix("create_series", { authority: keeper.publicKey, vault_state: c.vaultPda(), market, series }, { series_id: nextId, kind, strike, expiry_ts: expiry })], [keeper], 60_000);
          txDone("create_series", sig);
          created.push({ key: series, market, series_id: nextId, kind, strike, created_ts: now, expiry_ts: expiry });
        } catch (e) {
          errored("ladder", e);
          // re-sync the id from chain before continuing (the tx may have landed, or another writer advanced it)
          nextId = (await c.fetchDecoded<c.Market>(conn, "Market", market))!.series_count;
          continue;
        }
        nextId += 1n;
        await new Promise((r) => setTimeout(r, 800));
      }
    }
  }
  loopDone("ladder");
  return created;
}

// ------------------------------------------------------------------ position watcher

export const cache: { positions: PositionRow[]; series: Map<string, SeriesRow>; refreshedAt: number } = { positions: [], series: new Map(), refreshedAt: 0 };

export async function refreshPositions(conn: Connection) {
  const [positions, series] = await Promise.all([listPositions(conn, "Active"), listSeries(conn)]);
  cache.positions = positions;
  cache.series = new Map(series.map((s) => [s.key.toBase58(), s]));
  cache.refreshedAt = Date.now();
  hb.counters.active_positions = positions.length;
  loopDone("positions_refresh");
}

const inflight = new Set<string>();
// Opt-in, empty by default (D106): wallets the push-feed watcher leaves alone, so scripts/hermes_trigger_proof.ts can
// land a Hermes-evidenced trigger for its own test wallet. Every other position is watched as before.
const SKIP_OWNERS = new Set((process.env.WATCHER_SKIP_OWNERS ?? "").split(",").map((x) => x.trim()).filter(Boolean));

/** Every 2 s: compare each Active position with the latest push-feed price; on a touch, trigger with it. */
export async function watchTick(conn: Connection, keeper: Keypair, market: c.Market, graceSecs: number) {
  const px = oracle.px;
  loopDone("watcher");
  if (!px) return;
  const now = nowS();
  for (const p of cache.positions) {
    const s = cache.series.get(p.series.toBase58());
    const key = p.key.toBase58();
    if (!s || inflight.has(key) || SKIP_OWNERS.has(p.owner.toBase58())) continue;
    const v = touchVerdict(p, s, px, market, graceSecs, now);
    if (!v.ok) continue;
    inflight.add(key);
    log("info", "watcher", "touch detected", { position: key, kind: s.kind, strike_1e6: s.strike, price: px.price, expo: px.expo, publish_time: px.publishTime });
    try {
      const sig = await sendIxs(conn, [triggerIx(p.key, p.series, c.SOL_USD_PUSH_FEED)], [keeper], 120_000);
      txDone("trigger_position", sig);
      p.status = "Triggered";
      cache.positions = cache.positions.filter((x) => x.key.toBase58() !== key);
    } catch (e) {
      // e.g. the push account moved on to a non-touching update before landing: the program refuses (NotTouched)
      count("trigger_refused");
      errored("watcher", e instanceof TxFailed && e.code ? new Error(`trigger refused: ${e.code}`) : e);
    } finally {
      inflight.delete(key);
    }
  }
}

// ------------------------------------------------------------------ expire

export async function expireTick(conn: Connection, keeper: Keypair, graceSecs: number) {
  const now = nowS();
  for (const p of cache.positions) {
    const s = cache.series.get(p.series.toBase58());
    if (!s || now < s.expiry_ts + BigInt(graceSecs) + 5n) continue;
    try {
      const sig = await sendIxs(conn, [c.ix("expire_position", { vault_state: c.vaultPda(), series: p.series, position: p.key })], [keeper], 60_000);
      txDone("expire_position", sig);
      cache.positions = cache.positions.filter((x) => !x.key.equals(p.key));
    } catch (e) {
      errored("expire", e);
    }
  }
  loopDone("expire");
}
