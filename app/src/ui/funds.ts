"use client";
// One-shot devnet balance read for the connected wallet, through the wallet's own devnet connection: SOL and the
// TEST USDC mint from deployments/devnet.json. Called on user actions only (connect, faucet, Buy), never polled.
import type { Connection, PublicKey } from "@solana/web3.js";
import dep from "../../../deployments/devnet.json";

export type Funds = { sol: bigint; usdc: bigint };
/** Lamports a buy needs to be safe: the position account's rent plus fees (same line as the /proof quick start). */
export const MIN_SOL = 5_000_000n;

export async function readFunds(connection: Connection, owner: PublicKey): Promise<Funds> {
  const { PublicKey: PK } = await import("@solana/web3.js"); // already loaded with the wallet code
  const [lamports, toks] = await Promise.all([
    connection.getBalance(owner, "confirmed"),
    connection.getParsedTokenAccountsByOwner(owner, { mint: new PK(dep.test_usdc_mint) }, "confirmed"),
  ]);
  const usdc = toks.value.reduce((a, t) => a + BigInt((t.account.data as { parsed: { info: { tokenAmount: { amount: string } } } }).parsed.info.tokenAmount.amount), 0n);
  return { sol: BigInt(lamports), usdc };
}

/** Lamports as SOL with 3 decimals, rounded down, bigint only. */
export const solText = (lamports: bigint) => { const m = lamports / 1_000_000n; return `${m / 1000n}.${(m % 1000n).toString().padStart(3, "0")}`; };
