// Devnet faucet: 0.02 SOL + 1,000 TEST USDC from the faucet wallet. Refuses a wallet that already holds both.
// TEST USDC is a devnet mint with no value. Limits are in memory (no database, SPEC rule 6).
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import * as c from "../../../scripts/lib/client";
import { sendIxs, TxFailed } from "../../../scripts/lib/chain";
import { devnet, invalidate } from "./cache";
import { devnetTrouble } from "./http";

export const SOL_GRANT = 20_000_000n; // 0.02 SOL in lamports
export const USDC_GRANT = 1_000n * c.USDC; // 1,000 TEST USDC
const WALLET_COOLDOWN_MS = 60 * 60_000;
const IP_COOLDOWN_MS = 60_000;
const lastByWallet = new Map<string, number>();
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
  if (now - (lastByWallet.get(wallet.toBase58()) ?? 0) < WALLET_COOLDOWN_MS) return refuse(429, "WalletCooldown", "This wallet already got test funds in the last hour (one drip per wallet per hour). If it still holds TEST USDC and a little SOL, you can buy now.");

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
    lastByWallet.set(wallet.toBase58(), Date.now());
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
