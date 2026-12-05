// Unit tests for the Phoenix mark-price parser (app/src/server/phoenix.ts). No network, no keys.
import assert from "node:assert/strict";
import { decimalTo1e6, parseMarkPrice } from "../app/src/server/phoenix";

// decimal -> 1e6 fixed point, no floats
assert.equal(decimalTo1e6("56.86"), 56_860_000n);
assert.equal(decimalTo1e6("150"), 150_000_000n);
assert.equal(decimalTo1e6("0.000001"), 1n);
assert.equal(decimalTo1e6("1.23456789"), 1_234_567n); // truncated past 6 decimals
assert.equal(decimalTo1e6("0"), null);
assert.equal(decimalTo1e6("-5"), null);
assert.equal(decimalTo1e6("1e3"), null);

// the real response shape seen on 2026-12-05
const real = '{"slot":477723839,"slotIndex":225,"symbol":"SOL","markPrice":{"price":56.86,"slot":477723836}}';
assert.deepEqual(parseMarkPrice(real), { mark_1e6: 56_860_000n, slot: "477723836" });
// field order inside markPrice does not matter; the outer slot is not used
assert.deepEqual(parseMarkPrice('{"slot":9,"markPrice":{"slot":7,"price":150.1},"symbol":"SOL"}'), { mark_1e6: 150_100_000n, slot: "7" });
// markPrice null (the spec allows it), missing, or not a plain number -> unavailable
assert.equal(parseMarkPrice('{"slot":1,"slotIndex":0,"symbol":"SOL","markPrice":null}'), null);
assert.equal(parseMarkPrice('{"slot":1,"symbol":"SOL"}'), null);
assert.equal(parseMarkPrice('{"markPrice":{"price":"56.86","slot":1}}'), null);
assert.equal(parseMarkPrice('{"markPrice":{"price":-3,"slot":1}}'), null);
assert.equal(parseMarkPrice("not json"), null);

console.log("phoenix mark parsing OK: decimal to 1e6 without floats, null/missing/odd markPrice rejected");
