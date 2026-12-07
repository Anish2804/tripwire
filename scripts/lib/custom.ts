// Custom strikes (D102): a trader types a strike; the server creates that series on demand with the keeper key
// (create_series allows admin or keeper). No program change. Convention: a custom series expires exactly 1 s
// before its tier's live ladder batch, so it is never "the newest batch" (keeper ladder, farm, health and the
// ladder centre ignore it) and the app can list it next to that batch. Pure checks here; the route sends the tx.
import { buyableSide } from "./math";

export const CENT_1E6 = 10_000n;
export const MAX_DISTANCE_BPS = 1_500n; // 15% from spot
/** Global cap read from chain: custom series created in the last hour, across everyone (keeper pays ~0.00052 SOL rent each). */
export const GLOBAL_PER_HOUR = 20;
/** Soft extra limit per IP and server instance. */
export const PER_IP_PER_HOUR = 5;
/** The series must stay buyable for a while after creation (the program refuses buys under 10 minutes to expiry). */
export const MIN_SECS_LEFT = 15n * 60n;

export const customExpiry = (batchExpiry: bigint) => batchExpiry - 1n;
export const isCustomOf = (seriesExpiry: bigint, batchExpiry: bigint) => seriesExpiry === batchExpiry - 1n;
/** A series 1 s before the batch with the same side and strike as a ladder series is not a custom strike: it is a
 *  duplicate ladder batch (two keeper passes in the same second, seen once on 2026-12-07 05:01 UTC). It is a real,
 *  fully collateralised series, but listing it would show the same strike twice, labelled "custom". */
export const duplicatesLadder = (s: { kind: string; strike: bigint }, ladder: { kind: string; strike: bigint }[]) =>
  ladder.some((l) => l.kind === s.kind && l.strike === s.strike);

export type CustomCheck = { ok: true } | { ok: false; error: string; message: string };

/** Validate a requested strike (1e6 USD units) against spot and the tier's live batch. */
export function checkCustom(kind: "Down" | "Up", strike: bigint, spot: bigint, batchExpiry: bigint, now: bigint): CustomCheck {
  if (strike <= 0n || strike % CENT_1E6 !== 0n) return { ok: false, error: "BadStrike", message: "Enter a strike in whole cents, for example 57.25." };
  if (customExpiry(batchExpiry) - now < MIN_SECS_LEFT)
    return { ok: false, error: "TooLateToBuy", message: "This expiry ends in under 15 minutes. Pick a later expiry, or wait for the next ladder." };
  const side = buyableSide(kind, spot, strike);
  if (side === "WrongSideOfStrike")
    return { ok: false, error: side, message: kind === "Down" ? "A Drop strike must be below the current SOL price." : "A Rise strike must be above the current SOL price." };
  if (side === "TooCloseToStrike") return { ok: false, error: side, message: "Pick a strike at least 0.5% away from the current SOL price." };
  const dist = kind === "Down" ? spot - strike : strike - spot;
  if (dist * 10_000n > spot * MAX_DISTANCE_BPS) return { ok: false, error: "TooFar", message: "Pick a strike within 15% of the current SOL price." };
  return { ok: true };
}

/** "57.25" / "57" -> 57_250_000n (1e6 units); null if not a plain decimal with at most 2 decimals. */
export function parseStrikeUsd(s: string): bigint | null {
  const m = /^\s*\$?\s*([0-9]{1,7})(?:\.([0-9]{1,2}))?\s*$/.exec(s);
  if (!m) return null;
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(2, "0")) * CENT_1E6;
}

/** The allowed range in whole cents for the input hint: exactly the strikes checkCustom accepts for this spot
 *  (program buffer: Down strike*10050 <= spot*10000, Up strike*9950 >= spot*10000; 15% cap), bounds inclusive. */
export function customRange(kind: "Down" | "Up", spot: bigint): { lo: bigint; hi: bigint } {
  const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
  if (kind === "Down") {
    const lo = ceilDiv(ceilDiv(spot * (10_000n - MAX_DISTANCE_BPS), 10_000n), CENT_1E6) * CENT_1E6;
    const hi = ((spot * 10_000n) / 10_050n / CENT_1E6) * CENT_1E6;
    return { lo, hi };
  }
  const lo = ceilDiv(ceilDiv(spot * 10_000n, 9_950n), CENT_1E6) * CENT_1E6;
  const hi = ((spot * (10_000n + MAX_DISTANCE_BPS)) / 10_000n / CENT_1E6) * CENT_1E6;
  return { lo, hi };
}
