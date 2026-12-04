// GET /api/activity -> latest Tripwire transactions (labelled signers) + live invariant checks
import { activity } from "@server/activity";
import { json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try { return json(await activity()); }
  catch (e) { return json({ error: "ChainUnavailable", message: "Could not read devnet right now: " + (e as Error).message.slice(0, 120) }, 503); }
}
