// GET /api/positions?owner=<wallet> -> that wallet's Position PDAs, read from chain
import { positionsFor } from "@server/positions";
import { json, devnetTrouble } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const owner = new URL(req.url).searchParams.get("owner") ?? "";
  try { const r = await positionsFor(owner); return json(r.body, r.status); }
  catch (e) { return json(devnetTrouble(e, "load this from devnet"), 503); }
}
