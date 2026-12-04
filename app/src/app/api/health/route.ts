import { buildHealth } from "@server/health";
import { json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const h = await buildHealth();
  return json(h, h.ok ? 200 : 503);
}
