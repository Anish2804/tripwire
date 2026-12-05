// Position reads straight from chain (Position PDAs, their transactions and Tripwire events). No database.
import { Connection, PublicKey } from "@solana/web3.js";
import * as c from "../../../scripts/lib/client";
import { listPositions, readState, touchVerdict } from "../../../scripts/lib/chain";
import { devnet } from "./cache";
import { knownWallets } from "./wallets";

const nowS = () => BigInt(Math.floor(Date.now() / 1000));
const bpsBetween = (a: bigint, b: bigint) => ((a > b ? a - b : b - a) * 10_000n) / b;

export async function positionsFor(ownerStr: string) {
  let owner: PublicKey;
  try { owner = new PublicKey(ownerStr); } catch { return { status: 400, body: { error: "InvalidAddress", message: "That is not a valid wallet address." } }; }
  const conn = await devnet();
  const [st, rows] = await Promise.all([readState(conn), listPositions(conn, undefined, owner)]);
  const seriesKeys = [...new Set(rows.map((r) => r.series.toBase58()))].map((k) => new PublicKey(k));
  const seriesInfo = seriesKeys.length ? await conn.getMultipleAccountsInfo(seriesKeys, "confirmed") : [];
  const series = new Map(seriesKeys.map((k, i) => [k.toBase58(), c.decodeAccount<c.Series>("Series", seriesInfo[i]!.data)]));
  const now = nowS();
  const positions = rows.map((p) => {
    const s = series.get(p.series.toBase58())!;
    const v = touchVerdict(p, s, st.price, st.market, st.vault.grace_secs, now);
    const touchedNow = s.kind === "Down" ? st.spot1e6 <= s.strike : st.spot1e6 >= s.strike;
    return {
      address: p.key.toBase58(), series: p.series.toBase58(), kind: s.kind, strike_1e6: s.strike.toString(), expiry_ts: s.expiry_ts.toString(),
      payout: p.payout.toString(), cost: (p.premium_paid + p.fee_paid).toString(), purchase_ts: p.purchase_ts.toString(), status: p.status,
      distance_bps: touchedNow ? "0" : bpsBetween(st.spot1e6, s.strike).toString(),
      seconds_left: (s.expiry_ts - now).toString(),
      trigger_deadline_ts: (s.expiry_ts + BigInt(st.vault.grace_secs)).toString(),
      trigger_ready_now: v.ok, trigger_hint: v.ok ? "The current Pyth price touches this strike." : v.reason,
      trigger_price: p.status === "Triggered" || p.status === "Claimed" ? p.trigger_price.toString() : null,
    };
  }).sort((a, b) => Number(BigInt(b.purchase_ts) - BigInt(a.purchase_ts)));
  return {
    status: 200,
    body: {
      network: "DEVNET", currency: "TEST USDC", owner: owner.toBase58(), as_of: new Date().toISOString(),
      spot_1e6: st.spot1e6.toString(), oracle_publish_time: st.price.publishTime.toString(), positions,
    },
  };
}

interface Ev { name: string; signature: string; slot: number; block_time: number | null; fee_payer: string; data: Record<string, unknown> }

// Confirmed transactions never change: cache decoded events per signature (memory only). Fetch missing ones one
// at a time with retries, because the public devnet RPC rejects batched getTransactions (HTTP 429).
const txCache = new Map<string, Omit<Ev, "name" | "data"> & { events: { name: string; data: Record<string, unknown> }[] }>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchTx(conn: Connection, sig: string) {
  for (let i = 0; i < 4; i++) {
    try {
      const t = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      if (!t) return null;
      return {
        signature: sig, slot: t.slot, block_time: t.blockTime ?? null, fee_payer: t.transaction.message.staticAccountKeys[0].toBase58(),
        events: c.decodeEvents(t.meta?.logMessages ?? []),
      };
    } catch (e) {
      if (!/429|Too many requests|rate limit/i.test((e as Error).message) || i === 3) throw e;
      await sleep(500 * 2 ** i);
    }
  }
  return null;
}

async function eventsFor(conn: Connection, address: PublicKey, limit: number): Promise<Ev[]> {
  return (await loadEvents(conn, address, limit, false)).events;
}

/** Like eventsFor, but if the RPC keeps rate-limiting, returns the transactions read so far and how many are
 *  missing, instead of failing (for the /proof list; the proof explorer stays strict so no signature is dropped). */
export async function eventsForPartial(conn: Connection, address: PublicKey, limit: number) {
  return loadEvents(conn, address, limit, true);
}

async function loadEvents(conn: Connection, address: PublicKey, limit: number, partialOk: boolean): Promise<{ events: Ev[]; missing: number }> {
  const sigs = await conn.getSignaturesForAddress(address, { limit }, "confirmed");
  const ok = sigs.filter((s) => !s.err).map((s) => s.signature);
  // The public RPC refuses batched reads and rate-limits parallel ones (3 at a time ended in HTTP 429 after 44 s,
  // 2026-12-05), so fetch one transaction per request, one after another.
  for (const sig of ok) {
    if (txCache.has(sig)) continue;
    try {
      const t = await fetchTx(conn, sig);
      if (t) txCache.set(sig, t);
    } catch (e) {
      if (!partialOk) throw e;
      break; // still rate-limited after fetchTx's retries: stop asking, show what was read
    }
    await sleep(120);
  }
  const missing = ok.filter((sig) => !txCache.has(sig)).length;
  const out: Ev[] = [];
  for (const sig of ok) {
    const t = txCache.get(sig);
    if (!t) continue;
    for (const e of t.events) out.push({ name: e.name, signature: sig, slot: t.slot, block_time: t.block_time, fee_payer: t.fee_payer, data: e.data });
  }
  return { events: out.sort((a, b) => a.slot - b.slot), missing };
}

/** ADDENDUM A5: everything needed to check a position by hand. */
export async function proofFor(pdaStr: string) {
  let pda: PublicKey;
  try { pda = new PublicKey(pdaStr); } catch { return { status: 400, body: { error: "InvalidAddress", message: "That is not a valid position address." } }; }
  const conn = await devnet();
  const p = await c.fetchDecoded<c.Position>(conn, "Position", pda).catch(() => null);
  if (!p) return { status: 404, body: { error: "PositionNotFound", message: "No Tripwire position has that address on devnet." } };
  const [s, market, vault, events] = await Promise.all([
    c.fetchDecoded<c.Series>(conn, "Series", p.series),
    c.fetchDecoded<c.Market>(conn, "Market", c.marketPda("SOL/USD")),
    c.fetchDecoded<c.VaultState>(conn, "VaultState", c.vaultPda()),
    eventsFor(conn, pda, 25),
  ]);
  const own = (e: Ev) => String(e.data.position) === pda.toBase58();
  const bought = events.find((e) => e.name === "ShieldBought" && own(e));
  const auto = events.find((e) => e.name === "AutoBought" && own(e));
  const trig = events.find((e) => e.name === "PositionTriggered" && own(e));
  const claim = events.find((e) => e.name === "PayoutClaimed" && own(e));
  const expire = events.find((e) => e.name === "PositionExpired" && own(e));
  const wallets = knownWallets();
  const label = (k: string) => wallets[k] ?? (k === p.owner.toBase58() ? "position owner" : "other wallet");
  let evidence: Record<string, unknown> | null = null;
  if (trig) {
    const price = BigInt(String(trig.data.price)), conf = BigInt(String(trig.data.conf)), expo = Number(trig.data.expo);
    const pub = BigInt(String(trig.data.publish_time));
    const strikeOracle = expo + 6 >= 0 ? null : s!.strike * 10n ** BigInt(-(expo + 6)); // strike in oracle units
    evidence = {
      source: "Pyth SOL/USD PriceUpdateV2 (Full verification), read by trigger_position",
      price: price.toString(), conf: conf.toString(), expo, publish_time: pub.toString(),
      price_1e6: c.pythTo1e6(price, expo).toString(),
      window: { purchase_ts: p.purchase_ts.toString(), expiry_ts: s!.expiry_ts.toString(), inside: p.purchase_ts < pub && pub <= s!.expiry_ts },
      touch: { rule: s!.kind === "Down" ? "price <= strike" : "price >= strike", holds: strikeOracle === null ? null : s!.kind === "Down" ? price <= strikeOracle : price >= strikeOracle },
      confidence: { max_bps: market!.max_conf_bps, holds: conf * 10_000n <= price * BigInt(market!.max_conf_bps) },
    };
  }
  const tx = (e?: Ev) => e && { signature: e.signature, block_time: e.block_time, fee_payer: e.fee_payer, fee_payer_label: label(e.fee_payer), explorer: c.solscanTx(e.signature) };
  return {
    status: 200,
    body: {
      network: "DEVNET", currency: "TEST USDC", program: c.PROGRAM_ID.toBase58(),
      position: {
        address: pda.toBase58(), owner: p.owner.toBase58(), owner_label: wallets[p.owner.toBase58()] ?? "user wallet",
        nonce: p.nonce.toString(), payout: p.payout.toString(), premium_paid: p.premium_paid.toString(), fee_paid: p.fee_paid.toString(),
        purchase_ts: p.purchase_ts.toString(), status: p.status,
        trigger_price: p.trigger_price.toString(), trigger_publish_ts: p.trigger_publish_ts.toString(),
        explorer: c.solscanAccount(pda),
      },
      series: { address: p.series.toBase58(), kind: s!.kind, strike_1e6: s!.strike.toString(), created_ts: s!.created_ts.toString(), expiry_ts: s!.expiry_ts.toString(), explorer: c.solscanAccount(p.series) },
      grace_secs: vault!.grace_secs,
      evidence,
      transactions: { buy: tx(bought), trigger: tx(trig), claim: tx(claim), expire: tx(expire) },
      buy_event: bought?.data ?? null,
      // bought by an L1 Autopilot rule (auto_buy, signed by the rule's agent) rather than by the owner
      autopilot: auto ? { rule: String(auto.data.rule), agent: String(auto.data.agent), agent_label: label(String(auto.data.agent)), total_cost: String(auto.data.total_cost) } : null,
    },
  };
}

export { eventsFor };
