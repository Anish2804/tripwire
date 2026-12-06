// Chain reads and robust sends shared by the keeper and the app (no database: chain state only).
import bs58 from "bs58";
import {
  ComputeBudgetProgram, Connection, Keypair, PublicKey, SendTransactionError, Transaction, TransactionInstruction,
} from "@solana/web3.js";
import * as c from "./client";
import * as m from "./math";

const disc = (name: string) => bs58.encode(Buffer.from(c.IDL.accounts.find((a) => a.name === name)!.discriminator));
/** Offset of Position.status: disc 8 + owner 32 + series 32 + nonce/payout/premium/fee/purchase_ts 5*8. */
const POSITION_STATUS_OFFSET = 112;
const STATUS = { Active: 0, Triggered: 1, Claimed: 2, Expired: 3 } as const;

export interface SeriesRow extends c.Series { key: PublicKey }
export interface PositionRow extends c.Position { key: PublicKey }

export async function listSeries(conn: Connection): Promise<SeriesRow[]> {
  const res = await conn.getProgramAccounts(c.PROGRAM_ID, { commitment: "confirmed", filters: [{ memcmp: { offset: 0, bytes: disc("Series") } }] });
  return res.map((r) => ({ key: r.pubkey, ...c.decodeAccount<c.Series>("Series", r.account.data) }));
}

export async function listPositions(conn: Connection, status?: keyof typeof STATUS, owner?: PublicKey): Promise<PositionRow[]> {
  const filters: { memcmp: { offset: number; bytes: string } }[] = [{ memcmp: { offset: 0, bytes: disc("Position") } }];
  if (status) filters.push({ memcmp: { offset: POSITION_STATUS_OFFSET, bytes: bs58.encode(Buffer.from([STATUS[status]])) } });
  if (owner) filters.push({ memcmp: { offset: 8, bytes: owner.toBase58() } });
  const res = await conn.getProgramAccounts(c.PROGRAM_ID, { commitment: "confirmed", filters });
  return res.map((r) => ({ key: r.pubkey, ...c.decodeAccount<c.Position>("Position", r.account.data) }));
}

export interface RuleRow extends c.Rule { key: PublicKey }
/** Rule accounts, optionally only those whose agent is `agent` (Rule.agent is at offset 8 + 32). */
export async function listRules(conn: Connection, agent?: PublicKey): Promise<RuleRow[]> {
  const filters: { memcmp: { offset: number; bytes: string } }[] = [{ memcmp: { offset: 0, bytes: disc("Rule") } }];
  if (agent) filters.push({ memcmp: { offset: 40, bytes: agent.toBase58() } });
  const res = await conn.getProgramAccounts(c.PROGRAM_ID, { commitment: "confirmed", filters });
  return res.map((r) => ({ key: r.pubkey, ...c.decodeAccount<c.Rule>("Rule", r.account.data) }));
}

export interface ProtocolState {
  vault: c.VaultState; market: c.Market; vaultBalance: bigint; feeBalance: bigint;
  price: c.PythPrice; spot1e6: bigint; chainTime: bigint;
}

export async function readState(conn: Connection): Promise<ProtocolState> {
  const keys = [c.vaultPda(), c.marketPda("SOL/USD"), c.vaultTokenPda(), c.feeTokenPda(), c.SOL_USD_PUSH_FEED];
  const [ai, slot] = await Promise.all([conn.getMultipleAccountsInfo(keys, "confirmed"), conn.getSlot("confirmed")]);
  if (ai.some((a) => !a)) throw new Error("protocol accounts missing");
  // RPCs sometimes answer "Block not available for slot" for the newest slot; that used to fail the whole read and
  // made the app show its saved SNAPSHOT (seen live 2026-12-06, D111). Fall back to the wall clock, as for null.
  const blockTime = await conn.getBlockTime(slot).catch(() => null);
  const chainTime = BigInt(blockTime ?? Math.floor(Date.now() / 1000));
  const price = c.decodePriceUpdateV2(ai[4]!.owner, ai[4]!.data);
  return {
    vault: c.decodeAccount<c.VaultState>("VaultState", ai[0]!.data),
    market: c.decodeAccount<c.Market>("Market", ai[1]!.data),
    vaultBalance: ai[2]!.data.readBigUInt64LE(64),
    feeBalance: ai[3]!.data.readBigUInt64LE(64),
    price, spot1e6: c.pythTo1e6(price.price, price.expo), chainTime,
  };
}

export type Breaker = "LIVE" | "STALE_ORACLE" | "UTIL_CAP" | "PAUSED";
export function breaker(s: ProtocolState, now: bigint): Breaker {
  if (s.vault.paused) return "PAUSED";
  if (!s.price.full || now - s.price.publishTime > BigInt(s.vault.buy_max_age_secs)) return "STALE_ORACLE";
  if (s.vaultBalance === 0n || s.vault.locked_usdc * 10_000n >= s.vaultBalance * BigInt(s.vault.max_util_bps)) return "UTIL_CAP";
  return "LIVE";
}

/** Would trigger_position accept this price account content for this position right now? */
export function touchVerdict(p: c.Position, s: c.Series, px: c.PythPrice, market: c.Market, graceSecs: number, now: bigint):
  { ok: true } | { ok: false; reason: string } {
  if (p.status !== "Active") return { ok: false, reason: "PositionNotActive" };
  if (now > s.expiry_ts + BigInt(graceSecs)) return { ok: false, reason: "GraceElapsed" };
  if (!px.full) return { ok: false, reason: "NotFullyVerified" };
  if (px.feedIdHex !== market.pyth_feed_id.toString("hex")) return { ok: false, reason: "WrongFeed" };
  if (px.price <= 0n) return { ok: false, reason: "NonPositivePrice" };
  if (px.conf * 10_000n > px.price * BigInt(market.max_conf_bps)) return { ok: false, reason: "OracleConfidenceTooWide" };
  if (px.publishTime <= p.purchase_ts) return { ok: false, reason: "ProofBeforePurchase" };
  if (px.publishTime > s.expiry_ts) return { ok: false, reason: "ProofAfterExpiry" };
  if (!m.touches(s.kind, px.price, px.expo, s.strike)) return { ok: false, reason: "NotTouched" };
  return { ok: true };
}

export class TxFailed extends Error {
  constructor(msg: string, public logs: string[] = [], public code?: string) { super(msg); }
}

/** Extract the Anchor error name from logs ("Error Code: X."). */
export function errorName(logs: string[]): string | undefined {
  for (const l of logs) { const mm = l.match(/Error Code: (\w+)\./); if (mm) return mm[1]; }
  return undefined;
}

/**
 * Send with preflight (a failing simulation costs no fee), then confirm. If confirmation errors (e.g. RPC 429),
 * re-check the signature status before reporting failure: the transaction may have landed anyway.
 */
export async function sendIxs(conn: Connection, ixs: TransactionInstruction[], signers: Keypair[], cuLimit = 200_000): Promise<string> {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: cuLimit }), ...ixs);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = signers[0].publicKey;
  tx.sign(...signers);
  return sendRawAndConfirm(conn, tx.serialize(), blockhash, lastValidBlockHeight);
}

/** Submit an already-signed transaction (legacy or v0) with preflight and confirm it (see sendIxs). */
export async function sendRawAndConfirm(conn: Connection, raw: Uint8Array, blockhash: string, lastValidBlockHeight: number): Promise<string> {
  let sig: string;
  try {
    sig = await conn.sendRawTransaction(raw, { preflightCommitment: "confirmed" });
  } catch (e) {
    const logs = e instanceof SendTransactionError ? ((await e.getLogs(conn).catch(() => e.logs)) ?? []) : [];
    const first = (e as Error).message.split("\n")[0];
    throw new TxFailed(first, logs, errorName(logs) ?? (/blockhash not found/i.test(first) ? "BlockhashExpired" : undefined));
  }
  // Confirm by polling over HTTP, not with web3.js confirmTransaction: that waits on a websocket signatureSubscribe,
  // which from Vercel's serverless functions took ~38-40 s per transaction (measured 2026-12-05; 1.3 s locally).
  // Poll the status every 500 ms; every 3 s check whether the blockhash has expired (then one last status read).
  void blockhash;
  const status = async () => (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true }).catch(() => null))?.value[0] ?? null;
  const deadline = Date.now() + 120_000;
  for (let i = 1; Date.now() < deadline; i++) {
    const v = await status();
    if (v?.err) throw new TxFailed(`transaction ${sig} failed: ${JSON.stringify(v.err)}`);
    if (v?.confirmationStatus === "confirmed" || v?.confirmationStatus === "finalized") return sig;
    if (i % 6 === 0) {
      const height = await conn.getBlockHeight("confirmed").catch(() => 0);
      if (height > lastValidBlockHeight) {
        const last = await status();
        if (last?.err) throw new TxFailed(`transaction ${sig} failed: ${JSON.stringify(last.err)}`);
        if (last?.confirmationStatus === "confirmed" || last?.confirmationStatus === "finalized") return sig;
        throw new TxFailed(`transaction ${sig} expired before it was confirmed (block height exceeded)`, [], "BlockhashExpired");
      }
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new TxFailed(`confirmation unknown for ${sig} after 120 s`);
}
