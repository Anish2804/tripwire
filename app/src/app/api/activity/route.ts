// GET /api/activity[?part=ledger|rows] -> live invariant checks and position counts (ledger, fast), the latest
// Tripwire transactions with labelled signers (rows, slow when cold), or both (no part).
import { activity, ledger, recentRows } from "@server/activity";
import { json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const part = new URL(req.url).searchParams.get("part");
  try { return json(part === "ledger" ? await ledger() : part === "rows" ? await recentRows() : await activity()); }
  catch (e) { return json({ error: "ChainUnavailable", message: "Could not read devnet right now: " + (e as Error).message.slice(0, 120) }, 503); }
}
