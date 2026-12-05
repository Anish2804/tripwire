// POST /api/tx/claim -> unsigned, simulated v0 transaction for the user's wallet to sign (see src/server/tx.ts)
import { buildClaim } from "@server/tx";
import { json, devnetTrouble } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "BadRequest", message: "Send a JSON body." }, 400); }
  try { const r = await buildClaim(body); return json(r.body, r.status); }
  catch (e) { const t = devnetTrouble(e, "build the transaction"); return json(t, t.error === "ServerError" ? 502 : 503); }
}
