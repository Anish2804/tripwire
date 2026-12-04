//! Tripwire: fixed-payout touch protection on SOL/USD (devnet, test USDC, unaudited).
//! Compensates a wick-out with fixed USDC; does not stop liquidation on your perp venue.
//!
//! Phase 1 instructions: init_vault, fund_vault, withdraw_free, upsert_market, create_series,
//! set_paused. buy/trigger/claim/expire arrive in Phase 2.
#![allow(unexpected_cfgs)]
#![allow(clippy::result_large_err)]
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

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
pub struct AdminOnly<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [VAULT_SEED], bump = vault_state.bump,
        has_one = admin @ TripwireError::NotAdmin)]
    pub vault_state: Account<'info, VaultState>,
}

// ---------------------------------------------------------------- events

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
