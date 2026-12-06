"use client";
// One-shot devnet balance read for the connected wallet: SOL and TEST USDC, through the app's /api/funds (the server's
// RPC, D107), not the public devnet RPC from the browser. Called on user actions only (connect, faucet, Buy), never polled.
import type { PublicKey } from "@solana/web3.js";
import { api } from "./bits";

export type Funds = { sol: bigint; usdc: bigint };
/** Lamports a buy needs to be safe: the position account's rent plus fees (same line as the /proof quick start). */
export const MIN_SOL = 5_000_000n;

export async function readFunds(owner: PublicKey): Promise<Funds> {
  const r = await api<{ sol_lamports: string; test_usdc_base_units: string }>(`/api/funds?owner=${owner.toBase58()}`);
  if (!r.ok) throw new Error(r.error.message);
  return { sol: BigInt(r.data.sol_lamports), usdc: BigInt(r.data.test_usdc_base_units) };
}

/** Lamports as SOL with 3 decimals, rounded down, bigint only. */
export const solText = (lamports: bigint) => { const m = lamports / 1_000_000n; return `${m / 1000n}.${(m % 1000n).toString().padStart(3, "0")}`; };
