// POST /api/tx/send {tx_base64, last_valid_block_height} -> submits a wallet-signed Tripwire transaction
import { submitSigned } from "@server/tx";
import { json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "BadRequest", message: "Send a JSON body." }, 400); }
  try { const r = await submitSigned(body); return json(r.body, r.status); }
  catch (e) { return json({ error: "ServerError", message: "Could not send the transaction: " + (e as Error).message.slice(0, 160) }, 502); }
}
