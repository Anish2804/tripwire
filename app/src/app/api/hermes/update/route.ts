// POST /api/hermes/update {"position": "<position address>"}
// Permissionless trigger relay, paid by the keeper wallet. Evidence order:
//   1) the devnet Pyth push-feed account (verified path), 2) a signed Hermes update posted via the receiver SDK
//   ([UNVERIFIED] end to end: the Hermes key has been rate-limited since Phase 0). The Hermes key never leaves the server.
import { PublicKey } from "@solana/web3.js";
import * as c from "@lib/client";
import { TxFailed } from "@lib/chain";
import { triggerFromPushFeed, triggerViaHermes, type TriggerResult } from "@lib/trigger";
import { devnet, invalidate } from "@server/cache";
import { explain } from "@shared/errors";
import { clientIp, json } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const lastByKey = new Map<string, number>();
const COOLDOWN_MS = 10_000;
// A17: Hermes is keyed and rate-limited. At most one Hermes call per 60 s for the whole server, 5 min back-off after 429.
const HERMES_MIN_GAP_MS = 60_000, HERMES_BACKOFF_MS = 5 * 60_000;
let hermesNextAllowed = 0;

export async function POST(req: Request) {
  let body: { position?: unknown; evidence?: unknown };
  try { body = await req.json(); } catch { return json({ error: "BadRequest", message: "Send JSON {\"position\": \"<address>\"}." }, 400); }
  let position: PublicKey;
  try { position = new PublicKey(String(body.position)); } catch { return json({ error: "InvalidAddress", message: "That is not a valid position address." }, 400); }
  for (const k of [position.toBase58(), clientIp(req)]) {
    if (Date.now() - (lastByKey.get(k) ?? 0) < COOLDOWN_MS) return json({ error: "TooFast", message: "Wait 10 seconds between trigger attempts." }, 429);
  }
  lastByKey.set(position.toBase58(), Date.now()); lastByKey.set(clientIp(req), Date.now());

  c.loadEnv();
  const conn = await devnet();
  const payer = c.loadKeypair(c.requireEnv("KEEPER_KEYPAIR_PATH"));
  const attempts: TriggerResult[] = [];
  const plain = (r: TriggerResult) => ("reason" in r ? { ...r, ...explain(r.reason) } : r);
  try {
    const push = await triggerFromPushFeed(conn, payer, position);
    attempts.push(push);
    if (push.status === "triggered") { invalidate(); return json({ network: "DEVNET", relayed_by: payer.publicKey.toBase58(), relayed_by_label: "keeper wallet (relayer)", result: push, attempts: attempts.map(plain) }); }
    if (push.status === "refused" && push.reason !== "NotTouched") return json({ network: "DEVNET", result: plain(push), attempts: attempts.map(plain) }, 409);
    const key = process.env.PYTH_API_KEY;
    if (body.evidence === "push_feed") {
      // caller asked for the push feed only
    } else if (!key) {
      attempts.push({ status: "unavailable", reason: "PYTH_API_KEY not configured", evidence: "hermes" });
    } else if (Date.now() < hermesNextAllowed) {
      attempts.push({ status: "unavailable", reason: `Hermes rate limit: next attempt allowed in ${Math.ceil((hermesNextAllowed - Date.now()) / 1000)} s`, evidence: "hermes" });
    } else {
      hermesNextAllowed = Date.now() + HERMES_MIN_GAP_MS;
      const h = await triggerViaHermes(conn, payer, position, key);
      if (h.status === "unavailable" && /HTTP 429/.test(h.reason)) hermesNextAllowed = Date.now() + HERMES_BACKOFF_MS;
      attempts.push(h);
      if (h.status === "triggered") { invalidate(); return json({ network: "DEVNET", result: h, attempts: attempts.map(plain) }); }
    }
    return json({ network: "DEVNET", result: plain(attempts[0]), attempts: attempts.map(plain) }, 200);
  } catch (e) {
    const code = e instanceof TxFailed ? e.code : undefined;
    return json({ error: code ?? "TriggerFailed", message: explain(code)?.message ?? (e as Error).message.slice(0, 200), attempts: attempts.map(plain) }, 502);
  }
}
