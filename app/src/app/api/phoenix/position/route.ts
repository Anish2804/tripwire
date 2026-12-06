// GET /api/phoenix/position?owner=<wallet> -> the wallet's Phoenix SOL perp positions (mainnet, read-only) and, for
// each, the Tripwire terms that match it on Pyth (D117): Phoenix's own liquidation price, the same level in Pyth terms
// at today's basis, and a basis-adjusted strike (buffer toward the price). Nothing is signed; no key is involved.
import { PublicKey } from "@solana/web3.js";
import { pythTo1e6 } from "@lib/client";
import { basisAdjustedStrike, DEFAULT_BASIS_BUFFER_BPS, MAX_BASIS_BUFFER_BPS, pythEquivalent } from "@lib/basis";
import { customRange } from "@lib/custom";
import { getInputs } from "@server/cache";
import { json } from "@server/http";
import { phoenixSolMark, phoenixSolPositions } from "@server/phoenix";

/** 1e6 USD -> "$1,640.21" (whole cents, truncated toward zero; display only). */
function fmtUsd(v: bigint): string {
  const neg = v < 0n;
  const c = (neg ? -v : v) / 10_000n;
  return (neg ? "-" : "") + "$" + (c / 100n).toLocaleString("en-US") + "." + (c % 100n).toString().padStart(2, "0");
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const owner = (u.searchParams.get("owner") ?? "").trim();
  let key: string;
  try { key = new PublicKey(owner).toBase58(); } catch { return json({ error: "BadOwner", message: "That is not a valid Solana wallet address." }, 400); }
  const bufRaw = u.searchParams.get("buffer_bps");
  const buffer = bufRaw && /^[0-9]{1,3}$/.test(bufRaw) && BigInt(bufRaw) <= MAX_BASIS_BUFFER_BPS ? BigInt(bufRaw) : DEFAULT_BASIS_BUFFER_BPS;

  const [pos, mark, { inputs }] = await Promise.all([phoenixSolPositions(key), phoenixSolMark(), getInputs()]);
  const base = { network: "MAINNET (Phoenix, read-only)", note: "Read from Phoenix's public API. Tripwire pays on the Pyth SOL/USD price; the suggested strike converts Phoenix's liquidation price at today's gap plus a buffer. A gap wider than the buffer at the moment of a wick can still leave a liquidation without a payout." };
  if (!pos.available) return json({ ...base, ...pos }, 502);
  const pyth = pythTo1e6(inputs.oracle.price, inputs.oracle.expo);
  const gap = mark.available ? mark.mark_1e6 - pyth : null;
  return json({
    ...base, available: true, owner: key, slot: pos.slot, fetched_at: pos.fetched_at, source: pos.source,
    phoenix_mark: mark.available ? { value_1e6: mark.mark_1e6.toString(), display: fmtUsd(mark.mark_1e6) } : null,
    pyth: { value_1e6: pyth.toString(), display: fmtUsd(pyth), mode: inputs.mode },
    gap: gap === null ? null : { value_1e6: gap.toString(), display: `${gap < 0n ? "-" : "+"}${fmtUsd(gap < 0n ? -gap : gap)}` },
    buffer_bps: buffer.toString(),
    positions: pos.positions.map((p) => {
      const liq = p.liquidation_1e6;
      const ok = liq !== null && mark.available;
      return {
        subaccount: p.subaccount, side: p.side, risk_tier: p.risk_tier,
        size: { value_1e6: p.size_1e6.toString() }, entry: { value_1e6: p.entry_1e6.toString(), display: fmtUsd(p.entry_1e6) },
        liquidation: liq === null ? null : { value_1e6: liq.toString(), display: fmtUsd(liq) },
        pyth_equivalent: ok ? { value_1e6: pythEquivalent(liq!, mark.mark_1e6, pyth).toString() } : null,
        suggested_strike: ok ? (() => {
          try {
            const s = basisAdjustedStrike(p.side, liq!, mark.mark_1e6, pyth, buffer);
            const kind = p.side === "long" ? "Down" as const : "Up" as const;
            const { lo, hi } = customRange(kind, pyth); // the same check the custom-strike route applies
            return { value_1e6: s.toString(), display: fmtUsd(s), kind, listable: s >= lo && s <= hi, range: { lo: fmtUsd(lo), hi: fmtUsd(hi) } };
          } catch { return null; }
        })() : null,
      };
    }),
  });
}
