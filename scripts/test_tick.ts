// Hosted keeper tick (D109): pure rules and the one-transaction ladder batch. No RPC, no keys.
import assert from "assert";
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import * as c from "./lib/client";
import { LADDER, MIN_TIER_REFRESH_SECS, needsRefresh, strikeFor } from "./lib/ladder";
import { expireDue, ladderBatch, secretMatches } from "./lib/tick";
import type { PositionRow, SeriesRow } from "./lib/chain";

const tier = (l: string) => LADDER.find((t) => t.label === l)!;
const k = PublicKey.default;
const now = 1_796_560_000n;
const spot = 60_000_000n;

// ---- ladderBatch: keeper order, sequential ids, nearest-cent strikes
const b24 = ladderBatch(tier("24h"), spot, 100n);
assert.equal(b24.length, 8);
assert.deepEqual(b24.map((p) => p.series_id), [100n, 101n, 102n, 103n, 104n, 105n, 106n, 107n]);
assert.deepEqual(b24.slice(0, 2).map((p) => p.kind), ["Down", "Up"]);
assert.equal(b24[0].strike, strikeFor(spot, "Down", 300));
assert.equal(b24[7].strike, strikeFor(spot, "Up", 1_200));

// ---- needsRefresh (moved unchanged from keeper/crank.ts)
const t1 = tier("1h");
const grp = (created: bigint, expiry: bigint, centre: bigint): SeriesRow[] =>
  ladderBatch(t1, centre, 0n).map((p) => ({ key: k, market: k, series_id: p.series_id, kind: p.kind, strike: p.strike, created_ts: created, expiry_ts: expiry }));
assert.equal(needsRefresh(t1, undefined, spot, now), "missing");
assert.match(needsRefresh(t1, grp(now - 3_000n, now + 600n, spot), spot, now)!, /^expiring/);
assert.equal(needsRefresh(t1, grp(now - 600n, now + 3_000n, spot), spot, now), null, "fresh batch");
assert.equal(needsRefresh(t1, grp(now - 600n, now + 3_000n, spot).slice(0, 3), spot, now), null, "partial batch waits");
const old = now - MIN_TIER_REFRESH_SECS;
assert.match(needsRefresh(t1, grp(old, now + 1_800n, spot), 60_200_000n, now)!, /^spot drifted 33 bps/, "drift > half the first step");
assert.equal(needsRefresh(t1, grp(old, now + 1_800n, spot), 60_150_000n, now), null, "drift 25 bps < 30 bps");
assert.equal(needsRefresh(t1, grp(old + 1n, now + 1_800n, spot), 60_200_000n, now), null, "drift refresh at most hourly");

// ---- expireDue: expiry + grace + 5 s, Active only
const s = { key: new PublicKey(7), market: k, series_id: 1n, kind: "Down" as const, strike: 1n, created_ts: 0n, expiry_ts: now - 3_605n };
const pos = (status: "Active" | "Triggered"): PositionRow => ({ key: Keypair.generate().publicKey, owner: k, series: s.key, nonce: 0n, payout: 1n, premium_paid: 1n, fee_paid: 0n, purchase_ts: 0n, status, trigger_price: 0n, trigger_publish_ts: 0n });
const sm = new Map([[s.key.toBase58(), s]]);
assert.equal(expireDue([pos("Active"), pos("Triggered")], sm, 3_600, now).length, 1);
assert.equal(expireDue([pos("Active")], sm, 3_600, now - 1n).length, 0, "one second early");

// ---- secret check
assert.equal(secretMatches("a-long-secret-value-1234", "a-long-secret-value-1234"), true);
assert.equal(secretMatches("a-long-secret-value-1235", "a-long-secret-value-1234"), false);
assert.equal(secretMatches(null, "a-long-secret-value-1234"), false);
assert.equal(secretMatches("short", "short"), false, "secrets under 16 characters are refused");
assert.equal(secretMatches("x", undefined), false);

// ---- the biggest tier (24h, 8 create_series) fits in one legacy transaction (limit 1,232 bytes)
const keeper = Keypair.generate();
const market = c.marketPda("SOL/USD");
const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 160_000 }),
  ...b24.map((p) => c.ix("create_series", { authority: keeper.publicKey, vault_state: c.vaultPda(), market, series: c.seriesPda(market, p.series_id) },
    { series_id: p.series_id, kind: p.kind, strike: p.strike, expiry_ts: now + 86_400n })));
tx.recentBlockhash = PublicKey.default.toBase58();
tx.feePayer = keeper.publicKey;
tx.sign(keeper);
const size = tx.serialize().length;
assert.ok(size <= 1_232, `24h batch transaction is ${size} bytes`);

console.log(`keeper tick OK: ladder batch order and ids, refresh rule, expiry rule, secret check; 24h batch = one ${size}-byte transaction`);
