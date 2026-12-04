//! PriceUpdateV2 reads (Phase 0 verified, docs/FEASIBILITY.md section 3).
//! Owner (Pyth receiver program) and discriminator are enforced by `Account<'info, PriceUpdateV2>`.
//! The checks below are written out explicitly (rather than calling the SDK's
//! get_price_no_older_than, which has identical semantics) so each failure maps to a named error.
use crate::{errors::TripwireError, math, state::Market};
use anchor_lang::prelude::*;
use core::cmp::Ordering;
use pyth_solana_receiver_sdk::price_update::{PriceUpdateV2, VerificationLevel};

/// Max allowed clock skew for a buy-time publish_time ahead of the chain clock (A12).
pub const MAX_FUTURE_SECS: i64 = 5;

#[derive(Debug, Clone, Copy)]
pub struct OraclePrice {
    pub price: i64,
    pub conf: u64,
    pub expo: i32,
    pub publish_time: i64,
    /// price in 1e6 USD (floor); used for pricing and for storing trigger evidence.
    pub usd_1e6: u64,
}

impl OraclePrice {
    /// Exact comparison of the oracle price against a 1e6 USD strike (no rounding).
    pub fn cmp_strike(&self, strike_1e6: u64) -> Result<Ordering> {
        let (p, k) = common_scale(self.price, self.expo, strike_1e6)?;
        Ok(p.cmp(&k))
    }
}

/// Bring (price, expo) and a 1e6 USD value to a common integer scale exactly.
pub fn common_scale(price: i64, expo: i32, value_1e6: u64) -> Result<(u128, u128)> {
    require!(price > 0, TripwireError::NonPositivePrice);
    let p = price as u128;
    let v = value_1e6 as u128;
    let ovf = || error!(TripwireError::MathOverflow);
    // price * 10^expo  vs  v * 10^-6
    if expo >= -6 {
        let m = 10u128.checked_pow((expo + 6) as u32).ok_or_else(ovf)?;
        Ok((p.checked_mul(m).ok_or_else(ovf)?, v))
    } else {
        let m = 10u128.checked_pow((-6 - expo) as u32).ok_or_else(ovf)?;
        Ok((p, v.checked_mul(m).ok_or_else(ovf)?))
    }
}

/// Feed id, Full verification, positive price, confidence <= max_conf_bps of price.
fn verified_price(pu: &PriceUpdateV2, market: &Market) -> Result<OraclePrice> {
    require!(pu.verification_level == VerificationLevel::Full, TripwireError::NotFullyVerified);
    let m = &pu.price_message;
    require!(m.feed_id == market.pyth_feed_id, TripwireError::WrongFeed);
    require!(m.price > 0, TripwireError::NonPositivePrice);
    let conf_lhs = (m.conf as u128).checked_mul(math::BPS).ok_or(TripwireError::MathOverflow)?;
    let conf_rhs = (m.price as u128).checked_mul(market.max_conf_bps as u128).ok_or(TripwireError::MathOverflow)?;
    require!(conf_lhs <= conf_rhs, TripwireError::OracleConfidenceTooWide);
    Ok(OraclePrice {
        price: m.price,
        conf: m.conf,
        expo: m.exponent,
        publish_time: m.publish_time,
        usd_1e6: math::pyth_to_usd_1e6(m.price, m.exponent)?,
    })
}

/// Buy-time read: fresh (age <= max_age_secs) and not from the future (A12).
pub fn read_fresh(pu: &PriceUpdateV2, market: &Market, now: i64, max_age_secs: u32) -> Result<OraclePrice> {
    let p = verified_price(pu, market)?;
    require!(
        p.publish_time <= now.checked_add(MAX_FUTURE_SECS).ok_or(TripwireError::MathOverflow)?,
        TripwireError::FutureOracleTimestamp
    );
    require!(
        p.publish_time.checked_add(max_age_secs as i64).ok_or(TripwireError::MathOverflow)? >= now,
        TripwireError::StaleOracle
    );
    Ok(p)
}

/// Trigger-time read: NO age check; the rule is after_ts < publish_time <= until_ts.
pub fn read_in_window(pu: &PriceUpdateV2, market: &Market, after_ts: i64, until_ts: i64) -> Result<OraclePrice> {
    let p = verified_price(pu, market)?;
    require!(p.publish_time > after_ts, TripwireError::ProofBeforePurchase);
    require!(p.publish_time <= until_ts, TripwireError::ProofAfterExpiry);
    Ok(p)
}
