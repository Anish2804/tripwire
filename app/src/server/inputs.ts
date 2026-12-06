// The protocol inputs every read route needs, read from devnet in one go (LIVE) or from the committed snapshot
// (SNAPSHOT, app/data/snapshot.json). Pure builders (markets.ts) compute everything else from these inputs, so
// LIVE and SNAPSHOT responses are produced by the same code.
import { readFileSync } from "fs";
import { join } from "path";
import { Connection } from "@solana/web3.js";
import { listSeries, readState } from "../../../scripts/lib/chain";
import * as c from "../../../scripts/lib/client";

export type Mode = "LIVE" | "SNAPSHOT";

export interface Inputs {
  mode: Mode;
  as_of: string; // wall-clock time the chain was read
  chain_time: bigint;
  program: string;
  vault: {
    address: string; locked: bigint; balance: bigint; fee_balance: bigint; active_count: bigint;
    max_util_bps: number; fee_bps: number; grace_secs: number; buy_max_age_secs: number; paused: boolean;
    usdc_mint: string; keeper: string;
  };
  market: { address: string; symbol: string; sigma_bps: number; max_conf_bps: number; series_count: bigint; last_sigma_ts?: bigint };
  oracle: { account: string; full: boolean; price: bigint; conf: bigint; expo: number; publish_time: bigint };
  series: { key: string; series_id: bigint; kind: "Down" | "Up"; strike: bigint; created_ts: bigint; expiry_ts: bigint }[];
}

export async function readLiveInputs(conn: Connection): Promise<Inputs> {
  const [st, series] = await Promise.all([readState(conn), listSeries(conn)]);
  return {
    mode: "LIVE",
    as_of: new Date().toISOString(),
    chain_time: st.chainTime,
    program: c.PROGRAM_ID.toBase58(),
    vault: {
      address: c.vaultPda().toBase58(), locked: st.vault.locked_usdc, balance: st.vaultBalance, fee_balance: st.feeBalance,
      active_count: st.vault.active_count, max_util_bps: st.vault.max_util_bps, fee_bps: st.vault.fee_bps,
      grace_secs: st.vault.grace_secs, buy_max_age_secs: st.vault.buy_max_age_secs, paused: st.vault.paused,
      usdc_mint: st.vault.usdc_mint.toBase58(), keeper: st.vault.keeper.toBase58(),
    },
    market: {
      address: c.marketPda("SOL/USD").toBase58(), symbol: st.market.symbol, sigma_bps: st.market.sigma_bps,
      max_conf_bps: st.market.max_conf_bps, series_count: st.market.series_count, last_sigma_ts: st.market.last_sigma_ts,
    },
    oracle: {
      account: c.SOL_USD_PUSH_FEED.toBase58(), full: st.price.full, price: st.price.price, conf: st.price.conf,
      expo: st.price.expo, publish_time: st.price.publishTime,
    },
    series: series
      .map((s) => ({ key: s.key.toBase58(), series_id: s.series_id, kind: s.kind, strike: s.strike, created_ts: s.created_ts, expiry_ts: s.expiry_ts }))
      .sort((a, b) => Number(a.series_id - b.series_id)),
  };
}

// --------------------------------------------------------------- snapshot (de)serialisation (bigints as strings)
const BIG = new Set(["chain_time", "locked", "balance", "fee_balance", "active_count", "series_count", "last_sigma_ts", "price", "conf", "publish_time", "series_id", "strike", "created_ts", "expiry_ts"]);

export const toJson = (v: unknown, space?: number) =>
  JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), space);

export function fromSnapshotJson(text: string): Inputs {
  const o = JSON.parse(text, (k, x) => (BIG.has(k) && typeof x === "string" ? BigInt(x) : x)) as Inputs;
  return { ...o, mode: "SNAPSHOT" };
}

export const SNAPSHOT_PATH = join(process.cwd().endsWith("app") ? process.cwd() : join(process.cwd(), "app"), "data", "snapshot.json");

export function readSnapshot(): Inputs {
  return fromSnapshotJson(readFileSync(SNAPSHOT_PATH, "utf8"));
}
