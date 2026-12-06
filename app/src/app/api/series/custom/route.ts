// POST /api/series/custom {"kind": "Down"|"Up", "tier": "1h"|"8h"|"24h"|"7d", "strike": "57.25"}
// Creates a custom strike for the tier's live expiry (signed by the keeper wallet), or returns the existing one.
import { createCustom } from "@server/custom";
import { clientIp, json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "BadRequest", message: "Send JSON {\"kind\", \"tier\", \"strike\"}." }, 400); }
  const r = await createCustom(body, clientIp(req));
  return json({ network: "DEVNET", ...r.body }, r.status);
}
