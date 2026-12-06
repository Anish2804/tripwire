// Devnet faucet: 0.02 SOL + 1,000 TEST USDC from the faucet wallet. Refuses a wallet that already holds both.
// TEST USDC is a devnet mint with no value. The binding limits are read from chain (D103: one drip per wallet per hour,
// a global per-minute and per-hour cap), so they hold across server instances without a database (SPEC 14). A
// per-IP minute limit in memory is an extra soft layer only.
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import * as c from "../../../scripts/lib/client";
import { sendIxs, TxFailed } from "../../../scripts/lib/chain";
import { devnet, invalidate } from "./cache";
import { devnetTrouble } from "./http";
import { faucetVerdict } from "../../../scripts/lib/faucet_limits";

export const SOL_GRANT = 20_000_000n; // 0.02 SOL in lamports
export const USDC_GRANT = 1_000n * c.USDC; // 1,000 TEST USDC
const IP_COOLDOWN_MS = 60_000;
const lastByIp = new Map<string, number>();
let busy = Promise.resolve();

export type FaucetResult =
  | { ok: true; signature: string; explorer: string; sent: { sol_lamports: string; test_usdc_base_units: string }; wallet: string }
  | { ok: false; status: number; error: string; message: string };

const refuse = (status: number, error: string, message: string): FaucetResult => ({ ok: false, status, error, message });

export async function runFaucet(walletStr: unknown, ip: string): Promise<FaucetResult> {
  if (typeof walletStr !== "string") return refuse(400, "BadRequest", "Send JSON {\"wallet\": \"<base58 address>\"}.");
  let wallet: PublicKey;
  try { wallet = new PublicKey(walletStr); } catch { return refuse(400, "InvalidAddress", "That is not a valid Solana address."); }
  if (!PublicKey.isOnCurve(wallet.toBytes())) return refuse(400, "NotAWallet", "That address is a program account, not a wallet.");
  const now = Date.now();
  if (now - (lastByIp.get(ip) ?? 0) < IP_COOLDOWN_MS) return refuse(429, "TooFast", "One faucet request per minute. Try again shortly.");

  // serialise faucet sends so two requests never race on the same faucet balance
  const run = busy.then(() => send(wallet, ip)).catch((e): FaucetResult => { const t = devnetTrouble(e, "send test funds"); return refuse(503, t.error, t.message); });
  busy = run.then(() => undefined, () => undefined);
  return run;
}

async function send(wallet: PublicKey, ip: string): Promise<FaucetResult> {
  c.loadEnv();
  const conn = await devnet(); // throws unless RPC_URL is devnet
  const faucet = c.keypairFromEnv("FAUCET_KEYPAIR");
  const vault = await c.fetchDecoded<c.VaultState>(conn, "VaultState", c.vaultPda());
  if (!vault) return refuse(503, "NotSeeded", "The devnet vault is not initialised.");
  const mint = vault.usdc_mint;

  // chain-derived limits (D103): the faucet wallet's recent transactions, and this wallet's recent drips
  const nowS = Math.floor(Date.now() / 1000);
  const faucetSigs = await conn.getSignaturesForAddress(faucet.publicKey, { limit: 100 }, "confirmed");
  const faucetTimes = faucetSigs.filter((x) => !x.err && x.blockTime).map((x) => x.blockTime!);
  const walletSigs = (await conn.getSignaturesForAddress(wallet, { limit: 10 }, "confirmed"))
    .filter((x) => !x.err && x.blockTime && nowS - x.blockTime < 3_600);
  const faucetSet = new Set(faucetSigs.map((x) => x.signature));
  const dripTimes = walletSigs.filter((x) => faucetSet.has(x.signature)).map((x) => x.blockTime!);
  const verdict = faucetVerdict(faucetTimes, dripTimes, nowS);
  if (!verdict.ok) return refuse(verdict.status, verdict.error, verdict.message);

  const userAta = getAssociatedTokenAddressSync(mint, wallet);
  const faucetAta = getAssociatedTokenAddressSync(mint, faucet.publicKey);

  const [lamports, ataInfo, faucetLamports, faucetTok] = await Promise.all([
    conn.getBalance(wallet, "confirmed"), conn.getAccountInfo(userAta, "confirmed"),
    conn.getBalance(faucet.publicKey, "confirmed"),
    conn.getTokenAccountBalance(faucetAta, "confirmed").catch(() => ({ value: { amount: "0" } })), // no account = empty
  ]);
  const usdc = ataInfo ? BigInt((await conn.getTokenAccountBalance(userAta, "confirmed")).value.amount) : 0n;
  const needSol = BigInt(lamports) < SOL_GRANT;
  const needUsdc = usdc < USDC_GRANT;
  if (!needSol && !needUsdc) return refuse(409, "AlreadyFunded", "This wallet already holds at least 0.02 SOL and 1,000 TEST USDC.");
  if (needSol && BigInt(faucetLamports) < SOL_GRANT + 10_000_000n) return refuse(503, "FaucetEmpty", "The faucet is out of devnet SOL. Please tell the team.");
  if (needUsdc && BigInt(faucetTok.value.amount) < USDC_GRANT) return refuse(503, "FaucetEmpty", "The faucet is out of TEST USDC. Please tell the team.");

  const ixs: TransactionInstruction[] = [];
  if (needSol) ixs.push(SystemProgram.transfer({ fromPubkey: faucet.publicKey, toPubkey: wallet, lamports: Number(SOL_GRANT) }));
  if (needUsdc) {
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(faucet.publicKey, userAta, wallet, mint));
    ixs.push(createTransferCheckedInstruction(faucetAta, mint, userAta, faucet.publicKey, USDC_GRANT, 6));
  }
  try {
    const signature = await sendIxs(conn, ixs, [faucet], 60_000);
    lastByIp.set(ip, Date.now());
    invalidate();
    return {
      ok: true, signature, explorer: c.solscanTx(signature), wallet: wallet.toBase58(),
      sent: { sol_lamports: (needSol ? SOL_GRANT : 0n).toString(), test_usdc_base_units: (needUsdc ? USDC_GRANT : 0n).toString() },
    };
  } catch (e) {
    const msg = e instanceof TxFailed ? e.message : (e as Error).message;
    return refuse(502, "SendFailed", `The faucet transaction did not go through: ${msg.slice(0, 160)}`);
  }
}
