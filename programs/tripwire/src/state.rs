//! Account layouts (SPEC "ON-CHAIN PROGRAM"). All USDC amounts in 6-decimal base units,
//! all USD prices in 1e6 fixed point.
use anchor_lang::prelude::*;

pub const VAULT_SEED: &[u8] = b"vault";
pub const VAULT_TOKEN_SEED: &[u8] = b"vault_token";
pub const FEE_TOKEN_SEED: &[u8] = b"fee_token";
pub const MARKET_SEED: &[u8] = b"market";
pub const SERIES_SEED: &[u8] = b"series";
pub const POSITION_SEED: &[u8] = b"position";
/// L1 Autopilot seeds (create_or_update_rule, revoke_rule, auto_buy).
pub const RULE_SEED: &[u8] = b"rule";
/// Data-less PDA used only as the SPL delegate for Autopilot rules; only this program can sign for it.
pub const AUTHORITY_SEED: &[u8] = b"authority";

pub const DEFAULT_MAX_UTIL_BPS: u16 = 8_000;
pub const DEFAULT_FEE_BPS: u16 = 30;
pub const DEFAULT_GRACE_SECS: u32 = 3_600;
/// A18: buy reads the devnet push feed (~31 s cadence measured in Phase 0).
pub const DEFAULT_BUY_MAX_AGE_SECS: u32 = 60;
pub const MAX_BUY_MAX_AGE_SECS: u32 = 120; const _: () = assert!(DEFAULT_BUY_MAX_AGE_SECS <= MAX_BUY_MAX_AGE_SECS); // A18 clamp: no setter exists, so it is checked at compile time
pub const MIN_SIGMA_BPS: u32 = 3_000;
pub const MAX_SIGMA_BPS: u32 = 20_000;
pub const DEFAULT_MAX_CONF_BPS: u16 = 100;
pub const MAX_CONF_BPS_LIMIT: u16 = 200;
pub const MIN_TIME_TO_EXPIRY_SECS: i64 = 600;
pub const MAX_SYMBOL_LEN: usize = 16;
pub const MIN_PAYOUT: u64 = 1_000_000; // 1 test USDC
pub const MAX_PAYOUT: u64 = 1_000_000_000; // 1,000 test USDC
/// Spot must be at least 0.5% on the safe side of the strike at buy time.
pub const STRIKE_BUFFER_BPS: u128 = 50;
/// P1 (D110): the buy price may be up to buy_max_age_secs old. Past this age the buffer widens by
/// BUFFER_BPS_PER_STALE_SEC per second (60 s old -> 0.5% + 30 * 0.02% = 1.1%), so a stale price cannot be used to
/// buy a strike the real price has already moved through.
pub const BUFFER_FREE_AGE_SECS: i64 = 30;
pub const BUFFER_BPS_PER_STALE_SEC: u128 = 2;
/// P1 (D110): buy_shield and auto_buy read only the SOL/USD Pyth push-feed account (shard 0, devnet), the account
/// A18 names. It only moves forward (the push oracle accepts only newer updates), so a buyer cannot pick an older
/// price. Triggers still accept any Full-verified update in the position window.
pub const SOL_USD_PUSH_FEED: Pubkey = pubkey!("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");

/// Strike buffer required for a buy price that is `age_secs` old (negative age = future, treated as 0).
pub fn strike_buffer_bps(age_secs: i64) -> u128 {
    let stale = age_secs.saturating_sub(BUFFER_FREE_AGE_SECS).max(0) as u128;
    STRIKE_BUFFER_BPS + stale * BUFFER_BPS_PER_STALE_SEC
}
/// L1 defaults (SPEC "L1 AUTOPILOT"): danger zone 6% from the liquidation price, min horizon 8h.
pub const DEFAULT_TRIGGER_DISTANCE_BPS: u16 = 600;
pub const DEFAULT_MIN_HORIZON_SECS: u32 = 28_800;
/// Rule bounds checked by create_or_update_rule.
pub const MAX_TRIGGER_DISTANCE_BPS: u16 = 3_000;
pub const MAX_MIN_HORIZON_SECS: u32 = 8 * 86_400;

#[account]
#[derive(InitSpace)]
pub struct VaultState {
    pub admin: Pubkey,
    /// May call create_series (keeper ladder). Set at init.
    pub keeper: Pubkey,
    pub usdc_mint: Pubkey,
    pub vault_token: Pubkey,
    pub fee_token: Pubkey,
    pub locked_usdc: u64,
    pub active_count: u64,
    pub max_util_bps: u16,
    pub fee_bps: u16,
    pub grace_secs: u32,
    pub buy_max_age_secs: u32,
    pub paused: bool,
    pub bump: u8,
    pub vault_token_bump: u8,
    pub fee_token_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    #[max_len(16)]
    pub symbol: String,
    pub pyth_feed_id: [u8; 32],
    pub sigma_bps: u32,
    pub max_conf_bps: u16,
    pub last_sigma_ts: i64,
    /// Next series id; series ids are sequential so clients can enumerate without a database.
    pub series_count: u64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Kind {
    /// Pays if price <= strike (hedges longs).
    Down,
    /// Pays if price >= strike (hedges shorts).
    Up,
}

#[account]
#[derive(InitSpace)]
pub struct Series {
    pub market: Pubkey,
    pub series_id: u64,
    pub kind: Kind,
    pub strike: u64,
    pub created_ts: i64,
    pub expiry_ts: i64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum PositionStatus {
    Active,
    Triggered,
    Claimed,
    Expired,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub owner: Pubkey,
    pub series: Pubkey,
    pub nonce: u64,
    pub payout: u64,
    pub premium_paid: u64,
    pub fee_paid: u64,
    pub purchase_ts: i64,
    pub status: PositionStatus,
    pub trigger_price: u64,
    pub trigger_publish_ts: i64,
    pub bump: u8,
}

/// L1 Autopilot rule, PDA ["rule", owner]. One rule per wallet (an SPL token account has one delegate).
#[account]
#[derive(InitSpace)]
pub struct Rule {
    pub owner: Pubkey,
    /// The only key allowed to call auto_buy for this rule.
    pub agent: Pubkey,
    pub market: Pubkey,
    pub perp_is_long: bool,
    /// Perp liquidation price, 1e6 USD.
    pub liq_price: u64,
    /// Danger zone: long fires when spot <= liq*(1+d); short when spot >= liq*(1-d).
    pub trigger_distance_bps: u16,
    pub min_horizon_secs: u32,
    pub payout: u64,
    /// Equals the SPL ApproveChecked amount granted to the Authority PDA.
    pub max_total_cost: u64,
    pub expiry_ts: i64,
    pub fired: bool,
    pub revoked: bool,
    pub bump: u8,
}
