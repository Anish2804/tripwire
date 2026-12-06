// Venue position -> Tripwire terms (D117). Pure and bigint-only (CLAUDE.md rule 2); shared by the app and the tests.
//
// Basis: Tripwire pays on the Pyth SOL/USD price; a perp venue liquidates on its own mark. When the venue's mark is
// at your liquidation price, Pyth is (approximately) that price minus the current gap (venue mark - Pyth). We shift
// the venue liquidation price by today's gap, then move it a buffer TOWARD the current price, so the shield is
// touched a little before the venue's liquidation level even if the gap widens. The buffer is not a guarantee: a
// gap larger than the buffer at the moment of the wick can still leave a liquidation without a payout.
//
// Phoenix trader state: GET https://perp-api.phoenix.trade/v1/trader/state/{authority} (docs: docs.phoenix.trade/api/
// trader/get-trader-state, no auth). Shape checked on live mainnet responses 2026-12-06: snapshot.subaccounts[] with
// positions[] { symbol, basePositionLots (signed decimal string), entryPriceUsd (decimal string) } and
// margin.positions[symbol].liquidationPrice { value (integer), decimals } where value -1 = no boundary computed.

export const E6 = 1_000_000n;
export const DEFAULT_BASIS_BUFFER_BPS = 30n; // 0.30%
export const MAX_BASIS_BUFFER_BPS = 300n; // 3%

/** Pyth level matching a venue price, using the gap right now. */
export function pythEquivalent(venuePrice: bigint, venueMark: bigint, pyth: bigint): bigint {
  return venuePrice - (venueMark - pyth);
}

/**
 * Strike (1e6 USD, whole cents) that pays a little before the venue liquidation price.
 * long  -> Drop shield, strike = equivalent + buffer, rounded UP to the cent (touched earlier);
 * short -> Rise shield, strike = equivalent - buffer, rounded DOWN to the cent.
 */
export function basisAdjustedStrike(side: "long" | "short", venueLiq: bigint, venueMark: bigint, pyth: bigint, bufferBps = DEFAULT_BASIS_BUFFER_BPS): bigint {
  if (venueLiq <= 0n || venueMark <= 0n || pyth <= 0n) throw new Error("prices must be positive");
  if (bufferBps < 0n || bufferBps > MAX_BASIS_BUFFER_BPS) throw new Error("buffer out of range");
  const eq = pythEquivalent(venueLiq, venueMark, pyth);
  if (eq <= 0n) throw new Error("equivalent price is not positive");
  const adj = (eq * bufferBps) / 10_000n;
  const cent = 10_000n;
  if (side === "long") { const v = eq + adj; return ((v + cent - 1n) / cent) * cent; }
  const v = eq - adj; return (v / cent) * cent;
}

/** Plain decimal string ("61.56", "-4579", "0.000001") -> integer scaled by 10^scale, truncated. Null if malformed. */
export function decimalScaled(s: string, scale: number): bigint | null {
  const m = /^(-?)([0-9]+)(?:\.([0-9]+))?$/.exec(s.trim());
  if (!m) return null;
  const v = BigInt(m[2]) * 10n ** BigInt(scale) + BigInt(((m[3] ?? "") + "0".repeat(scale)).slice(0, scale) || "0");
  return m[1] ? -v : v;
}

/** { value, decimals } integer pair -> 1e6. Null when not an exact integer pair or value < 0 (-1 = no boundary). */
export function fixedTo1e6(x: unknown): bigint | null {
  if (!x || typeof x !== "object") return null;
  const { value, decimals } = x as { value?: unknown; decimals?: unknown };
  if (typeof value !== "number" || !Number.isSafeInteger(value) || typeof decimals !== "number" || !Number.isInteger(decimals) || decimals < 0 || decimals > 12) return null;
  if (value < 0) return null;
  const v = BigInt(value);
  return decimals <= 6 ? v * 10n ** BigInt(6 - decimals) : v / 10n ** BigInt(decimals - 6);
}

export type VenuePosition = {
  subaccount: number; side: "long" | "short"; size_1e6: bigint; entry_1e6: bigint;
  liquidation_1e6: bigint | null; risk_tier: string | null;
};

/** SOL positions (non-zero) from a Phoenix trader-state response. Throws on a shape it does not recognise. */
export function parsePhoenixSolPositions(body: unknown, baseLotsDecimals: number, symbol = "SOL"): VenuePosition[] {
  const subs = (body as { snapshot?: { subaccounts?: unknown } })?.snapshot?.subaccounts;
  if (!Array.isArray(subs)) throw new Error("unexpected Phoenix response: no snapshot.subaccounts");
  const out: VenuePosition[] = [];
  for (const s of subs as Array<Record<string, unknown>>) {
    const positions = Array.isArray(s.positions) ? (s.positions as Array<Record<string, unknown>>) : [];
    for (const p of positions) {
      if (p.symbol !== symbol || typeof p.basePositionLots !== "string" || typeof p.entryPriceUsd !== "string") continue;
      const lots = decimalScaled(p.basePositionLots, 0);
      const entry = decimalScaled(p.entryPriceUsd, 6);
      if (lots === null || entry === null || lots === 0n || entry <= 0n) continue;
      const abs = lots < 0n ? -lots : lots;
      const margin = (s.margin as { positions?: Record<string, { liquidationPrice?: unknown }>; riskTier?: unknown } | undefined);
      out.push({
        subaccount: Number(s.subaccountIndex ?? 0), side: lots > 0n ? "long" : "short",
        size_1e6: baseLotsDecimals <= 6 ? abs * 10n ** BigInt(6 - baseLotsDecimals) : abs / 10n ** BigInt(baseLotsDecimals - 6),
        entry_1e6: entry, liquidation_1e6: fixedTo1e6(margin?.positions?.[symbol]?.liquidationPrice),
        risk_tier: typeof margin?.riskTier === "string" ? margin.riskTier : null,
      });
    }
  }
  return out;
}
