// Feed refresh from the app server, so buys work with the keeper process off (SPEC: "A dead keeper must not
// break judging"). Same rules as the keeper's refresher (scripts/lib/feed.ts, unit-tested in scripts/test_feed.ts):
// refresh only when the on-chain SOL/USD push feed is older than 30 s, at most once per 30 s per server instance,
// 5-minute back-off after a Hermes 429, and only with a Hermes update newer than on chain. Posted by the keeper
// wallet (permissionless push-oracle `update_price_feed`); the Hermes key never leaves the server.
import * as c from "../../../scripts/lib/client";
import { FEED_REFRESH, pushFeedUpdate, refreshDecision } from "../../../scripts/lib/feed";
import { devnet, invalidate } from "./cache";

export type FeedRefreshResult =
  | { status: "fresh"; age_seconds: string }
  | { status: "updated"; signature: string; publish_time: string; txs: number; was_age_seconds: string }
  | { status: "skipped" | "unavailable" | "too_soon" | "backoff" | "no_key"; reason: string; age_seconds?: string };

let lastAttemptMs = 0;
let backoffUntilMs = 0;
let inflight: Promise<FeedRefreshResult> | null = null;

/** Refresh the push feed if it is stale. Concurrent callers share one attempt. Never throws for Hermes errors. */
export function refreshFeedIfStale(): Promise<FeedRefreshResult> {
  inflight ??= run().finally(() => { inflight = null; });
  return inflight;
}

async function run(): Promise<FeedRefreshResult> {
  c.loadEnv();
  const conn = await devnet();
  const onchain = await c.readPushFeed(conn);
  const age = BigInt(Math.floor(Date.now() / 1000)) - onchain.publishTime;
  const d = refreshDecision(age, Date.now(), lastAttemptMs, backoffUntilMs);
  if (!d.go) {
    if (d.reason === "fresh") return { status: "fresh", age_seconds: age.toString() };
    const reason = d.reason === "backoff"
      ? `Hermes rate limit: retry in ${Math.ceil((backoffUntilMs - Date.now()) / 1000)} s`
      : "A refresh was attempted less than 30 s ago";
    return { status: d.reason === "backoff" ? "backoff" : "too_soon", reason, age_seconds: age.toString() };
  }
  const key = process.env.PYTH_API_KEY;
  if (!key) return { status: "no_key", reason: "PYTH_API_KEY is not configured on this server", age_seconds: age.toString() };

  const previous = lastAttemptMs;
  lastAttemptMs = Date.now();
  let r: Awaited<ReturnType<typeof pushFeedUpdate>>;
  try {
    r = await pushFeedUpdate(conn, c.keypairFromEnv("KEEPER_KEYPAIR"), key, onchain.publishTime);
  } catch (e) {
    lastAttemptMs = previous; // an RPC error does not use up the 30 s slot (same as keeper/feed.ts)
    throw e;
  }
  if (r.status === "updated") {
    invalidate();
    return { status: "updated", signature: r.signature, publish_time: r.publish_time.toString(), txs: r.txs, was_age_seconds: age.toString() };
  }
  if (r.status === "unavailable" && r.http === 429) backoffUntilMs = Date.now() + FEED_REFRESH.backoffMs;
  return { status: r.status, reason: r.reason, age_seconds: age.toString() };
}
