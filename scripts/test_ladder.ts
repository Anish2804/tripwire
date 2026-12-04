// Regression test: ladder grouping must recognise batches whose per-series duration drifts from the tier length
// (created_ts is the chain clock at landing; expiry is fixed per batch). Values below are the real devnet
// series 0-3 (seed, durations 3592-3599 s) and 24-27 (keeper batch), copied from chain on 2026-12-04.
import assert from "assert";
import { PublicKey } from "@solana/web3.js";
import { latestGroups, strikeFor, tierOf } from "./lib/ladder";
import type { SeriesRow } from "./lib/chain";

const k = PublicKey.default;
const row = (id: number, kind: "Down" | "Up", strike: number, created: number, expiry: number): SeriesRow =>
  ({ key: new PublicKey(id + 1), market: k, series_id: BigInt(id), kind, strike: BigInt(strike), created_ts: BigInt(created), expiry_ts: BigInt(expiry) });
const seed = [row(0, "Down", 63_970_000, 1796405761, 1796409360), row(1, "Up", 64_740_000, 1796405762, 1796409360), row(2, "Down", 63_710_000, 1796405763, 1796409360), row(3, "Up", 65_000_000, 1796405768, 1796409360)];
const keeper = [row(24, "Down", 63_520_000, 1796406754, 1796410354), row(25, "Up", 64_290_000, 1796406756, 1796410354), row(26, "Down", 63_270_000, 1796406758, 1796410354), row(27, "Up", 64_550_000, 1796406759, 1796410354)];

for (const s of [...seed, ...keeper]) assert.equal(tierOf(s.created_ts, s.expiry_ts)?.label, "1h", `series ${s.series_id}`);
assert.equal(tierOf(0n, 2n * 3600n), undefined, "2h is no tier");
const g = latestGroups([...seed, ...keeper]).get("1h")!;
assert.deepEqual(g.map((s) => Number(s.series_id)).sort(), [24, 25, 26, 27], "newest batch wins");
assert.equal(g.length, 4, "whole batch grouped");
assert.equal(strikeFor(63_815_000n, "Down", 60), 63_430_000n); // 63.815 * 0.994 = 63.43011 -> 63.43
assert.equal(strikeFor(63_815_000n, "Up", 60), 64_200_000n);   // 63.815 * 1.006 = 64.19789 -> 64.20
console.log("ladder grouping OK: seed and keeper batches recognised, newest 1h batch = series 24-27");
