// GET /api/positions/<position PDA> -> proof explorer data (ADDENDUM A5)
import { proofFor } from "@server/positions";
import { json, devnetTrouble } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: { pda: string } }) {
  try { const r = await proofFor(params.pda); return json(r.body, r.status); }
  catch (e) { return json(devnetTrouble(e, "load this from devnet"), 503); }
}
