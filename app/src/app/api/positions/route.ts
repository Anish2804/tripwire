// GET /api/positions?owner=<wallet> -> that wallet's Position PDAs, read from chain
import { positionsFor } from "@server/positions";
import { json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const owner = new URL(req.url).searchParams.get("owner") ?? "";
  try { const r = await positionsFor(owner); return json(r.body, r.status); }
  catch (e) { return json({ error: "ChainUnavailable", message: "Could not read devnet right now: " + (e as Error).message.slice(0, 120) }, 503); }
}
