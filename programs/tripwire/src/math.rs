//! Integer-only pricing (SPEC "PRICING" + ADDENDUM A11). 1e6 fixed point, checked u128, no floats.
//! Mirrored exactly by scripts/gen_phi_table.py; parity is tested in tests/pricing.rs.
use crate::errors::TripwireError;
use anchor_lang::prelude::*;

pub const ONE: u128 = 1_000_000;
pub const ONE12: u128 = 1_000_000_000_000;
pub const BPS: u128 = 10_000;
pub const YEAR_SECS: u128 = 31_536_000;
/// Probability clamp: [100, 9500] bps expressed in 1e6.
pub const P_MIN: u64 = 10_000;
pub const P_MAX: u64 = 950_000;
/// Minimum premium: 0.01 USDC (6 decimals).
pub const MIN_PREMIUM: u64 = 10_000;
pub const MAX_PREMIUM_BPS: u128 = 9_500;
pub const UTIL_KNEE_BPS: u128 = 5_000;
pub const UTIL_SPAN_BPS: u128 = 3_000;
pub const MAX_MULT_EXTRA_BPS: u128 = 5_000;

// BEGIN GENERATED PHI TABLE (scripts/gen_phi_table.py, do not edit)
/// T[i] = round(2*Phi(-i/10)*1e6), i = 0..=40 (scipy.stats.norm).
pub const PHI_TABLE: [u64; 41] = [
    1000000, 920344, 841481, 764177, 689157, 617075, 548506, 483927,
    423711, 368120, 317311, 271332, 230139, 193601, 161513, 133614,
    109599, 89131, 71861, 57433, 45500, 35729, 27807, 21448,
    16395, 12419, 9322, 6934, 5110, 3732, 2700, 1935,
    1374, 967, 674, 465, 318, 216, 145, 96,
    63,
];
// END GENERATED PHI TABLE

#[inline]
fn ovf() -> Error {
    error!(TripwireError::MathOverflow)
}

/// Pyth (price, expo) -> USD in 1e6 fixed point (floor). Requires price > 0.
pub fn pyth_to_usd_1e6(price: i64, expo: i32) -> Result<u64> {
    require!(price > 0, TripwireError::NonPositivePrice);
    let p = price as u128;
    let shift = expo.checked_add(6).ok_or_else(ovf)?;
    let v = if shift >= 0 {
        let m = 10u128.checked_pow(shift as u32).ok_or_else(ovf)?;
        p.checked_mul(m).ok_or_else(ovf)?
    } else {
        let d = 10u128.checked_pow(shift.unsigned_abs()).ok_or_else(ovf)?;
        p / d
    };
    u64::try_from(v).map_err(|_| ovf())
}

/// Integer square root (floor) by Newton's method.
pub fn isqrt(n: u128) -> u128 {
    if n < 2 {
        return n;
    }
    let mut x = 1u128 << ((128 - n.leading_zeros()).div_ceil(2));
    loop {
        let y = (x + n / x) / 2;
        if y >= x {
            return x;
        }
        x = y;
    }
}

/// |ln(spot/strike)| in 1e12 via the symmetric atanh series (A11, kept at 1e12 internally for
/// precision). Returns None if the strike is more than 30% from spot.
pub fn ln_dist_1e12(spot: u64, strike: u64) -> Result<Option<u128>> {
    let (s, k) = (spot as u128, strike as u128);
    require!(s > 0 && k > 0, TripwireError::InvalidConfig);
    let diff = s.abs_diff(k);
    if diff.checked_mul(BPS).ok_or_else(ovf)? > s.checked_mul(3_000).ok_or_else(ovf)? {
        return Ok(None);
    }
    let y = diff.checked_mul(ONE12).ok_or_else(ovf)? / s.checked_add(k).ok_or_else(ovf)?;
    let y2 = y.checked_mul(y).ok_or_else(ovf)? / ONE12;
    let y3 = y2.checked_mul(y).ok_or_else(ovf)? / ONE12;
    let y5 = y3.checked_mul(y2).ok_or_else(ovf)? / ONE12;
    let sum = y
        .checked_add(y3 / 3)
        .and_then(|v| v.checked_add(y5 / 5))
        .and_then(|v| v.checked_mul(2))
        .ok_or_else(ovf)?;
    Ok(Some(sum))
}

/// sigma * sqrt(tau / year) in 1e6, floored at 1.
pub fn sigma_sqrt_tau_1e6(sigma_bps: u32, tau_secs: u64) -> Result<u128> {
    let sigma_fp = (sigma_bps as u128).checked_mul(100).ok_or_else(ovf)?;
    let sqrt_tau = isqrt((tau_secs as u128).checked_mul(ONE12).ok_or_else(ovf)? / YEAR_SECS);
    Ok((sigma_fp.checked_mul(sqrt_tau).ok_or_else(ovf)? / ONE).max(1))
}

/// Driftless one-touch probability p = 2*Phi(-x) in 1e6, table-interpolated (rounded up),
/// clamped to [P_MIN, P_MAX].
pub fn touch_prob_1e6(spot: u64, strike: u64, sigma_bps: u32, tau_secs: u64) -> Result<u64> {
    let ln = match ln_dist_1e12(spot, strike)? {
        None => return Ok(P_MIN),
        Some(v) => v,
    };
    let x = ln / sigma_sqrt_tau_1e6(sigma_bps, tau_secs)?; // 1e12 / 1e6 -> x in 1e6
    let i = x / 100_000;
    let p = if i >= 40 {
        PHI_TABLE[40] as u128
    } else {
        let i = i as usize;
        let frac = x % 100_000;
        let (hi, lo) = (PHI_TABLE[i] as u128, PHI_TABLE[i + 1] as u128);
        hi - (hi - lo) * frac / 100_000
    };
    Ok((p as u64).clamp(P_MIN, P_MAX))
}

/// Utilisation multiplier in bps. Reverts if the vault is empty or (locked + payout) would exceed
/// max_util_bps of the vault balance (checked exactly, before any rounding).
pub fn utilization_mult_bps(locked: u64, payout: u64, vault_balance: u64, max_util_bps: u16) -> Result<u128> {
    require!(vault_balance > 0, TripwireError::UtilizationCapExceeded);
    let used = (locked as u128).checked_add(payout as u128).ok_or_else(ovf)?.checked_mul(BPS).ok_or_else(ovf)?;
    let bal = vault_balance as u128;
    require!(
        used <= bal.checked_mul(max_util_bps as u128).ok_or_else(ovf)?,
        TripwireError::UtilizationCapExceeded
    );
    let util = used.div_ceil(bal);
    if util <= UTIL_KNEE_BPS {
        Ok(BPS)
    } else {
        Ok(BPS + (util - UTIL_KNEE_BPS) * MAX_MULT_EXTRA_BPS / UTIL_SPAN_BPS)
    }
}

/// premium = clamp(ceil(p * payout * mult / (1e6 * 1e4)), .., 95% of payout), at least 0.01 USDC.
pub fn premium(p_1e6: u64, payout: u64, mult_bps: u128) -> Result<u64> {
    let num = (p_1e6 as u128)
        .checked_mul(payout as u128)
        .and_then(|v| v.checked_mul(mult_bps))
        .ok_or_else(ovf)?;
    let raw = num.div_ceil(ONE * BPS);
    let cap = (payout as u128) * MAX_PREMIUM_BPS / BPS;
    let prem = raw.min(cap).max(MIN_PREMIUM as u128);
    u64::try_from(prem).map_err(|_| ovf())
}

/// fee = ceil(premium * fee_bps / 1e4).
pub fn fee(premium: u64, fee_bps: u16) -> Result<u64> {
    let v = (premium as u128).checked_mul(fee_bps as u128).ok_or_else(ovf)?.div_ceil(BPS);
    u64::try_from(v).map_err(|_| ovf())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Quote {
    pub p_1e6: u64,
    pub mult_bps: u128,
    pub premium: u64,
    pub fee: u64,
}

#[allow(clippy::too_many_arguments)]
pub fn quote(
    spot: u64,
    strike: u64,
    sigma_bps: u32,
    tau_secs: u64,
    payout: u64,
    locked: u64,
    vault_balance: u64,
    max_util_bps: u16,
    fee_bps: u16,
) -> Result<Quote> {
    let p_1e6 = touch_prob_1e6(spot, strike, sigma_bps, tau_secs)?;
    let mult_bps = utilization_mult_bps(locked, payout, vault_balance, max_util_bps)?;
    let premium = premium(p_1e6, payout, mult_bps)?;
    let fee = fee(premium, fee_bps)?;
    Ok(Quote { p_1e6, mult_bps, premium, fee })
}
