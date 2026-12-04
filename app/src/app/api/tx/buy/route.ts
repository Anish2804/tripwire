// POST /api/tx/buy -> unsigned, simulated v0 transaction for the user's wallet to sign (see src/server/tx.ts)
import { buildBuy } from "@server/tx";
import { json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "BadRequest", message: "Send a JSON body." }, 400); }
  try { const r = await buildBuy(body); return json(r.body, r.status); }
  catch (e) { return json({ error: "ServerError", message: "Could not build the transaction: " + (e as Error).message.slice(0, 160) }, 502); }
}
