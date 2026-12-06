// GET /api/phoenix -> Phoenix SOL perp mark price (mainnet, read-only) and its basis against the Pyth SOL/USD price
// Tripwire pays on. DISPLAY ONLY (SPEC ADDENDUM A8 S1). See src/server/phoenix.ts for the source and limits.
import { fmtUsd, pythTo1e6 } from "@lib/client";
import { getInputs } from "@server/cache";
import { json } from "@server/http";
import { phoenixSolMark } from "@server/phoenix";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Signed basis in bps, rounded toward zero, shown as e.g. "+0.20%" / "-0.05%". */
function signedPct(bps: bigint): string {
  const sign = bps < 0n ? "-" : "+";
  const a = bps < 0n ? -bps : bps;
  return `${sign}${a / 100n}.${(a % 100n).toString().padStart(2, "0")}%`;
}

export async function GET() {
  const [mark, { inputs }] = await Promise.all([phoenixSolMark(), getInputs()]);
  const note = "Tripwire pays on the Pyth SOL/USD price, not on Phoenix. Read your own Phoenix SOL position with /api/phoenix/position?owner=<wallet>.";
  if (!mark.available) return json({ ...mark, network: "MAINNET (Phoenix, read-only)", note });
  const pyth = pythTo1e6(inputs.oracle.price, inputs.oracle.expo);
  const basisBps = ((mark.mark_1e6 - pyth) * 10_000n) / pyth;
  return json({
    available: true, network: "MAINNET (Phoenix, read-only)", symbol: mark.symbol, slot: mark.slot, fetched_at: mark.fetched_at, source: mark.source,
    mark: { value_1e6: mark.mark_1e6.toString(), display: fmtUsd(mark.mark_1e6) },
    pyth: { value_1e6: pyth.toString(), display: fmtUsd(pyth), mode: inputs.mode },
    basis_bps: basisBps.toString(), basis: signedPct(basisBps), note,
  });
}
