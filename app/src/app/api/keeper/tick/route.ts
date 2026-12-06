// POST /api/keeper/tick  (header x-keeper-secret: $KEEPER_TICK_SECRET)
// Hosted keeper (D109): one pass of every keeper duty, called about once a minute by a free external scheduler
// (cron-job.org) with a GitHub Actions schedule as backup, so no always-on machine is needed. Order: refresh the
// push feed if stale, then ladder, triggers, expiries, Autopilot, touch farm (scripts/lib/tick.ts).
// Disabled (503) unless KEEPER_TICK_SECRET is set. Every pass is logged as one JSON line in the Vercel logs.
import * as c from "@lib/client";
import { runTick, secretMatches } from "@lib/tick";
import { devnet, invalidate } from "@server/cache";
import { refreshFeedIfStale } from "@server/feedRefresh";
import { devnetTrouble, json } from "@server/http";
import { toJson } from "@server/inputs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const BUDGET_MS = 40_000; // stop starting new work after this; the next tick continues
let running = false; // one pass at a time per server instance

export async function POST(req: Request) {
  c.loadEnv();
  const expected = process.env.KEEPER_TICK_SECRET;
  if (!expected) return json({ error: "Disabled", message: "KEEPER_TICK_SECRET is not set on this server, so the hosted keeper is off." }, 503);
  if (!secretMatches(req.headers.get("x-keeper-secret"), expected)) return json({ error: "Unauthorized", message: "Wrong or missing x-keeper-secret header." }, 401);
  if (running) return json({ error: "Busy", message: "A keeper pass is already running on this instance." }, 409);
  running = true;
  try {
    const feed = await refreshFeedIfStale().catch((e: Error) => ({ status: "error", reason: e.message.slice(0, 160) }));
    const conn = await devnet();
    const keeper = c.keypairFromEnv("KEEPER_KEYPAIR");
    const farm = process.env.FARM_KEYPAIR_JSON ? c.keypairFromEnv("FARM_KEYPAIR") : null;
    const report = await runTick(conn, keeper, farm, BUDGET_MS);
    invalidate();
    const body = { network: "DEVNET", feed_refresh: feed, ...report };
    console.log(toJson({ mod: "keeper_tick", ...body }));
    return json(body);
  } catch (e) {
    const t = devnetTrouble(e, "run the keeper pass");
    console.log(toJson({ mod: "keeper_tick", error: t.error, message: t.message }));
    return json(t, 502);
  } finally {
    running = false;
  }
}
