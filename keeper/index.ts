// Tripwire keeper: one stateless Node process (devnet). Reads chain state only; no database.
//   feed refresh 10 s (only when the push feed is > 30 s old) · sigma 60 s · ladder 5 min · watcher 2 s (WebSocket price + 30 s position refresh) · expire 60 s
//   farm 60 s ("keeper test wallet") · autopilot 2 s (rules re-read every 30 s; L1) · heartbeat file every 5 s + GET http://127.0.0.1:$KEEPER_PORT/health
// Usage: npx tsx keeper/index.ts
import { createServer } from "http";
import { Connection } from "@solana/web3.js";
import * as c from "../scripts/lib/client";
import { readState } from "../scripts/lib/chain";
import { cache, expireTick, ladderTick, oracle, refreshPositions, setPrice, watchTick } from "./crank";
import { farmTick } from "./farm";
import { autopilotTick, refreshRules } from "./autopilot";
import { sigmaTick } from "./sigma";
import { phoenixTick } from "./phoenix";
import { feedTick } from "./feed";
import { FEED_REFRESH } from "../scripts/lib/feed";
import { errored, flushHeartbeat, hb, heartbeatJson, log } from "./log";

c.loadEnv();
const GENESIS_DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

function every(name: string, ms: number, fn: () => Promise<unknown>, runNow = true) {
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (e) { errored(name, e); } finally { busy = false; }
  };
  if (runNow) void run();
  setInterval(run, ms);
}

async function main() {
  const rpc = c.requireEnv("RPC_URL");
  const ws = process.env.WS_URL;
  const conn = new Connection(rpc, { commitment: "confirmed", wsEndpoint: ws });
  if ((await conn.getGenesisHash()) !== GENESIS_DEVNET) throw new Error("refusing to run: RPC is not devnet");
  const keeper = c.loadKeypair(c.requireEnv("KEEPER_KEYPAIR_PATH"));
  const farm = c.loadKeypair(c.requireEnv("FARM_KEYPAIR_PATH"));
  const st = await readState(conn);
  if (!st.vault.keeper.equals(keeper.publicKey)) throw new Error("KEEPER_KEYPAIR_PATH is not the vault's keeper");
  const mint = st.vault.usdc_mint;
  log("info", "keeper", "starting", { program: c.PROGRAM_ID.toBase58(), keeper: keeper.publicKey.toBase58(), farm_keeper_test_wallet: farm.publicKey.toBase58(), mint: mint.toBase58(), rpc_host: new URL(rpc).host, ws: !!ws });

  // price: WebSocket subscription on the push-feed account, with a polling fallback if it goes quiet
  setPrice(st.price, "rpc");
  let lastWs = 0;
  conn.onAccountChange(c.SOL_USD_PUSH_FEED, (ai) => {
    try { setPrice(c.decodePriceUpdateV2(ai.owner, ai.data), "ws"); lastWs = Date.now(); } catch (e) { errored("ws", e); }
  }, { commitment: "confirmed" });
  every("price_poll", 10_000, async () => {
    if (Date.now() - lastWs > 45_000) setPrice(await c.readPushFeed(conn), "rpc_poll");
  }, false);

  // Feed refresher: push a fresh Hermes update into the shard-0 SOL/USD push feed when Pyth's pusher stalls.
  const hermesKey = process.env.PYTH_API_KEY || undefined;
  log("info", "feed", hermesKey ? "feed refresher on (stale > 30 s, at most once per 30 s)" : "feed refresher OFF: no PYTH_API_KEY");
  every("feed_refresh", FEED_REFRESH.tickMs, () => feedTick(conn, keeper, hermesKey), false);

  let market = st.market, grace = st.vault.grace_secs;
  every("state", 60_000, async () => { const s = await readState(conn); market = s.market; grace = s.vault.grace_secs; }, false);
  every("sigma", 60_000, () => sigmaTick(conn));
  every("ladder", 5 * 60_000, async () => { const created = await ladderTick(conn, keeper); if (created.length) await refreshPositions(conn); });
  every("positions", 30_000, () => refreshPositions(conn));
  every("watcher", 2_000, () => watchTick(conn, keeper, market, grace), false);
  every("expire", 60_000, () => expireTick(conn, keeper, grace), false);
  every("farm", 60_000, async () => { await farmTick(conn, farm, mint); await refreshPositions(conn); }, false);
  every("phoenix", 10 * 60_000, () => phoenixTick());
  // L1 Autopilot: the keeper wallet is the agent users name in their rule
  every("autopilot_rules", 30_000, () => refreshRules(conn, keeper));
  every("autopilot", 2_000, () => autopilotTick(conn, keeper, mint), false);
  every("heartbeat", 5_000, async () => {
    if (oracle.px) hb.oracle = { ...hb.oracle!, age_s: Math.floor(Date.now() / 1000) - Number(oracle.px.publishTime) };
    hb.counters.cached_active_positions = cache.positions.length;
    flushHeartbeat();
  });

  const port = Number(process.env.KEEPER_PORT ?? 8787);
  createServer((req, res) => {
    if (req.url === "/health") { res.writeHead(200, { "content-type": "application/json" }); res.end(heartbeatJson()); return; }
    res.writeHead(404); res.end();
  }).listen(port, "127.0.0.1", () => log("info", "keeper", "health endpoint", { url: `http://127.0.0.1:${port}/health` }));
}

process.on("unhandledRejection", (e) => errored("unhandled", e));
main().catch((e) => { errored("keeper", e); process.exit(1); });
