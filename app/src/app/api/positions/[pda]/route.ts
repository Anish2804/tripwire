// GET /api/positions/<position PDA> -> proof explorer data (ADDENDUM A5)
import { proofFor } from "@server/positions";
import { json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: { pda: string } }) {
  try { const r = await proofFor(params.pda); return json(r.body, r.status); }
  catch (e) { return json({ error: "ChainUnavailable", message: "Could not read devnet right now: " + (e as Error).message.slice(0, 120) }, 503); }
}
