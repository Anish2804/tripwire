//! Account layouts (SPEC "ON-CHAIN PROGRAM"). All USDC amounts in 6-decimal base units,
//! all USD prices in 1e6 fixed point.
use anchor_lang::prelude::*;

pub const VAULT_SEED: &[u8] = b"vault";
pub const VAULT_TOKEN_SEED: &[u8] = b"vault_token";
pub const FEE_TOKEN_SEED: &[u8] = b"fee_token";
pub const MARKET_SEED: &[u8] = b"market";
pub const SERIES_SEED: &[u8] = b"series";
pub const POSITION_SEED: &[u8] = b"position";

pub const DEFAULT_MAX_UTIL_BPS: u16 = 8_000;
pub const DEFAULT_FEE_BPS: u16 = 30;
pub const DEFAULT_GRACE_SECS: u32 = 3_600;
/// A18: buy reads the devnet push feed (~31 s cadence measured in Phase 0).
pub const DEFAULT_BUY_MAX_AGE_SECS: u32 = 60;
pub const MAX_BUY_MAX_AGE_SECS: u32 = 120;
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
