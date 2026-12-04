// POST /api/tx/rule -> unsigned, simulated Arm transaction (rule + SPL ApproveChecked) for the wallet to sign
import { buildArm } from "@server/guard";
import { json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "BadRequest", message: "Send a JSON body." }, 400); }
  try { const r = await buildArm(body); return json(r.body, r.status); }
  catch (e) { return json({ error: "ServerError", message: "Could not build the transaction: " + (e as Error).message.slice(0, 160) }, 502); }
}
