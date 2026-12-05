// Unit tests for the hosted health check's keeper-duty signals (app/src/server/health.ts). No network, no keys.
import assert from "node:assert/strict";
import { keeperDutyProblems } from "../app/src/server/health";
import type { Inputs } from "../app/src/server/inputs";

const NOW = 1_800_000_000n;
const s1h = (expiry: bigint) => ({ key: "x", series_id: 0n, kind: "Down" as const, strike: 1n, created_ts: expiry - 3_600n, expiry_ts: expiry });
const s24h = (expiry: bigint) => ({ ...s1h(expiry), created_ts: expiry - 86_400n });
const inputs = (series: ReturnType<typeof s1h>[], feedAge: bigint, mode: "LIVE" | "SNAPSHOT" = "LIVE") =>
  ({ mode, series, oracle: { publish_time: NOW - feedAge } }) as unknown as Inputs;

// healthy keeper: live 1h batch, feed within the keeper's 55 s worst case
assert.deepEqual(keeperDutyProblems(inputs([s1h(NOW + 1_000n)], 55n), NOW), []);

// 1h ladder: expired within the 300 s tolerance is still fine; one second past it is a lapse
assert.deepEqual(keeperDutyProblems(inputs([s1h(NOW - 300n)], 10n), NOW), []);
assert.match(keeperDutyProblems(inputs([s1h(NOW - 301n)], 10n), NOW)[0], /1h ladder lapsed 301 s ago/);
// the NEWEST 1h batch counts (an old expired one beside a live one is fine); other tiers do not count
assert.deepEqual(keeperDutyProblems(inputs([s1h(NOW - 9_000n), s1h(NOW + 60n)], 10n), NOW), []);
assert.match(keeperDutyProblems(inputs([s24h(NOW + 50_000n)], 10n), NOW)[0], /no 1h ladder series/);

// feed: 90 s is the limit, 91 s means nobody refreshed it
assert.deepEqual(keeperDutyProblems(inputs([s1h(NOW + 1_000n)], 90n), NOW), []);
assert.match(keeperDutyProblems(inputs([s1h(NOW + 1_000n)], 91n), NOW)[0], /feed is 91 s old/);

// both problems reported together; SNAPSHOT mode makes no claims
assert.equal(keeperDutyProblems(inputs([s1h(NOW - 1_000n)], 500n), NOW).length, 2);
assert.deepEqual(keeperDutyProblems(inputs([], 999n, "SNAPSHOT"), NOW), []);

console.log("health keeper-duty logic OK: 1h-ladder lapse (300 s tolerance) and feed > 90 s boundaries hold");
