//! PHASE 0 SMOKE PROGRAM (not protocol code). Proves the two oracle read paths Tripwire needs:
//!  - fresh_read:  buy-time read = age limit + VerificationLevel::Full (SDK get_price_no_older_than)
//!  - window_read: trigger-time read = unchecked read + manual Full check + publish_time window
//! Ownership: Account<'info, PriceUpdateV2> rejects any account not owned by the
//! Pyth receiver program (rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ) via anchor's Owner check.
#![allow(unexpected_cfgs)]
use anchor_lang::prelude::*;
use pyth_solana_receiver_sdk::price_update::{PriceUpdateV2, VerificationLevel};

declare_id!("3a1Mrm3y4Tz1ff6mXzg235cdDjnFTZdz6XmwYvVD4Bfo");

/// SOL/USD feed id (Hermes /v2/price_feeds, "SOLANA / US DOLLAR").
pub const SOL_USD_FEED_ID: [u8; 32] = [
    0xef, 0x0d, 0x8b, 0x6f, 0xda, 0x2c, 0xeb, 0xa4, 0x1d, 0xa1, 0x5d, 0x40, 0x95, 0xd1, 0xda, 0x39,
    0x2a, 0x0d, 0x2f, 0x8e, 0xd0, 0xc6, 0xc7, 0xbc, 0x0f, 0x4c, 0xfa, 0xc8, 0xc2, 0x80, 0xb5, 0x6d,
];

#[program]
pub mod pyth_smoke {
    use super::*;

    pub fn fresh_read(ctx: Context<ReadPrice>, max_age_secs: u64) -> Result<()> {
        let p = ctx.accounts.price_update
            .get_price_no_older_than(&Clock::get()?, max_age_secs, &SOL_USD_FEED_ID)?;
        msg!("FRESH_OK price={} conf={} expo={} publish_time={}", p.price, p.conf, p.exponent, p.publish_time);
        Ok(())
    }

    pub fn window_read(ctx: Context<ReadPrice>, after_ts: i64, until_ts: i64) -> Result<()> {
        let pu = &ctx.accounts.price_update;
        require!(pu.verification_level == VerificationLevel::Full, SmokeError::NotFullyVerified);
        let p = pu.get_price_unchecked(&SOL_USD_FEED_ID)?;
        require!(p.publish_time > after_ts, SmokeError::ProofBeforeWindow);
        require!(p.publish_time <= until_ts, SmokeError::ProofAfterWindow);
        msg!("WINDOW_OK price={} conf={} expo={} publish_time={} now={}", p.price, p.conf, p.exponent, p.publish_time, Clock::get()?.unix_timestamp);
        Ok(())
    }
}

#[derive(Accounts)]
pub struct ReadPrice<'info> {
    pub price_update: Account<'info, PriceUpdateV2>,
}

#[error_code]
pub enum SmokeError {
    NotFullyVerified,
    ProofBeforeWindow,
    ProofAfterWindow,
}
