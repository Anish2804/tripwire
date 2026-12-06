// D117: venue position -> Tripwire terms. Pure rules; the fixture mirrors the shape of a live Phoenix trader-state
// response read 2026-12-06 (real field names and value encodings; the wallet address is replaced by a placeholder).
import assert from "assert";
import { basisAdjustedStrike, decimalScaled, fixedTo1e6, parsePhoenixSolPositions, pythEquivalent } from "./lib/basis";

const P = (d: string) => decimalScaled(d, 6)!;

// ---- decimal and fixed-point parsing
assert.equal(decimalScaled("61.56", 6), 61_560_000n);
assert.equal(decimalScaled("-4579", 0), -4579n);
assert.equal(decimalScaled("0.1234567", 6), 123_456n, "truncates past 6 decimals");
assert.equal(decimalScaled("1e5", 6), null); assert.equal(decimalScaled("", 6), null);
assert.equal(fixedTo1e6({ value: 1_885_500, decimals: 4 }), 188_550_000n);
assert.equal(fixedTo1e6({ value: -1, decimals: 4 }), null, "-1 means no boundary");
assert.equal(fixedTo1e6({ value: 1.5, decimals: 4 }), null, "non-integer value refused");
assert.equal(fixedTo1e6({ value: 12_345_678_901, decimals: 8 }), 123_456_789n);

// ---- basis shift: venue 0.20 above Pyth -> Pyth is 0.20 lower at the venue's liquidation price
assert.equal(pythEquivalent(P("55.00"), P("62.20"), P("62.00")), P("54.80"));
// long: equivalent 54.80, +0.30% = 54.9644 -> rounded UP to 54.97 (touched a little earlier)
assert.equal(basisAdjustedStrike("long", P("55.00"), P("62.20"), P("62.00")), P("54.97"));
// short: venue liq 70.00, venue 0.10 below Pyth -> equivalent 70.10, -0.30% = 69.8897 -> DOWN to 69.88
assert.equal(basisAdjustedStrike("short", P("70.00"), P("61.90"), P("62.00")), P("69.88"));
// zero buffer, no gap: the strike is the liquidation price itself
assert.equal(basisAdjustedStrike("long", P("55.00"), P("62.00"), P("62.00"), 0n), P("55.00"));
assert.throws(() => basisAdjustedStrike("long", P("55"), P("62"), P("62"), 301n), /buffer/);
assert.throws(() => basisAdjustedStrike("long", 0n, P("62"), P("62")), /positive/);

// ---- Phoenix trader state
const state = {
  authority: "PLACEHOLDER", traderPdaIndex: 0,
  snapshot: { subaccounts: [
    { subaccountIndex: 0, collateral: "5974.138029",
      positions: [
        { symbol: "ETH", basePositionLots: "-2", entryPriceUsd: "1440.6" },
        { symbol: "SOL", basePositionLots: "-4579", entryPriceUsd: "61.85" },
      ],
      margin: { riskTier: "safe", positions: { SOL: { liquidationPrice: { value: 1_885_500, decimals: 4, ui: "188.5500" } } } } },
    { subaccountIndex: 1, positions: [{ symbol: "SOL", basePositionLots: "7", entryPriceUsd: "61.56" }],
      margin: { riskTier: "atRisk", positions: { SOL: { liquidationPrice: { value: -1, decimals: 4, ui: "-1" } } } } },
    { subaccountIndex: 2, positions: [{ symbol: "SOL", basePositionLots: "0", entryPriceUsd: "60" }] },
  ] },
};
const got = parsePhoenixSolPositions(state, 2);
assert.equal(got.length, 2, "zero positions and other symbols are skipped");
assert.deepEqual(got[0], { subaccount: 0, side: "short", size_1e6: 45_790_000n, entry_1e6: P("61.85"), liquidation_1e6: P("188.55"), risk_tier: "safe" });
assert.deepEqual(got[1], { subaccount: 1, side: "long", size_1e6: 70_000n, entry_1e6: P("61.56"), liquidation_1e6: null, risk_tier: "atRisk" });
assert.deepEqual(parsePhoenixSolPositions({ snapshot: { subaccounts: [] } }, 2), [], "no trader account -> empty");
assert.throws(() => parsePhoenixSolPositions({ error: "x" }, 2), /snapshot/);

console.log("basis OK: decimal/fixed parsing, basis shift and buffer rounding, Phoenix trader-state parsing");
