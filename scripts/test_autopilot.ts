// Unit test: the TS Autopilot decision logic (scripts/lib/autopilot.ts, used by the keeper agent and /guard)
// agrees with the program's auto_buy boundaries (same values as tests/autopilot.rs). No network.
import assert from "node:assert/strict";
import { AUTOPILOT_FIRES_PER_HOUR, autopilotFiresLastHour, dangerPrice, eligibleSeries, inDangerZone, ruleState } from "./lib/autopilot";

const U = 1_000_000n;
const long = { perp_is_long: true, liq_price: 96_000_000n, trigger_distance_bps: 600 };
const short = { perp_is_long: false, liq_price: 104_000_000n, trigger_distance_bps: 600 };

// danger zone: long spot <= liq*(1+d) ($101.76); short spot >= liq*(1-d) ($97.76)
assert.equal(inDangerZone(long, 101_760_000n), true);
assert.equal(inDangerZone(long, 101_760_001n), false);
assert.equal(inDangerZone(short, 97_760_000n), true);
assert.equal(inDangerZone(short, 97_759_999n), false);
assert.equal(dangerPrice(long), 101_760_000n);
assert.equal(dangerPrice(short), 97_760_000n);

// rule state order: revoked, fired, expired
assert.equal(ruleState({ revoked: true, fired: true, expiry_ts: 0n }, 1n), "Revoked");
assert.equal(ruleState({ revoked: false, fired: true, expiry_ts: 10n }, 1n), "Fired");
assert.equal(ruleState({ revoked: false, fired: false, expiry_ts: 10n }, 10n), "Expired");
assert.equal(ruleState({ revoked: false, fired: false, expiry_ts: 10n }, 9n), "Armed");

// eligibility: kind, strike bound, buy buffer, horizon; cheapest first; cost cap
const now = 1_796_400_000n, DAY = 86_400n;
const mk = { sigmaBps: 8_000n, locked: 0n, vaultBalance: 10_000n * U, maxUtilBps: 8_000n, feeBps: 30n };
const series = [
  { key: "far", kind: "Down" as const, strike: 96_500_000n, expiry_ts: now + DAY },  // eligible, cheaper (further)
  { key: "near", kind: "Down" as const, strike: 97_000_000n, expiry_ts: now + DAY }, // eligible
  { key: "below-liq", kind: "Down" as const, strike: 95_000_000n, expiry_ts: now + DAY },
  { key: "buffer", kind: "Down" as const, strike: 99_600_000n, expiry_ts: now + DAY }, // spot $100 within 0.5%
  { key: "up", kind: "Up" as const, strike: 103_000_000n, expiry_ts: now + DAY },
  { key: "short-horizon", kind: "Down" as const, strike: 97_000_000n, expiry_ts: now + 7n * 3_600n },
];
const rule = { ...long, min_horizon_secs: 28_800, payout: 100n * U, max_total_cost: 100n * U };
const got = eligibleSeries(rule, series, 100n * U, now, mk);
assert.deepEqual(got.map((c) => c.series.key), ["far", "near"]);
assert.ok(got[0].quote.total < got[1].quote.total);
const capped = eligibleSeries({ ...rule, max_total_cost: got[0].quote.total }, series, 100n * U, now, mk);
assert.deepEqual(capped.map((c) => c.series.key), ["far"]);
const shortGot = eligibleSeries({ ...short, min_horizon_secs: 28_800, payout: 100n * U, max_total_cost: 100n * U }, series, 100n * U, now, mk);
assert.deepEqual(shortGot.map((c) => c.series.key), ["up"]);
// keeper fire cap: only fired rules' owners, only the last hour
const pk = (n: string) => ({ toBase58: () => n });
const fr = [{ owner: pk("A"), fired: true }, { owner: pk("B"), fired: false }];
assert.equal(autopilotFiresLastHour(fr, [{ owner: pk("A"), purchase_ts: now - 10n }, { owner: pk("A"), purchase_ts: now - 3_600n },
  { owner: pk("B"), purchase_ts: now - 10n }, { owner: pk("C"), purchase_ts: now - 10n }], now), 1);
assert.ok(AUTOPILOT_FIRES_PER_HOUR >= 1);
console.log("autopilot logic OK: danger-zone and strike-bound boundaries match the program; eligibility and cheapest-first hold");
