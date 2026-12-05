// Keep the devnet SOL/USD push feed fresh when Pyth's own devnet pusher stalls.
// The account Tripwire reads (c.SOL_USD_PUSH_FEED) is the Pyth push-oracle feed for shard 0
// (PythSolanaReceiver.getPriceFeedAccountAddress(0, SOL_USD) = 7UVim…, checked 2026-12-05). The push-oracle
// `update_price_feed` instruction is permissionless: anyone may post a newer Full-verified Hermes update into it.
// Manual test 2026-12-05: 185 s old -> 4 s old, Full, 2 transactions, 0.00001515 SOL.
// Deviation from ADDENDUM A17 ("call Hermes only at touch time"), approved by the project owner on 2026-12-05:
// Hermes is also called while the feed is stale, at most once per minIntervalMs, with a back-off after HTTP 429.
// Worst-case feed age during a long stall: max(staleAfterSecs, minIntervalMs) + tickMs + txBudgetSecs = 55 s < 60 s.
import { Connection, Keypair } from "@solana/web3.js";
import * as c from "./client";
import { fetchHermes } from "./trigger";

const nodeRequire = (id: string): any => eval("require")(id);

export const FEED_REFRESH = {
  /** Refresh once the on-chain feed is older than this. Buys refuse at buy_max_age_secs (60 s on devnet). */
  staleAfterSecs: 30n,
  /** At most one refresh attempt per this many ms (bounds Hermes calls and SOL spend). */
  minIntervalMs: 30_000,
  /** Keeper loop period (keeper/index.ts) and a budget for the 2 update transactions to land. */
  tickMs: 10_000,
  txBudgetSecs: 15,
  /** Pause after Hermes HTTP 429 (A17 back-off). */
  backoffMs: 5 * 60_000,
  /** Push-oracle shard that holds the account Tripwire reads. */
  shardId: 0,
} as const;

export type RefreshDecision = { go: true } | { go: false; reason: "fresh" | "no_price" | "too_soon" | "backoff" };

/** Pure decision: should the keeper push a fresh update now? (unit-tested in scripts/test_feed.ts) */
export function refreshDecision(ageSecs: bigint | null, nowMs: number, lastAttemptMs: number, backoffUntilMs: number): RefreshDecision {
  if (ageSecs === null) return { go: false, reason: "no_price" };
  if (ageSecs <= FEED_REFRESH.staleAfterSecs) return { go: false, reason: "fresh" };
  if (nowMs < backoffUntilMs) return { go: false, reason: "backoff" };
  if (nowMs - lastAttemptMs < FEED_REFRESH.minIntervalMs) return { go: false, reason: "too_soon" };
  return { go: true };
}

export type PushResult =
  | { status: "updated"; signature: string; publish_time: bigint; txs: number }
  | { status: "skipped"; reason: string }
  | { status: "unavailable"; reason: string; http: number };

/** Fetch the latest Hermes update and post it into the shard-0 push feed, only if it is newer than on chain. */
export async function pushFeedUpdate(conn: Connection, payer: Keypair, apiKey: string, onchainPublishTime: bigint): Promise<PushResult> {
  const h = await fetchHermes(apiKey);
  if ("error" in h) return { status: "unavailable", reason: `hermes HTTP ${h.http}: ${h.error}`, http: h.http };
  const publishTime = BigInt(h.parsed[0].price.publish_time);
  if (publishTime <= onchainPublishTime) return { status: "skipped", reason: `Hermes update ${publishTime} is not newer than on-chain ${onchainPublishTime}` };
  const { PythSolanaReceiver } = nodeRequire("@pythnetwork/pyth-solana-receiver");
  const { sendTransactions } = nodeRequire("@pythnetwork/solana-utils");
  const { Wallet } = nodeRequire("@coral-xyz/anchor");
  const wallet = new Wallet(payer);
  const receiver = new PythSolanaReceiver({ connection: conn, wallet });
  const tb = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  await tb.addUpdatePriceFeed(h.binary.data, FEED_REFRESH.shardId);
  const txs = await tb.buildVersionedTransactions({ computeUnitPriceMicroLamports: 1_000, tightComputeBudget: true });
  const sigs: string[] = await sendTransactions(txs, conn, wallet);
  return { status: "updated", signature: sigs[sigs.length - 1], publish_time: publishTime, txs: sigs.length };
}
