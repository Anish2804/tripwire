// GET /api/quote?series=<series address>&payout=<TEST USDC base units, 1e6 = 1 TEST USDC>
//  or (SPEC form) GET /api/quote?kind=Down|Up&strike=<1e6 USD>&expiry=<unix ts | 1h | 8h | 24h | 7d>&payout=<base units>
//  (a tier label picks that tier's newest live batch)
import { getInputs } from "@server/cache";
import { DISCLAIMER, LABELS, breakerOf, nowFor, quoteFor } from "@server/markets";
import { tierOf } from "@lib/ladder";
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
  const now = nowFor(inputs);
  let s = inputs.series.find((x) => x.key === series);
  if (!series) {
    const kind = u.searchParams.get("kind"), strike = u.searchParams.get("strike") ?? "", expiry = u.searchParams.get("expiry") ?? "";
    if ((kind !== "Down" && kind !== "Up") || !/^[1-9][0-9]{0,15}$/.test(strike) || !expiry)
      return json({ error: "BadRequest", message: "Give series=<address>, or kind=Down|Up, strike=<1e6 USD> and expiry=<unix ts or 1h|8h|24h|7d>." }, 400);
    const live = inputs.series.filter((x) => x.kind === kind && x.strike === BigInt(strike) && x.expiry_ts > now);
    s = /^[0-9]+$/.test(expiry)
      ? live.find((x) => x.expiry_ts === BigInt(expiry))
      : live.filter((x) => tierOf(x.created_ts, x.expiry_ts)?.label === expiry).sort((a, b) => Number(b.expiry_ts - a.expiry_ts))[0];
  }
  if (!s) return json({ error: "SeriesNotFound", message: "No live Tripwire series matches that request." }, 404);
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
