// POST /api/feed/refresh -> if the devnet SOL/USD push feed is older than 30 s, post the latest Full-verified
// Hermes update into it (keeper wallet pays; rate-limited in src/server/feedRefresh.ts). Lets buys work when
// Pyth's devnet pusher stalls and the keeper process is off.
import { refreshFeedIfStale } from "@server/feedRefresh";
import { json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST() {
  try {
    const r = await refreshFeedIfStale();
    return json({ network: "DEVNET", posted_by_label: "keeper wallet (relayer)", result: r }, r.status === "unavailable" ? 502 : 200);
  } catch (e) {
    return json({ error: "FeedRefreshFailed", message: "Could not refresh the SOL price feed: " + (e as Error).message.slice(0, 160) }, 502);
  }
}
