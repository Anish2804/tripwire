// Unsigned transactions for the user's wallet. The server builds and SIMULATES each transaction (so a refusal
// is explained in plain English before the wallet opens); the wallet only signs; the server submits the signed
// bytes and confirms. The server never holds or sees the user's key.
//
// Buy = ONE transaction: [compute budget, create TEST USDC account if missing, buy_shield]. buy_shield reads
// the devnet Pyth push-feed account (ADDENDUM A18): buyers post no price update, because a Full-verified
// update needs several transactions and cannot be atomic with the buy.
import { randomBytes } from "crypto";
import {
  ComputeBudgetProgram, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction,
} from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import * as c from "../../../scripts/lib/client";
import { errorName, sendRawAndConfirm, TxFailed } from "../../../scripts/lib/chain";
import { devnet, invalidate } from "./cache";
import { explain, explainText } from "../shared/errors";
import { refreshFeedIfStale } from "./feedRefresh";

export interface Built { tx_base64: string; blockhash: string; last_valid_block_height: number; simulated_units: number | null }
export type Refusal = { error: string; message: string; logs?: string[] };

export async function buildAndSimulate(payer: PublicKey, ixs: TransactionInstruction[], cu: number): Promise<Built | Refusal> {
  const conn = await devnet();
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const msg = new TransactionMessage({
    payerKey: payer, recentBlockhash: blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: cu }), ...ixs],
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed" });
  if (sim.value.err) {
    const logs = sim.value.logs ?? [];
    const name = errorName(logs);
    const e = (name && explain(name)) || explainText(`${JSON.stringify(sim.value.err)} ${logs.join(" ")}`);
    return { ...e, logs: logs.slice(-8) };
  }
  return {
    tx_base64: Buffer.from(tx.serialize()).toString("base64"), blockhash, last_valid_block_height: lastValidBlockHeight,
    simulated_units: sim.value.unitsConsumed ?? null,
  };
}

const parseKey = (s: unknown): PublicKey | null => { try { return new PublicKey(String(s)); } catch { return null; } };
const U64 = /^[0-9]{1,19}$/;

export async function buildBuy(body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const wallet = parseKey(body.wallet), series = parseKey(body.series);
  if (!wallet || !series) return { status: 400, body: { error: "BadRequest", message: "wallet and series must be valid addresses." } };
  if (!U64.test(String(body.payout)) || !U64.test(String(body.max_cost)))
    return { status: 400, body: { error: "BadRequest", message: "payout and max_cost must be whole numbers of TEST USDC base units." } };
  const payout = BigInt(String(body.payout)), maxCost = BigInt(String(body.max_cost));
  const conn = await devnet();
  const vault = await c.fetchDecoded<c.VaultState>(conn, "VaultState", c.vaultPda());
  const s = await c.fetchDecoded<c.Series>(conn, "Series", series).catch(() => null);
  if (!vault || !s) return { status: 404, body: { error: "SeriesNotFound", message: "No Tripwire series has that address." } };
  const nonce = randomBytes(8).readBigUInt64LE(0);
  const position = c.positionPda(series, wallet, nonce);
  const buyerToken = getAssociatedTokenAddressSync(vault.usdc_mint, wallet);
  const ixs = [
    createAssociatedTokenAccountIdempotentInstruction(wallet, buyerToken, wallet, vault.usdc_mint),
    c.ix("buy_shield", {
      buyer: wallet, vault_state: c.vaultPda(), market: c.marketPda("SOL/USD"), series, price_update: c.SOL_USD_PUSH_FEED,
      usdc_mint: vault.usdc_mint, buyer_token: buyerToken, vault_token: c.vaultTokenPda(), fee_token: c.feeTokenPda(), position,
    }, { payout, max_cost: maxCost, nonce }),
  ];
  // If Pyth's devnet pusher has stalled and the keeper is off, refresh the feed first so the buy is not refused
  // with StaleOracle. A failed refresh is not fatal: the simulation below then explains the refusal.
  const feed = await refreshFeedIfStale().catch((e: Error) => ({ status: "unavailable" as const, reason: e.message.slice(0, 120) }));
  const b = await buildAndSimulate(wallet, ixs, 200_000);
  if ("error" in b) return { status: 409, body: { ...b, feed_refresh: feed } };
  return { status: 200, body: { ...b, feed_refresh: feed, position: position.toBase58(), nonce: nonce.toString(), max_cost: maxCost.toString(), price_account: c.SOL_USD_PUSH_FEED.toBase58() } };
}

export async function buildClaim(body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const wallet = parseKey(body.wallet), position = parseKey(body.position);
  if (!wallet || !position) return { status: 400, body: { error: "BadRequest", message: "wallet and position must be valid addresses." } };
  const conn = await devnet();
  const vault = await c.fetchDecoded<c.VaultState>(conn, "VaultState", c.vaultPda());
  const p = await c.fetchDecoded<c.Position>(conn, "Position", position).catch(() => null);
  if (!vault || !p) return { status: 404, body: { error: "PositionNotFound", message: "No Tripwire position has that address." } };
  if (!p.owner.equals(wallet)) return { status: 409, body: explain("NotOwner") };
  const ownerToken = getAssociatedTokenAddressSync(vault.usdc_mint, wallet);
  // claim_payout takes NO oracle account (SPEC: claims read zero oracle accounts)
  const ixs = [
    createAssociatedTokenAccountIdempotentInstruction(wallet, ownerToken, wallet, vault.usdc_mint),
    c.ix("claim_payout", {
      owner: wallet, vault_state: c.vaultPda(), position, usdc_mint: vault.usdc_mint, vault_token: c.vaultTokenPda(), owner_token: ownerToken,
    }),
  ];
  const b = await buildAndSimulate(wallet, ixs, 100_000);
  if ("error" in b) return { status: 409, body: b };
  return { status: 200, body: { ...b, position: position.toBase58() } };
}

const ALLOWED_PROGRAMS = new Set([c.PROGRAM_ID.toBase58(), ComputeBudgetProgram.programId.toBase58(), ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), TOKEN_PROGRAM_ID.toBase58()]);
/** SPL Token instructions we relay: only Revoke (5) and ApproveChecked (13), as used by /guard Arm and Revoke. */
const TOKEN_IX_ALLOWED = new Set([5, 13]);

/** Submit a wallet-signed transaction. Only transactions that call Tripwire (plus compute budget / ATA) are relayed. */
export async function submitSigned(body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  let tx: VersionedTransaction;
  try { tx = VersionedTransaction.deserialize(Buffer.from(String(body.tx_base64), "base64")); }
  catch { return { status: 400, body: { error: "BadRequest", message: "tx_base64 is not a serialized transaction." } }; }
  const keys = tx.message.staticAccountKeys;
  const programs = tx.message.compiledInstructions.map((ix) => keys[ix.programIdIndex].toBase58());
  if (!programs.includes(c.PROGRAM_ID.toBase58()) || programs.some((p) => !ALLOWED_PROGRAMS.has(p)))
    return { status: 400, body: { error: "NotTripwire", message: "Only Tripwire transactions can be sent through this route." } };
  const tokenIxOk = tx.message.compiledInstructions.every((ix) =>
    keys[ix.programIdIndex].toBase58() !== TOKEN_PROGRAM_ID.toBase58() || TOKEN_IX_ALLOWED.has(ix.data[0]));
  if (!tokenIxOk) return { status: 400, body: { error: "NotTripwire", message: "Only Tripwire transactions can be sent through this route." } };
  if (tx.signatures.every((s) => s.every((b) => b === 0)))
    return { status: 400, body: { error: "NotSigned", message: "The transaction is not signed." } };
  const lvbh = Number(body.last_valid_block_height);
  const conn = await devnet();
  try {
    const signature = await sendRawAndConfirm(conn, tx.serialize(), tx.message.recentBlockhash, Number.isFinite(lvbh) && lvbh > 0 ? lvbh : (await conn.getBlockHeight("confirmed")) + 150);
    invalidate();
    const t = await conn.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => null);
    const events = c.decodeEvents(t?.meta?.logMessages ?? []).map((e) => ({ name: e.name, data: e.data }));
    return { status: 200, body: { signature, explorer: c.solscanTx(signature), events } };
  } catch (e) {
    const f = e as TxFailed;
    const ex = (f.code && (explain(f.code) ?? { error: f.code, message: explainText(f.code).message })) || explainText(`${f.message} ${(f.logs ?? []).join(" ")}`);
    return { status: 409, body: { ...ex, logs: (f.logs ?? []).slice(-8) } };
  }
}
