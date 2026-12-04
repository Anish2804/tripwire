// GET /api/quote?series=<series address>&payout=<TEST USDC base units, 1e6 = 1 TEST USDC>
import { getInputs } from "@server/cache";
import { DISCLAIMER, LABELS, breakerOf, nowFor, quoteFor } from "@server/markets";
import { json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const series = u.searchParams.get("series") ?? "";
  const payoutStr = u.searchParams.get("payout") ?? "";
  if (!/^[1-9][0-9]{0,15}$/.test(payoutStr))
    return json({ error: "BadRequest", message: "payout must be a whole number of TEST USDC base units (1000000 = 1 TEST USDC)." }, 400);
  const { inputs, live_error } = await getInputs();
  const s = inputs.series.find((x) => x.key === series);
  if (!s) return json({ error: "SeriesNotFound", message: "No Tripwire series has that address." }, 404);
  const now = nowFor(inputs);
  const q = quoteFor(inputs, s, BigInt(payoutStr), now);
  return json({
    mode: inputs.mode, as_of: inputs.as_of, ...LABELS, disclaimer: DISCLAIMER,
    breaker: breakerOf(inputs, now),
    series: { address: s.key, kind: s.kind, strike_1e6: s.strike.toString(), expiry_ts: s.expiry_ts.toString() },
    oracle: { publish_time: inputs.oracle.publish_time.toString(), price: inputs.oracle.price.toString(), expo: inputs.oracle.expo },
    ...q,
    note: "Indicative: the program recomputes the price at purchase from the live oracle. Set max_cost to cap what you pay.",
    ...(live_error ? { live_error } : {}),
  });
}
