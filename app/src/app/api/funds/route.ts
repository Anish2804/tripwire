// GET /api/funds?owner=<wallet> -> that wallet's devnet SOL (lamports) and TEST USDC (base units), read by the server
// through its RPC_URL (D107). The browser used to read these through the public devnet RPC, which rate-limits by IP.
import { PublicKey } from "@solana/web3.js";
import dep from "../../../../../deployments/devnet.json";
import { devnet } from "@server/cache";
import { json, devnetTrouble } from "@server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  let owner: PublicKey;
  try { owner = new PublicKey(new URL(req.url).searchParams.get("owner") ?? ""); }
  catch { return json({ error: "InvalidAddress", message: "That is not a valid Solana address." }, 400); }
  try {
    const conn = await devnet();
    const [lamports, toks] = await Promise.all([
      conn.getBalance(owner, "confirmed"),
      conn.getParsedTokenAccountsByOwner(owner, { mint: new PublicKey(dep.test_usdc_mint) }, "confirmed"),
    ]);
    const usdc = toks.value.reduce((a, t) => a + BigInt((t.account.data as { parsed: { info: { tokenAmount: { amount: string } } } }).parsed.info.tokenAmount.amount), 0n);
    return json({ network: "DEVNET", owner: owner.toBase58(), sol_lamports: String(lamports), test_usdc_base_units: usdc.toString() });
  } catch (e) { return json(devnetTrouble(e, "read balances from devnet"), 503); }
}
