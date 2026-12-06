//! Named program errors (SPEC "ON-CHAIN PROGRAM" + ADDENDUM A13). The app maps each to plain English.
use anchor_lang::prelude::*;

#[error_code]
pub enum TripwireError {
    #[msg("Oracle price is too old")]
    StaleOracle,
    #[msg("Oracle confidence interval is too wide")]
    OracleConfidenceTooWide,
    #[msg("Price account is for a different feed")]
    WrongFeed,
    #[msg("Price update is not fully verified")]
    NotFullyVerified,
    #[msg("Total cost exceeds your maximum")]
    SlippageExceeded,
    #[msg("Vault utilisation cap reached")]
    UtilizationCapExceeded,
    #[msg("Spot is within 0.5% of the strike")]
    TooCloseToStrike,
    #[msg("Spot is on the wrong side of the strike")]
    WrongSideOfStrike,
    #[msg("Less than 10 minutes to expiry")]
    TooLateToBuy,
    #[msg("Payout must be between 1 and 1,000 USDC")]
    PayoutOutOfRange,
    #[msg("Position is not active")]
    PositionNotActive,
    #[msg("Price did not touch the strike")]
    NotTouched,
    #[msg("Price update was published before the purchase")]
    ProofBeforePurchase,
    #[msg("Price update was published after expiry")]
    ProofAfterExpiry,
    #[msg("Trigger grace period has elapsed")]
    GraceElapsed,
    #[msg("Position has not been triggered")]
    NotTriggered,
    #[msg("Signer is not the position owner")]
    NotOwner,
    #[msg("Not enough free (unlocked) liquidity")]
    InsufficientFreeLiquidity,
    #[msg("Grace period has not elapsed yet")]
    GraceNotElapsed,
    #[msg("New purchases are paused")]
    Paused,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("Token delegation missing or wrong")]
    NoDelegation,
    #[msg("Rule has been revoked")]
    RuleRevoked,
    #[msg("Rule has already fired")]
    RuleFired,
    #[msg("Rule has expired")]
    RuleExpired,
    #[msg("Spot is not in the danger zone")]
    NotInDangerZone,
    #[msg("Strike is outside the rule bound")]
    StrikeOutsideBound,
    #[msg("Oracle publish time is in the future")]
    FutureOracleTimestamp,
    #[msg("Invalid configuration value")]
    InvalidConfig,
    #[msg("Signer is not the authorised agent")]
    UnauthorizedAgent,
    #[msg("Wrong token mint")]
    WrongMint,
    #[msg("Series expiry is too soon for this rule")]
    HorizonTooShort,
    #[msg("Account belongs to a different market")]
    MarketMismatch,
    #[msg("Series kind does not match")]
    KindMismatch,
    #[msg("Signer is not the admin")]
    NotAdmin,
    #[msg("Signer is not the admin or keeper")]
    NotAdminOrKeeper,
    #[msg("Oracle price must be positive")]
    NonPositivePrice,
    #[msg("Position belongs to a different series")]
    SeriesMismatch,
    #[msg("Buys must read the SOL/USD Pyth push-feed account")]
    WrongPriceAccount,
    #[msg("A market's Pyth feed id cannot change")]
    FeedIdImmutable,
    #[msg("The confidence limit cannot be tightened while positions are open")]
    ConfidenceTightenedWithOpenPositions,
    #[msg("Amount exceeds the collected fees")]
    InsufficientFees,
}
