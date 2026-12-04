// /proof data: the latest Tripwire transactions on devnet (decoded events, labelled signers) and the
// ledger invariants checked live against chain state. 30 s cache (public RPC).
import * as c from "../../../scripts/lib/client";
import { listPositions, readState } from "../../../scripts/lib/chain";
import { cached, devnet } from "./cache";
import { eventsFor } from "./positions";
import { knownWallets } from "./wallets";

const ACTION: Record<string, string> = {
  ShieldBought: "buy_shield", PositionTriggered: "trigger_position", PayoutClaimed: "claim_payout",
  PositionExpired: "expire_position", SeriesCreated: "create_series", VaultFunded: "fund_vault",
  VaultInitialized: "init_vault", MarketUpserted: "upsert_market", FreeWithdrawn: "withdraw_free", PausedSet: "set_paused",
};

export async function activity() {
  const { value } = await cached("activity", 30_000, async () => {
    const conn = await devnet();
    const [evs, st, all] = await Promise.all([eventsFor(conn, c.PROGRAM_ID, 25), readState(conn), listPositions(conn)]);
    const labels = knownWallets();
    const rows = evs.reverse().map((e) => ({
      action: ACTION[e.name] ?? e.name, event: e.name, signature: e.signature, block_time: e.block_time,
      signer: e.fee_payer, signer_label: labels[e.fee_payer] ?? "user wallet",
      position: typeof e.data.position === "string" ? e.data.position : e.data.position ? String(e.data.position) : null,
      amount: e.data.payout !== undefined ? String(e.data.payout) : e.data.amount !== undefined ? String(e.data.amount) : null,
    }));
    const active = all.filter((p) => p.status === "Active");
    const triggered = all.filter((p) => p.status === "Triggered");
    const lockedExpected = [...active, ...triggered].reduce((a, p) => a + p.payout, 0n);
    const invariants = [
      { id: "I1", rule: "vault TEST USDC balance >= locked collateral", holds: st.vaultBalance >= st.vault.locked_usdc,
        detail: `${st.vaultBalance} >= ${st.vault.locked_usdc}` },
      { id: "I2", rule: "locked collateral == sum of payouts of Active + Triggered positions", holds: st.vault.locked_usdc === lockedExpected,
        detail: `${st.vault.locked_usdc} == ${lockedExpected} (${active.length} active, ${triggered.length} triggered)` },
      { id: "I2b", rule: "vault active_count == number of Active positions", holds: st.vault.active_count === BigInt(active.length),
        detail: `${st.vault.active_count} == ${active.length}` },
      { id: "I3", rule: "a position pays at most once (status machine; checked by tests and fuzz)", holds: null, detail: "see test counts" },
      { id: "I4", rule: "total TEST USDC conserved (checked by tests and fuzz)", holds: null, detail: "see test counts" },
    ];
    return {
      as_of: new Date().toISOString(), program: c.PROGRAM_ID.toBase58(), rows, invariants,
      positions: { total: all.length, active: active.length, triggered: triggered.length,
        claimed: all.filter((p) => p.status === "Claimed").length, expired: all.filter((p) => p.status === "Expired").length },
    };
  });
  return value;
}
