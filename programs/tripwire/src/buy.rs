//! Shared buy path: every buy rule, pricing, transfers, lock and Position creation. Used by buy_shield
//! (buyer signs the transfer) and, from L1, by auto_buy (the Authority PDA signs as SPL delegate and the
//! Position owner is the rule owner, never the agent). Check order is the SPEC buy order; do not reorder.
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, TokenAccount, TransferChecked};
use pyth_solana_receiver_sdk::price_update::PriceUpdateV2;

use crate::errors::TripwireError;
use crate::state::*;
use crate::{math, oracle, ShieldBought, USDC_DECIMALS};

pub struct BuyAccounts<'a, 'info> {
    pub vault_state: &'a mut Account<'info, VaultState>,
    pub market: &'a Account<'info, Market>,
    pub series: &'a Account<'info, Series>,
    pub price_update: &'a Account<'info, PriceUpdateV2>,
    pub usdc_mint: &'a Account<'info, Mint>,
    /// Token account the cost is pulled from.
    pub payer_token: &'a Account<'info, TokenAccount>,
    pub vault_token: &'a Account<'info, TokenAccount>,
    pub fee_token: &'a Account<'info, TokenAccount>,
    /// Signs the transfers: the buyer, or the Authority PDA (with `authority_seeds`).
    pub transfer_authority: AccountInfo<'info>,
    pub authority_seeds: Option<&'a [&'a [&'a [u8]]]>,
    pub token_program: AccountInfo<'info>,
    pub position: &'a mut Account<'info, Position>,
    pub position_bump: u8,
}

pub struct BuyArgs {
    pub payout: u64,
    pub max_cost: u64,
    pub nonce: u64,
    pub owner: Pubkey,
}

pub fn execute_buy(a: BuyAccounts, args: BuyArgs, now: i64) -> Result<math::Quote> {
    let ovf = || error!(TripwireError::MathOverflow);
    require!(!a.vault_state.paused, TripwireError::Paused);
    let time_left = a.series.expiry_ts.checked_sub(now).ok_or(TripwireError::MathOverflow)?;
    require!(time_left >= MIN_TIME_TO_EXPIRY_SECS, TripwireError::TooLateToBuy);
    require!((MIN_PAYOUT..=MAX_PAYOUT).contains(&args.payout), TripwireError::PayoutOutOfRange);

    let px = oracle::read_fresh(a.price_update, a.market, now, a.vault_state.buy_max_age_secs)?;
    // Side and buffer (0.5%, wider for a price older than 30 s, D110), compared exactly in oracle units.
    let buffer = strike_buffer_bps(now.checked_sub(px.publish_time).ok_or_else(ovf)?);
    let (p, k) = oracle::common_scale(px.price, px.expo, a.series.strike)?;
    let p_bps = p.checked_mul(math::BPS).ok_or_else(ovf)?;
    match a.series.kind {
        Kind::Down => {
            require!(p > k, TripwireError::WrongSideOfStrike);
            let min = k.checked_mul(math::BPS.checked_add(buffer).ok_or_else(ovf)?).ok_or_else(ovf)?;
            require!(p_bps >= min, TripwireError::TooCloseToStrike);
        }
        Kind::Up => {
            require!(p < k, TripwireError::WrongSideOfStrike);
            let max = k.checked_mul(math::BPS.checked_sub(buffer).ok_or_else(ovf)?).ok_or_else(ovf)?;
            require!(p_bps <= max, TripwireError::TooCloseToStrike);
        }
    }

    let q = math::quote(
        px.usd_1e6,
        a.series.strike,
        a.market.sigma_bps,
        time_left as u64,
        args.payout,
        a.vault_state.locked_usdc,
        a.vault_token.amount, // balance BEFORE this buy
        a.vault_state.max_util_bps,
        a.vault_state.fee_bps,
    )?;
    let total = q.premium.checked_add(q.fee).ok_or_else(ovf)?;
    require!(total <= args.max_cost, TripwireError::SlippageExceeded);

    for (to, amount) in [(a.vault_token, q.premium), (a.fee_token, q.fee)] {
        let accounts = TransferChecked {
            from: a.payer_token.to_account_info(),
            mint: a.usdc_mint.to_account_info(),
            to: to.to_account_info(),
            authority: a.transfer_authority.clone(),
        };
        let cpi = match a.authority_seeds {
            Some(seeds) => CpiContext::new_with_signer(a.token_program.key(), accounts, seeds),
            None => CpiContext::new(a.token_program.key(), accounts),
        };
        token::transfer_checked(cpi, amount, USDC_DECIMALS)?;
    }

    let v = a.vault_state;
    v.locked_usdc = v.locked_usdc.checked_add(args.payout).ok_or_else(ovf)?;
    v.active_count = v.active_count.checked_add(1).ok_or_else(ovf)?;
    let pos = a.position;
    pos.owner = args.owner;
    pos.series = a.series.key();
    pos.nonce = args.nonce;
    pos.payout = args.payout;
    pos.premium_paid = q.premium;
    pos.fee_paid = q.fee;
    pos.purchase_ts = now;
    pos.status = PositionStatus::Active;
    pos.trigger_price = 0;
    pos.trigger_publish_ts = 0;
    pos.bump = a.position_bump;
    emit!(ShieldBought {
        position: pos.key(),
        owner: pos.owner,
        series: pos.series,
        payout: args.payout,
        premium: q.premium,
        fee: q.fee,
        p_1e6: q.p_1e6,
        spot_1e6: px.usd_1e6,
        oracle_publish_time: px.publish_time,
        purchase_ts: now,
    });
    Ok(q)
}
