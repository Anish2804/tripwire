// GET /api/activity[?part=ledger|rows] -> live invariant checks and position counts (ledger, fast), the latest
// Tripwire transactions with labelled signers (rows, slow when cold), or both (no part).
import { activity, ledger, recentRows } from "@server/activity";
import { json, devnetTrouble } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const part = new URL(req.url).searchParams.get("part");
  try {
    if (part === "rows") {
      // Vercel CDN cache (D107): rows are past transactions, so serving the last complete list while one instance
      // rebuilds it in the background keeps cold servers from showing a 75 s spinner. An incomplete list (public RPC
      // rate limits) is cached for 5 s only, so the complete one replaces it quickly.
      const r = await recentRows();
      return json(r, 200, { "cache-control": r.missing ? "public, s-maxage=5" : "public, s-maxage=30, stale-while-revalidate=86400" });
    }
    return json(part === "ledger" ? await ledger() : await activity());
  }
  catch (e) { return json(devnetTrouble(e, "load this from devnet"), 503); }
}
