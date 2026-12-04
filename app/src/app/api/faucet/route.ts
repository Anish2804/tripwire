// POST /api/faucet {"wallet": "<address>"} -> 0.02 devnet SOL + 1,000 TEST USDC (devnet only, test tokens, no value)
import { runFaucet } from "@server/faucet";
import { clientIp, json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: { wallet?: unknown };
  try { body = await req.json(); } catch { return json({ error: "BadRequest", message: "Send JSON {\"wallet\": \"<base58 address>\"}." }, 400); }
  const r = await runFaucet(body.wallet, clientIp(req));
  if (!r.ok) return json({ error: r.error, message: r.message }, r.status);
  return json({ network: "DEVNET", currency: "TEST USDC", ...r });
}
