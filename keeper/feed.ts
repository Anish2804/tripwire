// Feed refresher (every 10 s): when Pyth's devnet pusher stalls, push the latest Hermes update into the
// SOL/USD push feed so buys are not blocked by StaleOracle. See scripts/lib/feed.ts for the rules and limits.
import { Connection, Keypair } from "@solana/web3.js";
import * as c from "../scripts/lib/client";
import { FEED_REFRESH, pushFeedUpdate, refreshDecision } from "../scripts/lib/feed";
import { oracle, setPrice } from "./crank";
import { count, hb, log, loopDone, txDone } from "./log";

let lastAttemptMs = 0;
let backoffUntilMs = 0;

export async function feedTick(conn: Connection, keeper: Keypair, apiKey: string | undefined): Promise<void> {
  loopDone("feed_refresh");
  if (!apiKey) return; // disabled without a Hermes key (logged once at start-up)
  const nowMs = Date.now();
  const age = oracle.px ? BigInt(Math.floor(nowMs / 1000)) - oracle.px.publishTime : null;
  const d = refreshDecision(age, nowMs, lastAttemptMs, backoffUntilMs);
  if (!d.go) return;

  // Re-read the account first: the WebSocket may lag, and Pyth may have just pushed.
  const onchain = await c.readPushFeed(conn);
  setPrice(onchain, "rpc_poll");
  const ageNow = BigInt(Math.floor(Date.now() / 1000)) - onchain.publishTime;
  if (ageNow <= FEED_REFRESH.staleAfterSecs) return;

  // Count the attempt against minIntervalMs only once it has sent or been answered. A thrown error (RPC 429,
  // "fetch failed", blockhash) retries on the next 10 s tick: otherwise one RPC hiccup pushes the next try out by
  // 30 s and the feed can pass the 60 s buy limit (seen once on 2026-12-05: 68 s).
  const previousAttemptMs = lastAttemptMs;
  lastAttemptMs = nowMs;
  let r: Awaited<ReturnType<typeof pushFeedUpdate>>;
  try {
    r = await pushFeedUpdate(conn, keeper, apiKey, onchain.publishTime);
  } catch (e) {
    lastAttemptMs = previousAttemptMs;
    count("feed_refresh_failed");
    throw e; // logged by the loop runner; next tick retries
  }
  if (r.status === "updated") {
    txDone("update_price_feed", r.signature);
    setPrice(await c.readPushFeed(conn), "keeper_refresh");
    log("info", "feed", "refreshed stale push feed", { was_age_s: Number(ageNow), new_publish_time: r.publish_time, txs: r.txs });
  } else if (r.status === "unavailable") {
    count("feed_refresh_unavailable");
    if (r.http === 429) backoffUntilMs = Date.now() + FEED_REFRESH.backoffMs;
    log("warn", "feed", "feed refresh unavailable", { reason: r.reason, backoff_s: r.http === 429 ? FEED_REFRESH.backoffMs / 1000 : 0 });
  } else {
    log("info", "feed", "feed refresh skipped", { reason: r.reason });
  }
  hb.counters.feed_refresh_attempts = (hb.counters.feed_refresh_attempts ?? 0) + 1;
}
