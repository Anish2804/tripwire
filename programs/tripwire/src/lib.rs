//! Tripwire: fixed-payout touch protection on SOL/USD (devnet, test USDC, unaudited).
//! Compensates a wick-out with fixed USDC; does not stop liquidation on your perp venue.
//!
//! L0 instructions: init_vault, fund_vault, withdraw_free, upsert_market, create_series,
//! set_paused, buy_shield, trigger_position, claim_payout, expire_position.
//! L1 Autopilot: create_or_update_rule, revoke_rule, auto_buy.
#![allow(unexpected_cfgs)]
#![allow(clippy::result_large_err)]
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};
use pyth_solana_receiver_sdk::price_update::PriceUpdateV2;

pub mod buy;
pub mod errors;
pub mod math;
pub mod oracle;
pub mod state;

use errors::TripwireError;
use state::*;

declare_id!("TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif");

pub const USDC_DECIMALS: u8 = 6;

#[program]
pub mod tripwire {
    use super::*;

    /// Only the program's upgrade authority can initialise (prevents front-running the admin seat).
    pub fn init_vault(ctx: Context<InitVault>, keeper: Pubkey) -> Result<()> {
        require!(ctx.accounts.usdc_mint.decimals == USDC_DECIMALS, TripwireError::WrongMint);
        let v = &mut ctx.accounts.vault_state;
        v.admin = ctx.accounts.admin.key();
        v.keeper = keeper;
        v.usdc_mint = ctx.accounts.usdc_mint.key();
        v.vault_token = ctx.accounts.vault_token.key();
        v.fee_token = ctx.accounts.fee_token.key();
        v.locked_usdc = 0;
        v.active_count = 0;
        v.max_util_bps = DEFAULT_MAX_UTIL_BPS;
        v.fee_bps = DEFAULT_FEE_BPS;
        v.grace_secs = DEFAULT_GRACE_SECS;
        v.buy_max_age_secs = DEFAULT_BUY_MAX_AGE_SECS;
        v.paused = false;
        v.bump = ctx.bumps.vault_state;
        v.vault_token_bump = ctx.bumps.vault_token;
        v.fee_token_bump = ctx.bumps.fee_token;
        emit!(VaultInitialized {
            admin: v.admin,
            keeper,
            usdc_mint: v.usdc_mint,
            vault_token: v.vault_token,
            fee_token: v.fee_token,
        });
        Ok(())
    }

    pub fn fund_vault(ctx: Context<FundVault>, amount: u64) -> Result<()> {
        require!(amount > 0, TripwireError::InvalidConfig);
        token::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.admin_token.to_account_info(),
                    mint: ctx.accounts.usdc_mint.to_account_info(),
                    to: ctx.accounts.vault_token.to_account_info(),
                    authority: ctx.accounts.admin.to_account_info(),
                },
            ),
            amount,
            USDC_DECIMALS,
        )?;
        ctx.accounts.vault_token.reload()?;
        emit!(VaultFunded { amount, vault_balance: ctx.accounts.vault_token.amount });
        Ok(())
    }

    /// Admin can only move collateral that is not locked behind live positions (A5).
    pub fn withdraw_free(ctx: Context<WithdrawFree>, amount: u64) -> Result<()> {
        require!(amount > 0, TripwireError::InvalidConfig);
        let v = &ctx.accounts.vault_state;
        let free = ctx
            .accounts
            .vault_token
            .amount
            .checked_sub(v.locked_usdc)
            .ok_or(TripwireError::InsufficientFreeLiquidity)?;
        require!(amount <= free, TripwireError::InsufficientFreeLiquidity);
        let seeds: &[&[u8]] = &[VAULT_SEED, &[v.bump]];
        token::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.vault_token.to_account_info(),
                    mint: ctx.accounts.usdc_mint.to_account_info(),
                    to: ctx.accounts.admin_token.to_account_info(),
                    authority: ctx.accounts.vault_state.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            USDC_DECIMALS,
        )?;
        ctx.accounts.vault_token.reload()?;
        emit!(FreeWithdrawn { amount, vault_balance: ctx.accounts.vault_token.amount });
        Ok(())
    }

    pub fn upsert_market(
        ctx: Context<UpsertMarket>,
        symbol: String,
        pyth_feed_id: [u8; 32],
        sigma_bps: u32,
        max_conf_bps: u16,
    ) -> Result<()> {
        require!(!symbol.is_empty() && symbol.len() <= MAX_SYMBOL_LEN, TripwireError::InvalidConfig);
        require!((MIN_SIGMA_BPS..=MAX_SIGMA_BPS).contains(&sigma_bps), TripwireError::InvalidConfig);
        require!(max_conf_bps > 0 && max_conf_bps <= MAX_CONF_BPS_LIMIT, TripwireError::InvalidConfig);
        require!(pyth_feed_id != [0u8; 32], TripwireError::InvalidConfig);
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        // P2 (D110): on an existing market the admin cannot switch the feed, or tighten the confidence limit while
        // positions are open; either would let the admin block triggers. A new account has an all-zero feed id.
        if m.pyth_feed_id != [0u8; 32] {
            require!(m.pyth_feed_id == pyth_feed_id, TripwireError::FeedIdImmutable);
            require!(
                max_conf_bps >= m.max_conf_bps || ctx.accounts.vault_state.active_count == 0,
                TripwireError::ConfidenceTightenedWithOpenPositions
            );
        }
        m.symbol = symbol;
        m.pyth_feed_id = pyth_feed_id;
        m.sigma_bps = sigma_bps;
        m.max_conf_bps = max_conf_bps;
        m.last_sigma_ts = now;
        m.bump = ctx.bumps.market;
        emit!(MarketUpserted {
            market: m.key(),
            symbol: m.symbol.clone(),
            pyth_feed_id,
            sigma_bps,
            max_conf_bps,
        });
        Ok(())
    }

    pub fn create_series(
        ctx: Context<CreateSeries>,
        series_id: u64,
        kind: Kind,
        strike: u64,
        expiry_ts: i64,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(series_id == m.series_count, TripwireError::InvalidConfig);
        require!(strike > 0, TripwireError::InvalidConfig);
        require!(
            expiry_ts > now.checked_add(MIN_TIME_TO_EXPIRY_SECS).ok_or(TripwireError::MathOverflow)?,
            TripwireError::InvalidConfig
        );
        m.series_count = m.series_count.checked_add(1).ok_or(TripwireError::MathOverflow)?;
        let s = &mut ctx.accounts.series;
        s.market = m.key();
        s.series_id = series_id;
        s.kind = kind;
        s.strike = strike;
        s.created_ts = now;
        s.expiry_ts = expiry_ts;
        s.bump = ctx.bumps.series;
        emit!(SeriesCreated { market: s.market, series: s.key(), series_id, kind, strike, expiry_ts });
        Ok(())
    }

    /// Pause blocks only buys; trigger/claim/expire never check it.
    pub fn set_paused(ctx: Context<AdminOnly>, paused: bool) -> Result<()> {
        ctx.accounts.vault_state.paused = paused;
        emit!(PausedSet { paused });
        Ok(())
    }

    /// Admin: move collected fees out of fee_token (audit 2 #13). Fees are never part of the vault's collateral
    /// (locked_usdc and the solvency invariants only count vault_token), so this cannot touch money owed to buyers.
    pub fn withdraw_fees(ctx: Context<WithdrawFees>, amount: u64) -> Result<()> {
        require!(amount > 0, TripwireError::InvalidConfig);
        require!(amount <= ctx.accounts.fee_token.amount, TripwireError::InsufficientFees);
        let seeds: &[&[u8]] = &[VAULT_SEED, &[ctx.accounts.vault_state.bump]];
        token::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.fee_token.to_account_info(),
                    mint: ctx.accounts.usdc_mint.to_account_info(),
                    to: ctx.accounts.admin_token.to_account_info(),
                    authority: ctx.accounts.vault_state.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            USDC_DECIMALS,
        )?;
        ctx.accounts.fee_token.reload()?;
        emit!(FeesWithdrawn { amount, fee_balance: ctx.accounts.fee_token.amount });
        Ok(())
    }

    /// Admin: replace the keeper key (audit 2 #14), e.g. if it leaks. The keeper only creates ladder series;
    /// existing Autopilot rules keep the agent their owner named.
    pub fn set_keeper(ctx: Context<AdminOnly>, keeper: Pubkey) -> Result<()> {
        require!(keeper != Pubkey::default(), TripwireError::InvalidConfig);
        let old = ctx.accounts.vault_state.keeper;
        ctx.accounts.vault_state.keeper = keeper;
        emit!(KeeperSet { old, new: keeper });
        Ok(())
    }

    /// Buy fixed-payout touch protection. All SPEC buy rules are enforced in buy::execute_buy.
    pub fn buy_shield(mut ctx: Context<BuyShield>, payout: u64, max_cost: u64, nonce: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let position_bump = ctx.bumps.position;
        let a = &mut ctx.accounts;
        let owner = a.buyer.key();
        buy::execute_buy(
            buy::BuyAccounts {
                vault_state: &mut a.vault_state,
                market: &a.market,
                series: &a.series,
                price_update: &a.price_update,
                usdc_mint: &a.usdc_mint,
                payer_token: &a.buyer_token,
                vault_token: &a.vault_token,
                fee_token: &a.fee_token,
                transfer_authority: a.buyer.to_account_info(),
                authority_seeds: None,
                token_program: a.token_program.to_account_info(),
                position: &mut a.position,
                position_bump,
            },
            buy::BuyArgs { payout, max_cost, nonce, owner },
            now,
        )?;
        Ok(())
    }

    /// PERMISSIONLESS. Needs a Full-verified update with purchase_ts < publish_time <= expiry_ts
    /// showing the strike crossed. May be submitted until expiry_ts + grace. Never checks pause.
    pub fn trigger_position(ctx: Context<TriggerPosition>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let v = &ctx.accounts.vault_state;
        let series = &ctx.accounts.series;
        let pos = &ctx.accounts.position;
        require!(pos.status == PositionStatus::Active, TripwireError::PositionNotActive);
        let deadline = series.expiry_ts.checked_add(v.grace_secs as i64).ok_or(TripwireError::MathOverflow)?;
        require!(now <= deadline, TripwireError::GraceElapsed);
        let px = oracle::read_in_window(&ctx.accounts.price_update, &ctx.accounts.market, pos.purchase_ts, series.expiry_ts)?;
        let touched = match series.kind {
            Kind::Down => px.cmp_strike(series.strike)?.is_le(),
            Kind::Up => px.cmp_strike(series.strike)?.is_ge(),
        };
        require!(touched, TripwireError::NotTouched);

        let v = &mut ctx.accounts.vault_state;
        v.active_count = v.active_count.checked_sub(1).ok_or(TripwireError::MathOverflow)?;
        let pos = &mut ctx.accounts.position;
        pos.status = PositionStatus::Triggered;
        pos.trigger_price = px.usd_1e6;
        pos.trigger_publish_ts = px.publish_time;
        emit!(PositionTriggered {
            position: pos.key(),
            series: pos.series,
            price: px.price,
            conf: px.conf,
            expo: px.expo,
            publish_time: px.publish_time,
            purchase_ts: pos.purchase_ts,
            expiry_ts: ctx.accounts.series.expiry_ts,
        });
        Ok(())
    }

    /// Owner claims the fixed payout. Reads NO oracle account. Never checks pause.
    pub fn claim_payout(ctx: Context<ClaimPayout>) -> Result<()> {
        let pos = &ctx.accounts.position;
        require!(pos.status == PositionStatus::Triggered, TripwireError::NotTriggered);
        let payout = pos.payout;
        let bump = ctx.accounts.vault_state.bump;
        let seeds: &[&[u8]] = &[VAULT_SEED, &[bump]];
        token::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.vault_token.to_account_info(),
                    mint: ctx.accounts.usdc_mint.to_account_info(),
                    to: ctx.accounts.owner_token.to_account_info(),
                    authority: ctx.accounts.vault_state.to_account_info(),
                },
                &[seeds],
            ),
            payout,
            USDC_DECIMALS,
        )?;
        let v = &mut ctx.accounts.vault_state;
        v.locked_usdc = v.locked_usdc.checked_sub(payout).ok_or(TripwireError::MathOverflow)?;
        let pos = &mut ctx.accounts.position;
        pos.status = PositionStatus::Claimed;
        emit!(PayoutClaimed { position: pos.key(), owner: pos.owner, payout });
        Ok(())
    }

    /// PERMISSIONLESS. After expiry + grace an untouched position releases its locked collateral.
    pub fn expire_position(ctx: Context<ExpirePosition>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let pos = &ctx.accounts.position;
        require!(pos.status == PositionStatus::Active, TripwireError::PositionNotActive);
        let v = &ctx.accounts.vault_state;
        let deadline = ctx.accounts.series.expiry_ts.checked_add(v.grace_secs as i64).ok_or(TripwireError::MathOverflow)?;
        require!(now >= deadline, TripwireError::GraceNotElapsed);
        let payout = pos.payout;
        let v = &mut ctx.accounts.vault_state;
        v.locked_usdc = v.locked_usdc.checked_sub(payout).ok_or(TripwireError::MathOverflow)?;
        v.active_count = v.active_count.checked_sub(1).ok_or(TripwireError::MathOverflow)?;
        let pos = &mut ctx.accounts.position;
        pos.status = PositionStatus::Expired;
        emit!(PositionExpired { position: pos.key(), released: payout });
        Ok(())
    }
    /// L1: create or replace the caller's Autopilot rule (re-arms it: fired and revoked are cleared).
    /// The frontend bundles SPL ApproveChecked(amount = max_total_cost) to the Authority PDA in the same tx.
    #[allow(clippy::too_many_arguments)]
    pub fn create_or_update_rule(
        ctx: Context<CreateOrUpdateRule>,
        agent: Pubkey,
        perp_is_long: bool,
        liq_price: u64,
        trigger_distance_bps: u16,
        min_horizon_secs: u32,
        payout: u64,
        max_total_cost: u64,
        expiry_ts: i64,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let owner = ctx.accounts.owner.key();
        require!(liq_price > 0, TripwireError::InvalidConfig);
        require!((1..=MAX_TRIGGER_DISTANCE_BPS).contains(&trigger_distance_bps), TripwireError::InvalidConfig);
        require!(
            (MIN_TIME_TO_EXPIRY_SECS as u32..=MAX_MIN_HORIZON_SECS).contains(&min_horizon_secs),
            TripwireError::InvalidConfig
        );
        require!((MIN_PAYOUT..=MAX_PAYOUT).contains(&payout), TripwireError::PayoutOutOfRange);
        require!(max_total_cost > 0 && max_total_cost <= payout, TripwireError::InvalidConfig);
        require!(expiry_ts > now, TripwireError::RuleExpired);
        // I5: the agent can never be the owner, so it can never own a Position.
        require!(agent != owner && agent != Pubkey::default(), TripwireError::InvalidConfig);
        let r = &mut ctx.accounts.rule;
        r.owner = owner;
        r.agent = agent;
        r.market = ctx.accounts.market.key();
        r.perp_is_long = perp_is_long;
        r.liq_price = liq_price;
        r.trigger_distance_bps = trigger_distance_bps;
        r.min_horizon_secs = min_horizon_secs;
        r.payout = payout;
        r.max_total_cost = max_total_cost;
        r.expiry_ts = expiry_ts;
        r.fired = false;
        r.revoked = false;
        r.bump = ctx.bumps.rule;
        emit!(RuleArmed {
            rule: r.key(),
            owner,
            agent,
            perp_is_long,
            liq_price,
            trigger_distance_bps,
            min_horizon_secs,
            payout,
            max_total_cost,
            expiry_ts,
        });
        Ok(())
    }

    /// L1: owner disarms the rule. The frontend bundles SPL Revoke. Needs no keeper and no oracle.
    pub fn revoke_rule(ctx: Context<RevokeRule>) -> Result<()> {
        let r = &mut ctx.accounts.rule;
        r.revoked = true;
        emit!(RuleDisarmed { rule: r.key(), owner: r.owner });
        Ok(())
    }

    /// L1: the rule's agent buys protection for the rule owner, paid via the SPL delegation.
    /// Check order (SPEC "L1 AUTOPILOT"): agent; not revoked; not fired; not expired; market; kind;
    /// fresh oracle; danger zone; strike bound; horizon; delegation; then every buy_shield rule,
    /// cost <= max_total_cost and utilisation inside buy::execute_buy.
    pub fn auto_buy(mut ctx: Context<AutoBuy>, nonce: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let position_bump = ctx.bumps.position;
        let authority_bump = ctx.bumps.authority;
        let a = &mut ctx.accounts;
        let rule = (**a.rule).clone();
        require_keys_eq!(a.agent.key(), rule.agent, TripwireError::UnauthorizedAgent);
        require!(!rule.revoked, TripwireError::RuleRevoked);
        require!(!rule.fired, TripwireError::RuleFired);
        require!(now < rule.expiry_ts, TripwireError::RuleExpired);
        require_keys_eq!(a.series.market, rule.market, TripwireError::MarketMismatch);
        let want = if rule.perp_is_long { Kind::Down } else { Kind::Up };
        require!(a.series.kind == want, TripwireError::KindMismatch);

        let px = oracle::read_fresh(&a.price_update, &a.market, now, a.vault_state.buy_max_age_secs)?;
        let ovf = || error!(TripwireError::MathOverflow);
        let spot = (px.usd_1e6 as u128).checked_mul(math::BPS).ok_or_else(ovf)?;
        let d = rule.trigger_distance_bps as u128;
        let liq = rule.liq_price as u128;
        if rule.perp_is_long {
            // long: spot <= liq * (1 + d)
            require!(spot <= liq.checked_mul(math::BPS + d).ok_or_else(ovf)?, TripwireError::NotInDangerZone);
            require!(a.series.strike >= rule.liq_price, TripwireError::StrikeOutsideBound);
        } else {
            // short: spot >= liq * (1 - d)   (d <= 30%, so no underflow)
            require!(spot >= liq.checked_mul(math::BPS - d).ok_or_else(ovf)?, TripwireError::NotInDangerZone);
            require!(a.series.strike <= rule.liq_price, TripwireError::StrikeOutsideBound);
        }
        let min_expiry = now.checked_add(rule.min_horizon_secs as i64).ok_or_else(ovf)?;
        require!(a.series.expiry_ts >= min_expiry, TripwireError::HorizonTooShort);
        require!(
            a.owner_token.delegate == anchor_lang::solana_program::program_option::COption::Some(a.authority.key())
                && a.owner_token.delegated_amount >= rule.max_total_cost,
            TripwireError::NoDelegation
        );

        let bump = [authority_bump];
        let seeds: [&[u8]; 2] = [AUTHORITY_SEED, &bump];
        let signer: [&[&[u8]]; 1] = [&seeds];
        let q = buy::execute_buy(
            buy::BuyAccounts {
                vault_state: &mut a.vault_state,
                market: &a.market,
                series: &a.series,
                price_update: &a.price_update,
                usdc_mint: &a.usdc_mint,
                payer_token: &a.owner_token,
                vault_token: &a.vault_token,
                fee_token: &a.fee_token,
                transfer_authority: a.authority.to_account_info(),
                authority_seeds: Some(&signer),
                token_program: a.token_program.to_account_info(),
                position: &mut a.position,
                position_bump,
            },
            buy::BuyArgs { payout: rule.payout, max_cost: rule.max_total_cost, nonce, owner: rule.owner },
            now,
        )?;
        a.rule.fired = true;
        emit!(AutoBought {
            rule: a.rule.key(),
            owner: rule.owner,
            agent: rule.agent,
            position: a.position.key(),
            series: a.series.key(),
            spot_1e6: px.usd_1e6,
            total_cost: q.premium.checked_add(q.fee).ok_or_else(ovf)?,
        });
        Ok(())
    }
}

// ---------------------------------------------------------------- accounts

#[derive(Accounts)]
pub struct InitVault<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ TripwireError::NotAdmin)]
    pub program: Program<'info, crate::program::Tripwire>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ TripwireError::NotAdmin)]
    pub program_data: Account<'info, ProgramData>,
    pub usdc_mint: Account<'info, Mint>,
    #[account(init, payer = admin, space = 8 + VaultState::INIT_SPACE, seeds = [VAULT_SEED], bump)]
    pub vault_state: Account<'info, VaultState>,
    #[account(init, payer = admin, seeds = [VAULT_TOKEN_SEED], bump,
        token::mint = usdc_mint, token::authority = vault_state)]
    pub vault_token: Account<'info, TokenAccount>,
    #[account(init, payer = admin, seeds = [FEE_TOKEN_SEED], bump,
        token::mint = usdc_mint, token::authority = vault_state)]
    pub fee_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct FundVault<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [VAULT_SEED], bump = vault_state.bump,
        has_one = admin @ TripwireError::NotAdmin)]
    pub vault_state: Account<'info, VaultState>,
    #[account(address = vault_state.usdc_mint @ TripwireError::WrongMint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, address = vault_state.vault_token)]
    pub vault_token: Account<'info, TokenAccount>,
    #[account(mut,
        constraint = admin_token.mint == vault_state.usdc_mint @ TripwireError::WrongMint,
        constraint = admin_token.owner == admin.key() @ TripwireError::NotAdmin)]
    pub admin_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct WithdrawFree<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [VAULT_SEED], bump = vault_state.bump,
        has_one = admin @ TripwireError::NotAdmin)]
    pub vault_state: Account<'info, VaultState>,
    #[account(address = vault_state.usdc_mint @ TripwireError::WrongMint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, address = vault_state.vault_token)]
    pub vault_token: Account<'info, TokenAccount>,
    #[account(mut,
        constraint = admin_token.mint == vault_state.usdc_mint @ TripwireError::WrongMint,
        constraint = admin_token.owner == admin.key() @ TripwireError::NotAdmin)]
    pub admin_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(symbol: String)]
pub struct UpsertMarket<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [VAULT_SEED], bump = vault_state.bump,
        has_one = admin @ TripwireError::NotAdmin)]
    pub vault_state: Account<'info, VaultState>,
    #[account(init_if_needed, payer = admin, space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, symbol.as_bytes()], bump)]
    pub market: Account<'info, Market>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(series_id: u64)]
pub struct CreateSeries<'info> {
    #[account(mut,
        constraint = authority.key() == vault_state.admin || authority.key() == vault_state.keeper
            @ TripwireError::NotAdminOrKeeper)]
    pub authority: Signer<'info>,
    #[account(seeds = [VAULT_SEED], bump = vault_state.bump)]
    pub vault_state: Account<'info, VaultState>,
    #[account(mut, seeds = [MARKET_SEED, market.symbol.as_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(init, payer = authority, space = 8 + Series::INIT_SPACE,
        seeds = [SERIES_SEED, market.key().as_ref(), &series_id.to_le_bytes()], bump)]
    pub series: Account<'info, Series>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WithdrawFees<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [VAULT_SEED], bump = vault_state.bump,
        has_one = admin @ TripwireError::NotAdmin)]
    pub vault_state: Account<'info, VaultState>,
    #[account(address = vault_state.usdc_mint @ TripwireError::WrongMint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, address = vault_state.fee_token)]
    pub fee_token: Account<'info, TokenAccount>,
    #[account(mut,
        constraint = admin_token.mint == vault_state.usdc_mint @ TripwireError::WrongMint,
        constraint = admin_token.owner == admin.key() @ TripwireError::NotAdmin)]
    pub admin_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [VAULT_SEED], bump = vault_state.bump,
        has_one = admin @ TripwireError::NotAdmin)]
    pub vault_state: Account<'info, VaultState>,
}

#[derive(Accounts)]
#[instruction(payout: u64, max_cost: u64, nonce: u64)]
pub struct BuyShield<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(mut, seeds = [VAULT_SEED], bump = vault_state.bump)]
    pub vault_state: Box<Account<'info, VaultState>>,
    #[account(seeds = [MARKET_SEED, market.symbol.as_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(seeds = [SERIES_SEED, market.key().as_ref(), &series.series_id.to_le_bytes()], bump = series.bump,
        constraint = series.market == market.key() @ TripwireError::MarketMismatch)]
    pub series: Box<Account<'info, Series>>,
    /// Owner (Pyth receiver program) and discriminator enforced by Account<>; only the SOL/USD push feed (D110).
    #[account(address = SOL_USD_PUSH_FEED @ TripwireError::WrongPriceAccount)]
    pub price_update: Box<Account<'info, PriceUpdateV2>>,
    #[account(address = vault_state.usdc_mint @ TripwireError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut,
        constraint = buyer_token.mint == vault_state.usdc_mint @ TripwireError::WrongMint,
        constraint = buyer_token.owner == buyer.key() @ TripwireError::NotOwner)]
    pub buyer_token: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = vault_state.vault_token)]
    pub vault_token: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = vault_state.fee_token)]
    pub fee_token: Box<Account<'info, TokenAccount>>,
    #[account(init, payer = buyer, space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, series.key().as_ref(), buyer.key().as_ref(), &nonce.to_le_bytes()], bump)]
    pub position: Box<Account<'info, Position>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TriggerPosition<'info> {
    #[account(mut, seeds = [VAULT_SEED], bump = vault_state.bump)]
    pub vault_state: Box<Account<'info, VaultState>>,
    #[account(seeds = [MARKET_SEED, market.symbol.as_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(seeds = [SERIES_SEED, market.key().as_ref(), &series.series_id.to_le_bytes()], bump = series.bump,
        constraint = series.market == market.key() @ TripwireError::MarketMismatch)]
    pub series: Box<Account<'info, Series>>,
    #[account(mut,
        seeds = [POSITION_SEED, position.series.as_ref(), position.owner.as_ref(), &position.nonce.to_le_bytes()],
        bump = position.bump,
        constraint = position.series == series.key() @ TripwireError::SeriesMismatch)]
    pub position: Box<Account<'info, Position>>,
    /// Owner (Pyth receiver program) and discriminator enforced by Account<>.
    pub price_update: Box<Account<'info, PriceUpdateV2>>,
}

/// Deliberately contains NO oracle account.
#[derive(Accounts)]
pub struct ClaimPayout<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [VAULT_SEED], bump = vault_state.bump)]
    pub vault_state: Box<Account<'info, VaultState>>,
    #[account(mut,
        seeds = [POSITION_SEED, position.series.as_ref(), position.owner.as_ref(), &position.nonce.to_le_bytes()],
        bump = position.bump,
        has_one = owner @ TripwireError::NotOwner)]
    pub position: Box<Account<'info, Position>>,
    #[account(address = vault_state.usdc_mint @ TripwireError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, address = vault_state.vault_token)]
    pub vault_token: Box<Account<'info, TokenAccount>>,
    #[account(mut,
        constraint = owner_token.mint == vault_state.usdc_mint @ TripwireError::WrongMint,
        constraint = owner_token.owner == owner.key() @ TripwireError::NotOwner)]
    pub owner_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct ExpirePosition<'info> {
    #[account(mut, seeds = [VAULT_SEED], bump = vault_state.bump)]
    pub vault_state: Box<Account<'info, VaultState>>,
    #[account(seeds = [SERIES_SEED, series.market.as_ref(), &series.series_id.to_le_bytes()], bump = series.bump)]
    pub series: Box<Account<'info, Series>>,
    #[account(mut,
        seeds = [POSITION_SEED, position.series.as_ref(), position.owner.as_ref(), &position.nonce.to_le_bytes()],
        bump = position.bump,
        constraint = position.series == series.key() @ TripwireError::SeriesMismatch)]
    pub position: Box<Account<'info, Position>>,
}

// ---------------------------------------------------------------- events

#[event]
pub struct ShieldBought {
    pub position: Pubkey,
    pub owner: Pubkey,
    pub series: Pubkey,
    pub payout: u64,
    pub premium: u64,
    pub fee: u64,
    pub p_1e6: u64,
    pub spot_1e6: u64,
    pub oracle_publish_time: i64,
    pub purchase_ts: i64,
}

#[event]
pub struct PositionTriggered {
    pub position: Pubkey,
    pub series: Pubkey,
    pub price: i64,
    pub conf: u64,
    pub expo: i32,
    pub publish_time: i64,
    pub purchase_ts: i64,
    pub expiry_ts: i64,
}

#[event]
pub struct PayoutClaimed {
    pub position: Pubkey,
    pub owner: Pubkey,
    pub payout: u64,
}

#[event]
pub struct PositionExpired {
    pub position: Pubkey,
    pub released: u64,
}

#[event]
pub struct VaultInitialized {
    pub admin: Pubkey,
    pub keeper: Pubkey,
    pub usdc_mint: Pubkey,
    pub vault_token: Pubkey,
    pub fee_token: Pubkey,
}

#[event]
pub struct VaultFunded {
    pub amount: u64,
    pub vault_balance: u64,
}

#[event]
pub struct FreeWithdrawn {
    pub amount: u64,
    pub vault_balance: u64,
}

#[event]
pub struct MarketUpserted {
    pub market: Pubkey,
    pub symbol: String,
    pub pyth_feed_id: [u8; 32],
    pub sigma_bps: u32,
    pub max_conf_bps: u16,
}

#[event]
pub struct SeriesCreated {
    pub market: Pubkey,
    pub series: Pubkey,
    pub series_id: u64,
    pub kind: Kind,
    pub strike: u64,
    pub expiry_ts: i64,
}

#[event]
pub struct PausedSet {
    pub paused: bool,
}

#[event]
pub struct FeesWithdrawn {
    pub amount: u64,
    pub fee_balance: u64,
}

#[event]
pub struct KeeperSet {
    pub old: Pubkey,
    pub new: Pubkey,
}

#[derive(Accounts)]
pub struct CreateOrUpdateRule<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [MARKET_SEED, market.symbol.as_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(init_if_needed, payer = owner, space = 8 + Rule::INIT_SPACE,
        seeds = [RULE_SEED, owner.key().as_ref()], bump)]
    pub rule: Box<Account<'info, Rule>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RevokeRule<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [RULE_SEED, owner.key().as_ref()], bump = rule.bump,
        has_one = owner @ TripwireError::NotOwner)]
    pub rule: Box<Account<'info, Rule>>,
}

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct AutoBuy<'info> {
    /// Pays the Position rent (SOL). Never pays or receives USDC (I5).
    #[account(mut)]
    pub agent: Signer<'info>,
    #[account(mut, seeds = [VAULT_SEED], bump = vault_state.bump)]
    pub vault_state: Box<Account<'info, VaultState>>,
    #[account(mut, seeds = [RULE_SEED, rule.owner.as_ref()], bump = rule.bump)]
    pub rule: Box<Account<'info, Rule>>,
    #[account(seeds = [MARKET_SEED, market.symbol.as_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(seeds = [SERIES_SEED, market.key().as_ref(), &series.series_id.to_le_bytes()], bump = series.bump,
        constraint = series.market == market.key() @ TripwireError::MarketMismatch)]
    pub series: Box<Account<'info, Series>>,
    /// Owner (Pyth receiver program) and discriminator enforced by Account<>; only the SOL/USD push feed (D110).
    #[account(address = SOL_USD_PUSH_FEED @ TripwireError::WrongPriceAccount)]
    pub price_update: Box<Account<'info, PriceUpdateV2>>,
    #[account(address = vault_state.usdc_mint @ TripwireError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// The rule owner's token account; the cost is pulled from it via the delegation.
    #[account(mut,
        constraint = owner_token.mint == vault_state.usdc_mint @ TripwireError::WrongMint,
        constraint = owner_token.owner == rule.owner @ TripwireError::NotOwner)]
    pub owner_token: Box<Account<'info, TokenAccount>>,
    /// CHECK: data-less PDA ["authority"], the SPL delegate. Only this program can sign for it.
    #[account(seeds = [AUTHORITY_SEED], bump)]
    pub authority: UncheckedAccount<'info>,
    #[account(mut, address = vault_state.vault_token)]
    pub vault_token: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = vault_state.fee_token)]
    pub fee_token: Box<Account<'info, TokenAccount>>,
    /// Position owner is forced to rule.owner (never the agent).
    #[account(init, payer = agent, space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, series.key().as_ref(), rule.owner.as_ref(), &nonce.to_le_bytes()], bump)]
    pub position: Box<Account<'info, Position>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[event]
pub struct RuleArmed {
    pub rule: Pubkey,
    pub owner: Pubkey,
    pub agent: Pubkey,
    pub perp_is_long: bool,
    pub liq_price: u64,
    pub trigger_distance_bps: u16,
    pub min_horizon_secs: u32,
    pub payout: u64,
    pub max_total_cost: u64,
    pub expiry_ts: i64,
}

#[event]
pub struct RuleDisarmed {
    pub rule: Pubkey,
    pub owner: Pubkey,
}

#[event]
pub struct AutoBought {
    pub rule: Pubkey,
    pub owner: Pubkey,
    pub agent: Pubkey,
    pub position: Pubkey,
    pub series: Pubkey,
    pub spot_1e6: u64,
    pub total_cost: u64,
}
