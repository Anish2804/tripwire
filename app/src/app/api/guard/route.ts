// GET /api/guard?owner=<wallet>                     -> the wallet's rule + delegation
// GET /api/guard?side=long&liq_price=..&payout=..&max_total_cost=..[&trigger_distance_bps&min_horizon_secs]
//                                                   -> "estimated cost if triggered now"
import { estimate, parseParams, ruleOf } from "@server/guard";
import { json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const q = Object.fromEntries(new URL(req.url).searchParams.entries());
  try {
    if (q.owner) { const r = await ruleOf(q.owner); return json(r.body, r.status); }
    const p = parseParams(q);
    if ("error" in p) return json(p, 400);
    return json(await estimate(p));
  } catch (e) {
    return json({ error: "NetworkError", message: "Could not read devnet: " + (e as Error).message.slice(0, 160) }, 502);
  }
}
