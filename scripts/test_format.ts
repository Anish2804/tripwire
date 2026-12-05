// Unit tests for the app's money formatting (app/src/shared/format.ts). No network, no keys.
// Rule: a cost, fee or maximum shown with fewer decimals is rounded UP, never down; parsing rejects non-decimals.
import assert from "node:assert/strict";
import { fmt6, fmt6Up, parseUnits6, tusdc, tusdcUp, usdOutcome } from "../app/src/shared/format";

// fmt6Up: never below the true value
assert.equal(fmt6Up(886_333n, 4), "0.8864");     // a real premium: 0.886333 -> 0.8864 (fmt6 gives 0.8863)
assert.equal(fmt6(886_333n, 4), "0.8863");
assert.equal(fmt6Up(886_300n, 4), "0.8863");     // exact at 4 dp: unchanged
assert.equal(fmt6Up(1n, 2), "0.01");             // the smallest cost is never shown as 0.00
assert.equal(fmt6Up(0n, 2), "0.00");
assert.equal(fmt6Up(2_659n, 4), "0.0027");       // a 0.30% fee
assert.equal(fmt6Up(1_234_567_890n, 2), "1,234.57");
assert.equal(fmt6Up(999_999n, 2), "1.00");
assert.equal(fmt6Up(5_000_000n, 6), "5.000000"); // full precision is exact
for (let v = 0n; v < 20_000n; v += 37n) {        // property: shown value >= true value, and < true value + 1 unit at dp
  for (const dp of [0, 2, 4]) {
    const shown = parseUnits6(fmt6Up(v, dp).replace(/,/g, ""))!;
    assert.ok(shown >= v && shown - v < 10n ** BigInt(6 - dp), `${v} dp ${dp} -> ${shown}`);
  }
}
assert.equal(tusdcUp(886_333n, 4), "0.8864 TEST USDC");
assert.equal(tusdc(886_333n, 6), "0.886333 TEST USDC");

// usdOutcome: losses rounded up, gains rounded down, sign always shown
assert.equal(usdOutcome(-884_000n), "−$0.89");    // a 0.884 cost is shown as 0.89, never 0.88
assert.equal(usdOutcome(4_113_667n), "+$4.11");   // payout 5 - cost 0.886333: gain rounded down
assert.equal(usdOutcome(4_119_999n), "+$4.11");
assert.equal(usdOutcome(0n), "+$0.00");
assert.equal(usdOutcome(-1n), "−$0.01");

// parseUnits6: decimals only, at most 6 places
assert.equal(parseUnits6("12.5"), 12_500_000n);
assert.equal(parseUnits6("0.000001"), 1n);
assert.equal(parseUnits6("1.0000001"), null);
assert.equal(parseUnits6("-1"), null);
assert.equal(parseUnits6("1e3"), null);

console.log("money formatting OK: costs and fees round up (never below the true value), parsing rejects non-decimals");
