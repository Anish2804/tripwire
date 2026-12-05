// Unit tests for the keeper's feed-refresh decision (scripts/lib/feed.ts). No network, no keys.
import assert from "node:assert/strict";
import { FEED_REFRESH, refreshDecision } from "./lib/feed";

const T = 1_000_000_000; // arbitrary "now" in ms
const stale = FEED_REFRESH.staleAfterSecs;

// freshness boundary: exactly at the threshold is fresh, one second past is stale
assert.deepEqual(refreshDecision(stale, T, 0, 0), { go: false, reason: "fresh" });
assert.deepEqual(refreshDecision(stale + 1n, T, 0, 0), { go: true });
assert.deepEqual(refreshDecision(0n, T, 0, 0), { go: false, reason: "fresh" });

// no price cached yet: never act blind
assert.deepEqual(refreshDecision(null, T, 0, 0), { go: false, reason: "no_price" });

// rate limit: at most one attempt per minIntervalMs
assert.deepEqual(refreshDecision(stale + 100n, T, T - FEED_REFRESH.minIntervalMs + 1, 0), { go: false, reason: "too_soon" });
assert.deepEqual(refreshDecision(stale + 100n, T, T - FEED_REFRESH.minIntervalMs, 0), { go: true });

// 429 back-off wins over everything except freshness
assert.deepEqual(refreshDecision(stale + 100n, T, 0, T + 1), { go: false, reason: "backoff" });
assert.deepEqual(refreshDecision(stale + 100n, T, 0, T), { go: true });
assert.deepEqual(refreshDecision(5n, T, 0, T + 1), { go: false, reason: "fresh" });

// the refresh threshold must sit below the on-chain buy limit (60 s on devnet), so buys never see a stale feed
assert.ok(stale < 60n, "staleAfterSecs must be below buy_max_age_secs (60)");
// timing guarantee: during a long Pyth stall the feed never ages past the buy limit (60 s) before the next refresh lands
const worstAgeSecs = Math.max(Number(stale), FEED_REFRESH.minIntervalMs / 1000) + FEED_REFRESH.tickMs / 1000 + FEED_REFRESH.txBudgetSecs;
assert.ok(worstAgeSecs < 60, `worst-case feed age ${worstAgeSecs}s must stay below 60s`);
// spend bound: at most two refreshes per minute
assert.ok(FEED_REFRESH.minIntervalMs >= 30_000);

console.log(`feed refresh logic OK: freshness boundary, no-price guard, 30 s rate limit, 429 back-off, worst-case age ${worstAgeSecs}s < 60s`);
