// /proof data, in two parts so the fast one never waits for the slow one (30 s cache each, public RPC):
//  - ledger(): live invariants and position counts (a few account reads, ~1-2 s);
//  - recentRows(): the latest Tripwire transactions, decoded and labelled (one getTransaction each; slow when cold).
import * as c from "../../../scripts/lib/client";
import { listPositions, readState } from "../../../scripts/lib/chain";
import { cached, devnet } from "./cache";
import { eventsForPartial } from "./positions";
import { knownWallets } from "./wallets";

const ACTION: Record<string, string> = {
  ShieldBought: "buy_shield", PositionTriggered: "trigger_position", PayoutClaimed: "claim_payout",
  PositionExpired: "expire_position", SeriesCreated: "create_series", VaultFunded: "fund_vault",
  VaultInitialized: "init_vault", MarketUpserted: "upsert_market", FreeWithdrawn: "withdraw_free", PausedSet: "set_paused",
  RuleArmed: "create_or_update_rule", RuleDisarmed: "revoke_rule",
};

export async function recentRows() {
  const { value } = await cached("activity_rows", 30_000, async () => {
    const conn = await devnet();
    const { events: evs, missing } = await eventsForPartial(conn, c.PROGRAM_ID, 25);
    const labels = knownWallets();
    // an auto_buy transaction emits ShieldBought + AutoBought: show it once, as auto_buy
    const autoSigs = new Set(evs.filter((e) => e.name === "AutoBought").map((e) => e.signature));
    const rows = evs.reverse().filter((e) => e.name !== "AutoBought").map((e) => ({
      action: e.name === "ShieldBought" && autoSigs.has(e.signature) ? "auto_buy" : ACTION[e.name] ?? e.name, event: e.name, signature: e.signature, block_time: e.block_time,
      signer: e.fee_payer, signer_label: labels[e.fee_payer] ?? "user wallet",
      position: typeof e.data.position === "string" ? e.data.position : e.data.position ? String(e.data.position) : null,
      amount: e.data.payout !== undefined ? String(e.data.payout) : e.data.amount !== undefined ? String(e.data.amount) : null,
    }));
    // missing > 0: the public RPC kept rate-limiting; the newest transactions are shown, older ones are retried in 30 s
    return { as_of: new Date().toISOString(), program: c.PROGRAM_ID.toBase58(), rows, missing };
  });
  return value;
}

export async function ledger() {
  const { value } = await cached("activity_ledger", 30_000, async () => {
    const conn = await devnet();
    const [st, all] = await Promise.all([readState(conn), listPositions(conn)]);
    // I5 (L1): the Autopilot agent is the keeper wallet; it must hold no TEST USDC and own no Position
    const agentUsdc = (await conn.getParsedTokenAccountsByOwner(st.vault.keeper, { mint: st.vault.usdc_mint }, "confirmed")).value
      .reduce((a, t) => a + BigInt((t.account.data as { parsed: { info: { tokenAmount: { amount: string } } } }).parsed.info.tokenAmount.amount), 0n);
    const agentPositions = all.filter((p) => p.owner.equals(st.vault.keeper)).length;
    const active = all.filter((p) => p.status === "Active");
    const triggered = all.filter((p) => p.status === "Triggered");
    const lockedExpected = [...active, ...triggered].reduce((a, p) => a + p.payout, 0n);
    // Outside wallets: owners of Position accounts that are not one of the project's own wallets (admin, keeper,
    // touch-farm, faucet, UI test wallet, the author's wallet). Read from chain, so the count cannot be set by hand.
    const project = new Set(Object.keys(knownWallets()));
    const byOwner = new Map<string, number>();
    for (const p of all) { const o = p.owner.toBase58(); if (!project.has(o)) byOwner.set(o, (byOwner.get(o) ?? 0) + 1); }
    const outside = [...byOwner].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([owner, positions]) => ({ owner, positions }));
    const invariants = [
      { id: "I1", rule: "vault TEST USDC balance >= locked collateral", holds: st.vaultBalance >= st.vault.locked_usdc,
        detail: `${st.vaultBalance} >= ${st.vault.locked_usdc}` },
      { id: "I2", rule: "locked collateral == sum of payouts of Active + Triggered positions", holds: st.vault.locked_usdc === lockedExpected,
        detail: `${st.vault.locked_usdc} == ${lockedExpected} (${active.length} active, ${triggered.length} triggered)` },
      { id: "I2b", rule: "vault active_count == number of Active positions", holds: st.vault.active_count === BigInt(active.length),
        detail: `${st.vault.active_count} == ${active.length}` },
      { id: "I5", rule: "the Autopilot agent (keeper wallet) holds no TEST USDC and owns no Position", holds: agentUsdc === 0n && agentPositions === 0,
        detail: `agent TEST USDC ${agentUsdc}, positions owned ${agentPositions}` },
      { id: "I3", rule: "a position pays at most once (status machine; checked by tests and fuzz)", holds: null, detail: "see test counts" },
      { id: "I4", rule: "total TEST USDC conserved (checked by tests and fuzz)", holds: null, detail: "see test counts" },
    ];
    return {
      as_of: new Date().toISOString(), program: c.PROGRAM_ID.toBase58(), invariants,
      positions: { total: all.length, active: active.length, triggered: triggered.length,
        claimed: all.filter((p) => p.status === "Claimed").length, expired: all.filter((p) => p.status === "Expired").length },
      outside: { wallets: outside.length, positions: outside.reduce((a, o) => a + o.positions, 0), owners: outside },
    };
  });
  return value;
}

/** Both parts (the original /api/activity response shape). */
export async function activity() {
  const [l, r] = await Promise.all([ledger(), recentRows()]);
  return { ...l, rows: r.rows };
}
