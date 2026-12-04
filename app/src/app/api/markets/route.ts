import { getInputs } from "@server/cache";
import { buildMarkets } from "@server/markets";
import { json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const { inputs, live_error } = await getInputs();
  return json({ ...buildMarkets(inputs), ...(live_error ? { live_error } : {}) });
}
