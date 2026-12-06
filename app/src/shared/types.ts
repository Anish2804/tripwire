// Response shapes of the app's own API routes (bigints arrive as strings).
export interface Money { base_units: string; display: string }
export interface Usd { value_1e6: string; display: string }
export interface Refusal { error: string; message: string; logs?: string[] }
export interface QuoteBlock {
  buyable: boolean; refusal?: Refusal; payout: Money; seconds_to_expiry: string;
  quote: null | { touch_probability_1e6: string; touch_probability: string; utilisation_multiplier_bps: string; premium: Money; fee: Money; total: Money };
}
export interface SeriesRow { address: string; series_id: string; kind: "Down" | "Up"; custom: boolean; strike: Usd; ladder_pct: string; distance_from_spot: string; indicative: QuoteBlock }
export interface TierRow { tier: "1h" | "8h" | "24h" | "7d"; available: boolean; expiry_ts?: string; expiry_iso?: string; ladder_centre?: Usd; series: SeriesRow[] }
export type BreakerState = "LIVE" | "STALE_ORACLE" | "UTIL_CAP" | "PAUSED" | "SNAPSHOT";
export interface Markets {
  mode: "LIVE" | "SNAPSHOT"; as_of: string; network: string; currency: string; disclaimer: string; live_error?: string;
  breaker: { state: BreakerState; message: string }; program: string;
  market: { symbol: string; address: string; sigma_bps: number; sigma_source: string; sigma_kind: "realised" | "default"; sigma_set_at: string | null };
  oracle: { source: string; account: string; spot: Usd; publish_time: string; age_seconds: string; fully_verified: boolean };
  vault: { address: string; balance: Money; locked: Money; utilisation: string; max_utilisation: string; active_shields: string; fees_collected: Money; usdc_mint: string };
  tiers: TierRow[];
}
export interface Quote extends QuoteBlock { mode: "LIVE" | "SNAPSHOT"; breaker: BreakerState; series: { address: string; kind: string; strike_1e6: string; expiry_ts: string } }
export interface PositionRow {
  address: string; series: string; kind: "Down" | "Up"; strike_1e6: string; expiry_ts: string; payout: string; cost: string; purchase_ts: string;
  status: "Active" | "Triggered" | "Claimed" | "Expired"; distance_bps: string; seconds_left: string; trigger_deadline_ts: string;
  trigger_ready_now: boolean; trigger_hint: string; trigger_price: string | null;
}
export interface Built { tx_base64: string; blockhash: string; last_valid_block_height: number; position?: string; max_cost?: string }
export interface Sent { signature: string; explorer: string; events: { name: string; data: Record<string, unknown> }[] }
