// Permissionless trigger paths, shared by the keeper and POST /api/hermes/update.
//  A) push feed: the devnet Pyth push-feed account (receiver-owned, Full) is itself valid evidence; when it
//     shows a touch inside the position window, trigger_position is called with it directly. VERIFIED path.
//  B) Hermes: fetch a signed update from Hermes, post it with the receiver SDK (Full verification, several
//     transactions), call trigger_position, close the accounts. Posting an older update and trigger_position
//     accepting it as evidence are proven on devnet (scripts/verify_hermes_post.ts, 2026-12-05). A trigger with
//     Hermes evidence landed on devnet 2026-12-06 (D106, tx ZU92epaZ…). Latest update by default, or a given publish_time.
import { Connection, Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import * as c from "./client";
import { sendIxs, touchVerdict, readState } from "./chain";

/**
 * Node's own require, hidden from bundlers. The Pyth receiver SDK only loads via CommonJS require on Node 22
 * (Phase 0, A22), and its package.json "exports" maps list "default" before "types", which webpack rejects at
 * build time. Direct eval keeps the module-scoped require in tsx and in the Next.js server bundle alike.
 */
// eslint-disable-next-line no-eval
const nodeRequire = (id: string): any => eval("require")(id);

export const TRIGGER_CU = 40_000;
export const HERMES_BASE = "https://pyth.dourolabs.app/hermes";

export function triggerIx(position: PublicKey, series: PublicKey, priceUpdate: PublicKey): TransactionInstruction {
  return c.ix("trigger_position", {
    vault_state: c.vaultPda(), market: c.marketPda("SOL/USD"), series, position, price_update: priceUpdate,
  });
}

export type TriggerResult =
  | { status: "triggered"; evidence: "push_feed" | "hermes"; signature: string; price: string; expo: number; publish_time: string }
  | { status: "not_touched" | "refused" | "unavailable"; reason: string; evidence?: "push_feed" | "hermes" };

export async function triggerFromPushFeed(conn: Connection, payer: Keypair, position: PublicKey): Promise<TriggerResult> {
  const [st, pos] = await Promise.all([readState(conn), c.fetchDecoded<c.Position>(conn, "Position", position)]);
  if (!pos) return { status: "refused", reason: "PositionNotFound" };
  const series = (await c.fetchDecoded<c.Series>(conn, "Series", pos.series))!;
  const now = BigInt(Math.floor(Date.now() / 1000));
  const v = touchVerdict(pos, series, st.price, st.market, st.vault.grace_secs, now);
  if (!v.ok) return { status: v.reason === "NotTouched" || v.reason === "ProofBeforePurchase" ? "not_touched" : "refused", reason: v.reason, evidence: "push_feed" };
  const signature = await sendIxs(conn, [triggerIx(position, pos.series, c.SOL_USD_PUSH_FEED)], [payer], 120_000);
  return { status: "triggered", evidence: "push_feed", signature, price: st.price.price.toString(), expo: st.price.expo, publish_time: st.price.publishTime.toString() };
}

interface HermesUpdate { binary: { data: string[] }; parsed: { id: string; price: { price: string; conf: string; expo: number; publish_time: number } }[] }

export async function fetchHermes(apiKey: string, publishTime?: bigint): Promise<HermesUpdate | { error: string; http: number }> {
  const path = publishTime ? `/v2/updates/price/${publishTime}` : "/v2/updates/price/latest";
  const url = `${HERMES_BASE}${path}?ids[]=${c.SOL_USD_FEED_HEX}&encoding=base64&parsed=true`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!res.ok) return { error: (await res.text()).slice(0, 120), http: res.status };
  return (await res.json()) as HermesUpdate;
}

/** Hermes post + trigger (landed on devnet 2026-12-06, D106). Returns "unavailable" on any Hermes error (e.g. 429). */
export async function triggerViaHermes(conn: Connection, payer: Keypair, position: PublicKey, apiKey: string, publishTime?: bigint): Promise<TriggerResult> {
  const h = await fetchHermes(apiKey, publishTime);
  if ("error" in h) return { status: "unavailable", reason: `hermes HTTP ${h.http}: ${h.error}`, evidence: "hermes" };
  const pp = h.parsed[0].price;
  const px: c.PythPrice = { full: true, feedIdHex: h.parsed[0].id.replace(/^0x/, ""), price: BigInt(pp.price), conf: BigInt(pp.conf), expo: pp.expo, publishTime: BigInt(pp.publish_time), postedSlot: 0n };
  const [st, pos] = await Promise.all([readState(conn), c.fetchDecoded<c.Position>(conn, "Position", position)]);
  if (!pos) return { status: "refused", reason: "PositionNotFound" };
  const series = (await c.fetchDecoded<c.Series>(conn, "Series", pos.series))!;
  const v = touchVerdict(pos, series, px, st.market, st.vault.grace_secs, BigInt(Math.floor(Date.now() / 1000)));
  if (!v.ok) return { status: v.reason === "NotTouched" || v.reason === "ProofBeforePurchase" ? "not_touched" : "refused", reason: v.reason, evidence: "hermes" };
  const { PythSolanaReceiver } = nodeRequire("@pythnetwork/pyth-solana-receiver");
  const { sendTransactions } = nodeRequire("@pythnetwork/solana-utils");
  const { Wallet } = nodeRequire("@coral-xyz/anchor");
  const wallet = new Wallet(payer);
  const receiver = new PythSolanaReceiver({ connection: conn, wallet });
  const tb = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  await tb.addPostPriceUpdates(h.binary.data);
  await tb.addPriceConsumerInstructions(async (get: (id: string) => PublicKey) => [
    // tightComputeBudget sums each instruction's declared computeUnits; undeclared, trigger_position got only the
    // ~6,000 left over and failed (ComputationalBudgetExceeded, devnet 2026-12-06, tx 2hUDyigb…). It has used
    // 13,063-22,280 on devnet (docs/PROOFS.md), so 40,000 leaves room.
    { instruction: triggerIx(position, pos.series, get("0x" + c.SOL_USD_FEED_HEX)), signers: [], computeUnits: TRIGGER_CU },
  ]);
  const txs = await tb.buildVersionedTransactions({ computeUnitPriceMicroLamports: 1_000, tightComputeBudget: true });
  const sigs: string[] = await sendTransactions(txs, conn, wallet);
  return { status: "triggered", evidence: "hermes", signature: sigs[sigs.length - 1], price: px.price.toString(), expo: px.expo, publish_time: px.publishTime.toString() };
}
