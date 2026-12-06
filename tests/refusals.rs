//! SPEC "TESTS AND PROOF" 1-20 + ADDENDUM A14 29-31 (32 is in admin.rs), against the real
//! compiled program in LiteSVM. Price accounts are FORGED test fixtures owned by the Pyth
//! receiver program. Invariants I1-I4 are asserted after every step.
use anchor_lang::prelude::Pubkey;
use pyth_solana_receiver_sdk::price_update::VerificationLevel;
use tripwire::state::*;
use tripwire_tests::harness::*;

const SPOT: u64 = 100_000_000; // $100.000000
const DOWN_K: u64 = 95_000_000; // 5% below
const UP_K: u64 = 105_000_000; // 5% above
const DAY: i64 = 86_400;
const GRACE: i64 = 3_600;
const BIG: u64 = u64::MAX;

struct T {
    h: Harness,
    buyer: Kp,
    buyer_token: Pubkey,
    admin_token: Pubkey,
    down: Pubkey,
    up: Pubkey,
    expiry: i64,
}

/// Vault funded with `fund` test USDC, SOL/USD market (sigma 80%), a Down $95 and an Up $105
/// series expiring in 24h, and a buyer holding 2,000 test USDC.
fn setup(fund: u64) -> T {
    let mut h = Harness::new();
    let admin_token = h.setup_vault(fund);
    let expiry = START_TS + DAY;
    let down = h.series(Kind::Down, DOWN_K, expiry);
    let up = h.series(Kind::Up, UP_K, expiry);
    let (buyer, buyer_token) = h.user(2_000 * USDC);
    h.assert_invariants();
    T { h, buyer, buyer_token, admin_token, down, up, expiry }
}

impl T {
    fn fresh(&mut self, usd: u64) -> Pubkey {
        let now = self.h.now();
        self.h.sol_price(usd, now - 1)
    }
    fn buy(&mut self, series: Pubkey, price: Pubkey, payout: u64, nonce: u64) -> TxResult {
        let (b, t) = (self.buyer.insecure_clone(), self.buyer_token);
        let r = self.h.buy(&b, &t, &series, &price, payout, BIG, nonce);
        self.h.assert_invariants();
        r
    }
    /// Buy a 100 USDC shield on `series` at spot $100 now; returns the position PDA.
    fn bought(&mut self, series: Pubkey, nonce: u64) -> Pubkey {
        let p = self.fresh(SPOT);
        self.buy(series, p, 100 * USDC, nonce).expect("buy");
        position_pda(&series, &self.buyer.pubkey(), nonce)
    }
    fn trigger(&mut self, series: Pubkey, pos: Pubkey, price: Pubkey) -> TxResult {
        let r = self.h.trigger(&series, &pos, &price);
        self.h.assert_invariants();
        r
    }
    fn claim(&mut self, pos: Pubkey) -> TxResult {
        let (b, t) = (self.buyer.insecure_clone(), self.buyer_token);
        let r = self.h.claim(&b, &pos, &t);
        self.h.assert_invariants();
        r
    }
    fn expire(&mut self, series: Pubkey, pos: Pubkey) -> TxResult {
        let r = self.h.expire(&series, &pos);
        self.h.assert_invariants();
        r
    }
}

// =========================================================== buy refusals

#[test]
fn t01_stale_oracle_refused() {
    let mut t = setup(10_000 * USDC);
    let now = t.h.now();
    let stale = t.h.sol_price(SPOT, now - 61); // buy_max_age_secs = 60
    expect_err(t.buy(t.down, stale, 100 * USDC, 0), "StaleOracle");
    let edge = t.h.sol_price(SPOT, now - 60);
    t.buy(t.down, edge, 100 * USDC, 0).expect("exactly 60 s old is accepted");
}

#[test]
fn future_oracle_timestamp_refused() {
    let mut t = setup(10_000 * USDC);
    let now = t.h.now();
    let fut = t.h.sol_price(SPOT, now + 6);
    expect_err(t.buy(t.down, fut, 100 * USDC, 0), "FutureOracleTimestamp");
    let edge = t.h.sol_price(SPOT, now + 5);
    t.buy(t.down, edge, 100 * USDC, 0).expect("+5 s skew accepted");
}

#[test]
fn t02_wide_confidence_refused_on_buy_and_trigger() {
    let mut t = setup(10_000 * USDC);
    let now = t.h.now();
    let price = (SPOT as i64) * 100; // expo -8
    let wide = t.h.forge_price(pyth_solana_receiver_sdk::ID, VerificationLevel::Full, SOL_USD_FEED, price, price as u64 / 100 + 1, -8, now - 1);
    expect_err(t.buy(t.down, wide, 100 * USDC, 0), "OracleConfidenceTooWide");
    let edge = t.h.forge_price(pyth_solana_receiver_sdk::ID, VerificationLevel::Full, SOL_USD_FEED, price, price as u64 / 100, -8, now - 1);
    t.buy(t.down, edge, 100 * USDC, 0).expect("conf exactly 1% accepted");

    let pos = position_pda(&t.down, &t.buyer.pubkey(), 0);
    t.h.warp(60);
    let touch = (DOWN_K as i64) * 100;
    let wide_touch = t.h.forge_price(pyth_solana_receiver_sdk::ID, VerificationLevel::Full, SOL_USD_FEED, touch, touch as u64 / 100 + 1, -8, t.h.now() - 1);
    expect_err(t.trigger(t.down, pos, wide_touch), "OracleConfidenceTooWide");
}

#[test]
fn t03_slippage_refused_and_onchain_quote_matches_math() {
    let mut t = setup(10_000 * USDC);
    let price = t.fresh(SPOT);
    let v = t.h.vault();
    let q = tripwire::math::quote(SPOT, DOWN_K, 8_000, (t.expiry - t.h.now()) as u64, 100 * USDC, v.locked_usdc, t.h.balance(&vault_token_pda()), v.max_util_bps, v.fee_bps).unwrap();
    let total = q.premium + q.fee;
    println!("quote: p={} premium={} fee={} total={}", q.p_1e6, q.premium, q.fee, total);
    let (b, bt) = (t.buyer.insecure_clone(), t.buyer_token);
    expect_err(t.h.buy(&b, &bt, &t.down, &price, 100 * USDC, total - 1, 0), "SlippageExceeded");
    let before = t.h.balance(&bt);
    t.h.buy(&b, &bt, &t.down, &price, 100 * USDC, total, 0).expect("max_cost == total accepted");
    t.h.assert_invariants();
    let pos = t.h.position(&position_pda(&t.down, &b.pubkey(), 0));
    assert_eq!((pos.premium_paid, pos.fee_paid), (q.premium, q.fee));
    assert_eq!(before - t.h.balance(&bt), total);
    assert_eq!(pos.purchase_ts, t.h.now());
    assert_eq!(pos.status, PositionStatus::Active);
}

#[test]
fn t04_utilisation_cap_refused() {
    let mut t = setup(1_000 * USDC);
    let p = t.fresh(SPOT);
    expect_err(t.buy(t.down, p, 801 * USDC, 0), "UtilizationCapExceeded");
    t.buy(t.down, p, 800 * USDC, 0).expect("exactly 80% accepted");
    assert!(t.h.vault().locked_usdc * 10 <= t.h.balance(&vault_token_pda()) * 8);
}

#[test]
fn t04b_empty_vault_refused() {
    let mut t = setup(0);
    let p = t.fresh(SPOT);
    expect_err(t.buy(t.down, p, USDC, 0), "UtilizationCapExceeded");
}

#[test]
fn t05_buffer_and_wrong_side_refused() {
    let mut t = setup(10_000 * USDC);
    // Down $95: spot must be >= $95.475
    let p = t.fresh(95_474_999);
    expect_err(t.buy(t.down, p, 10 * USDC, 0), "TooCloseToStrike");
    let p = t.fresh(DOWN_K);
    expect_err(t.buy(t.down, p, 10 * USDC, 0), "WrongSideOfStrike");
    let p = t.fresh(90_000_000);
    expect_err(t.buy(t.down, p, 10 * USDC, 0), "WrongSideOfStrike");
    let p = t.fresh(95_475_000);
    t.buy(t.down, p, 10 * USDC, 0).expect("exactly 0.5% above accepted");
    // Up $105: spot must be <= $104.475
    let p = t.fresh(104_475_001);
    expect_err(t.buy(t.up, p, 10 * USDC, 1), "TooCloseToStrike");
    let p = t.fresh(UP_K);
    expect_err(t.buy(t.up, p, 10 * USDC, 1), "WrongSideOfStrike");
    let p = t.fresh(104_475_000);
    t.buy(t.up, p, 10 * USDC, 1).expect("exactly 0.5% below accepted");
}

#[test]
fn p1_buy_reads_only_the_push_feed() {
    // D110: a Full-verified SOL/USD update at any other address (e.g. an older Hermes update the buyer posted) is refused.
    let mut t = setup(10_000 * USDC);
    let other = t.fresh(SPOT);
    let (b, m) = (t.buyer.insecure_clone(), market_pda("SOL/USD"));
    let ix = t.h.ix_buy(&b.pubkey(), &t.buyer_token, &m, &t.down, &other, &t.h.usdc_mint, 10 * USDC, BIG, 0);
    expect_err(t.h.send(&[ix], &b, &[]), "WrongPriceAccount");
    let pinned = t.h.pin(&other);
    let ix = t.h.ix_buy(&b.pubkey(), &t.buyer_token, &m, &t.down, &pinned, &t.h.usdc_mint, 10 * USDC, BIG, 0);
    t.h.send(&[ix], &b, &[]).expect("same price on the push-feed account is accepted");
    // triggers still accept any Full-verified update in the window
    let pos = position_pda(&t.down, &b.pubkey(), 0);
    t.h.positions.push(pos);
    t.h.warp(10);
    let wick = t.h.sol_price(DOWN_K, t.h.now());
    t.trigger(t.down, pos, wick).expect("trigger with a non-push-feed account");
}

#[test]
fn p1_buffer_widens_with_price_age() {
    // D110: 0.5% up to 30 s old, then +0.02% per second: 31 s -> 0.52%, 60 s -> 1.1%.
    let mut t = setup(10_000 * USDC);
    let now = t.h.now();
    let mut nonce = 0;
    for (spot, age, kind_down, ok) in [
        (95_475_000u64, 30i64, true, true),   // Down $95 at 0.5%
        (95_475_000, 31, true, false),        // needs $95.494 at 31 s
        (95_494_000, 31, true, true),
        (96_044_999, 60, true, false),        // needs $96.045 at 60 s
        (96_045_000, 60, true, true),
        (103_845_001, 60, false, false),      // Up $105 at 60 s: spot <= $103.845
        (103_845_000, 60, false, true),
    ] {
        let p = t.h.sol_price(spot, now - age);
        let series = if kind_down { t.down } else { t.up };
        let r = t.buy(series, p, 10 * USDC, nonce);
        if ok { r.unwrap_or_else(|e| panic!("spot {spot} age {age}: {e:?}")); } else { expect_err(r, "TooCloseToStrike"); }
        nonce += 1;
    }
}

#[test]
fn too_late_to_buy_and_payout_range() {
    let mut t = setup(10_000 * USDC);
    let p = t.fresh(SPOT);
    expect_err(t.buy(t.down, p, USDC - 1, 0), "PayoutOutOfRange");
    expect_err(t.buy(t.down, p, 1_000 * USDC + 1, 0), "PayoutOutOfRange");
    t.h.set_time(t.expiry - 599);
    let p = t.fresh(SPOT);
    expect_err(t.buy(t.down, p, USDC, 0), "TooLateToBuy");
    t.h.set_time(t.expiry - 600);
    let p = t.fresh(SPOT);
    t.buy(t.down, p, 1_000 * USDC, 0).expect("10 min before expiry, max payout accepted");
}

// =========================================================== trigger refusals

#[test]
fn t06_proof_published_before_purchase_refused() {
    // A1 retroactive proof: the wick happened before the buy.
    let mut t = setup(10_000 * USDC);
    let bought_at = t.h.now();
    let pos = t.bought(t.down, 0);
    t.h.warp(300);
    for pt in [bought_at - 120, bought_at] {
        let wick = t.h.sol_price(94_000_000, pt);
        expect_err(t.trigger(t.down, pos, wick), "ProofBeforePurchase");
    }
    let wick = t.h.sol_price(94_000_000, bought_at + 1);
    t.trigger(t.down, pos, wick).expect("published 1 s after purchase is accepted");
}

#[test]
fn t07_proof_published_after_expiry_refused() {
    let mut t = setup(10_000 * USDC);
    let pos = t.bought(t.down, 0);
    t.h.set_time(t.expiry + 10);
    let late = t.h.sol_price(94_000_000, t.expiry + 1);
    expect_err(t.trigger(t.down, pos, late), "ProofAfterExpiry");
    let edge = t.h.sol_price(94_000_000, t.expiry);
    t.trigger(t.down, pos, edge).expect("publish_time == expiry_ts accepted");
}

#[test]
fn t08_trigger_without_crossing_refused() {
    let mut t = setup(10_000 * USDC);
    let pd = t.bought(t.down, 0);
    let pu = t.bought(t.up, 1);
    t.h.warp(60);
    let now = t.h.now();
    let near_down = t.h.sol_price(DOWN_K + 1, now);
    expect_err(t.trigger(t.down, pd, near_down), "NotTouched");
    let near_up = t.h.sol_price(UP_K - 1, now);
    expect_err(t.trigger(t.up, pu, near_up), "NotTouched");
    // exact touch (<= / >=) counts
    let at_down = t.h.sol_price(DOWN_K, now);
    t.trigger(t.down, pd, at_down).expect("price == strike triggers Down");
    let at_up = t.h.sol_price(UP_K, now);
    t.trigger(t.up, pu, at_up).expect("price == strike triggers Up");
    let p = t.h.position(&pd);
    assert_eq!((p.status, p.trigger_price, p.trigger_publish_ts), (PositionStatus::Triggered, DOWN_K, now));
}

#[test]
fn t09_double_trigger_refused() {
    let mut t = setup(10_000 * USDC);
    let pos = t.bought(t.down, 0);
    t.h.warp(60);
    let w = t.h.sol_price(94_000_000, t.h.now());
    t.trigger(t.down, pos, w).expect("first trigger");
    let w2 = t.h.sol_price(93_000_000, t.h.now());
    expect_err(t.trigger(t.down, pos, w2), "PositionNotActive");
}

#[test]
fn t14_wrong_feed_refused() {
    let mut t = setup(10_000 * USDC);
    let now = t.h.now();
    let btc = t.h.forge_price(pyth_solana_receiver_sdk::ID, VerificationLevel::Full, [7u8; 32], 10_000_000_000, 1_000, -8, now - 1);
    expect_err(t.buy(t.down, btc, 10 * USDC, 0), "WrongFeed");
    let pos = t.bought(t.down, 0);
    t.h.warp(60);
    let btc_wick = t.h.forge_price(pyth_solana_receiver_sdk::ID, VerificationLevel::Full, [7u8; 32], 1_000_000, 10, -8, t.h.now());
    expect_err(t.trigger(t.down, pos, btc_wick), "WrongFeed");
}

#[test]
fn t15_fake_price_account_refused() {
    let mut t = setup(10_000 * USDC);
    let now = t.h.now();
    let price = (SPOT as i64) * 100;
    let fake_owner = t.h.forge_price(Pubkey::new_unique(), VerificationLevel::Full, SOL_USD_FEED, price, 1_000, -8, now - 1);
    expect_err(t.buy(t.down, fake_owner, 10 * USDC, 0), "AccountOwnedByWrongProgram");
    let partial = t.h.forge_price(pyth_solana_receiver_sdk::ID, VerificationLevel::Partial { num_signatures: 13 }, SOL_USD_FEED, price, 1_000, -8, now - 1);
    expect_err(t.buy(t.down, partial, 10 * USDC, 0), "NotFullyVerified");

    let pos = t.bought(t.down, 0);
    t.h.warp(60);
    let wick = 9_000_000_000i64;
    let fake = t.h.forge_price(tripwire::ID, VerificationLevel::Full, SOL_USD_FEED, wick, 1_000, -8, t.h.now());
    expect_err(t.trigger(t.down, pos, fake), "AccountOwnedByWrongProgram");
    let partial = t.h.forge_price(pyth_solana_receiver_sdk::ID, VerificationLevel::Partial { num_signatures: 13 }, SOL_USD_FEED, wick, 1_000, -8, t.h.now());
    expect_err(t.trigger(t.down, pos, partial), "NotFullyVerified");
}

#[test]
fn t16_trigger_after_grace_refused() {
    let mut t = setup(10_000 * USDC);
    let pos = t.bought(t.down, 0);
    let in_window = t.h.sol_price(94_000_000, t.expiry - 100);
    t.h.set_time(t.expiry + GRACE + 1);
    expect_err(t.trigger(t.down, pos, in_window), "GraceElapsed");
    t.h.set_time(t.expiry + GRACE);
    t.trigger(t.down, pos, in_window).expect("exactly expiry + grace accepted");
}

// =========================================================== claim / expire refusals

#[test]
fn t10_t11_claim_before_trigger_and_double_claim_refused() {
    let mut t = setup(10_000 * USDC);
    let pos = t.bought(t.down, 0);
    expect_err(t.claim(pos), "NotTriggered");
    t.h.warp(60);
    let w = t.h.sol_price(94_000_000, t.h.now());
    t.trigger(t.down, pos, w).unwrap();
    t.claim(pos).expect("first claim");
    t.h.svm.expire_blockhash();
    expect_err(t.claim(pos), "NotTriggered");
    assert_eq!(t.h.position(&pos).status, PositionStatus::Claimed);
}

#[test]
fn claim_by_non_owner_refused() {
    let mut t = setup(10_000 * USDC);
    let pos = t.bought(t.down, 0);
    t.h.warp(60);
    let w = t.h.sol_price(94_000_000, t.h.now());
    t.trigger(t.down, pos, w).unwrap();
    let (thief, thief_token) = t.h.user(0);
    expect_err(t.h.claim(&thief, &pos, &thief_token), "NotOwner");
    t.h.assert_invariants();
}

#[test]
fn t12_admin_withdraw_below_locked_refused() {
    let mut t = setup(1_000 * USDC);
    let p = t.fresh(SPOT);
    t.buy(t.down, p, 500 * USDC, 0).unwrap();
    let free = t.h.balance(&vault_token_pda()) - t.h.vault().locked_usdc;
    let at = t.admin_token;
    expect_err(t.h.withdraw(&at, free + 1), "InsufficientFreeLiquidity");
    t.h.withdraw(&at, free).expect("withdraw exactly the free amount");
    t.h.assert_invariants();
    assert_eq!(t.h.balance(&vault_token_pda()), 500 * USDC);
    expect_err(t.h.withdraw(&at, 1), "InsufficientFreeLiquidity");
}

#[test]
fn t13_expire_before_grace_refused() {
    let mut t = setup(10_000 * USDC);
    let pos = t.bought(t.down, 0);
    for ts in [t.expiry - 1, t.expiry, t.expiry + GRACE - 1] {
        t.h.set_time(ts);
        t.h.svm.expire_blockhash();
        expect_err(t.expire(t.down, pos), "GraceNotElapsed");
    }
}

// =========================================================== must be ALLOWED

#[test]
fn t17_claim_reads_zero_oracle_accounts() {
    let mut t = setup(10_000 * USDC);
    let pos = t.bought(t.down, 0);
    t.h.warp(60);
    let w = t.h.sol_price(94_000_000, t.h.now());
    t.trigger(t.down, pos, w).unwrap();
    let ix = t.h.ix_claim(&t.buyer.pubkey(), &pos, &t.buyer_token, &t.h.usdc_mint);
    for meta in &ix.accounts {
        let owner = t.h.svm.get_account(&meta.pubkey).map(|a| a.owner);
        assert_ne!(owner, Some(pyth_solana_receiver_sdk::ID), "claim must not touch a price account");
    }
    assert_eq!(ix.accounts.len(), 7);
    let before = t.h.balance(&t.buyer_token);
    t.claim(pos).expect("claim");
    assert_eq!(t.h.balance(&t.buyer_token) - before, 100 * USDC);
    assert_eq!(t.h.vault().locked_usdc, 0);
}

#[test]
fn t18_late_proof_after_expiry_inside_grace() {
    let mut t = setup(10_000 * USDC);
    let pos = t.bought(t.down, 0);
    let wick = t.h.sol_price(94_000_000, t.expiry - 30); // touch 30 s before expiry
    t.h.set_time(t.expiry + GRACE / 2); // keeper was down; proof submitted 30 min after expiry
    t.trigger(t.down, pos, wick).expect("late proof inside grace");
    t.claim(pos).expect("claim after late proof");
}

#[test]
fn t19_expire_releases_locked_collateral() {
    let mut t = setup(1_000 * USDC);
    let pos = t.bought(t.down, 0);
    let vault_before = t.h.balance(&vault_token_pda());
    assert_eq!(t.h.vault().locked_usdc, 100 * USDC);
    t.h.set_time(t.expiry + GRACE);
    t.expire(t.down, pos).expect("expire at expiry + grace");
    let v = t.h.vault();
    assert_eq!((v.locked_usdc, v.active_count), (0, 0));
    assert_eq!(t.h.position(&pos).status, PositionStatus::Expired);
    assert_eq!(t.h.balance(&vault_token_pda()), vault_before, "untouched: vault keeps the premium");
    t.h.svm.expire_blockhash();
    expect_err(t.expire(t.down, pos), "PositionNotActive");
    let w = t.h.sol_price(94_000_000, t.expiry - 1);
    expect_err(t.trigger(t.down, pos, w), "PositionNotActive");
    let at = t.admin_token;
    t.h.withdraw(&at, vault_before).expect("all collateral free again");
    t.h.assert_invariants();
}

#[test]
fn t20_pause_blocks_buy_only() {
    let mut t = setup(10_000 * USDC);
    let p1 = t.bought(t.down, 0);
    let p2 = t.bought(t.down, 1);
    let admin = t.h.admin.insecure_clone();
    let ix = t.h.ix_set_paused(&admin.pubkey(), true);
    t.h.send(&[ix], &admin, &[]).unwrap();
    let p = t.fresh(SPOT);
    expect_err(t.buy(t.down, p, 10 * USDC, 2), "Paused");
    t.h.warp(60);
    let w = t.h.sol_price(94_000_000, t.h.now());
    t.trigger(t.down, p1, w).expect("trigger while paused");
    t.claim(p1).expect("claim while paused");
    t.h.set_time(t.expiry + GRACE);
    t.expire(t.down, p2).expect("expire while paused");
}

// =========================================================== A14 29-31

#[test]
fn t29_wrong_mint_refused_on_buy() {
    let mut t = setup(10_000 * USDC);
    let fake_mint = t.h.create_mint(6);
    let fake_token = t.h.token_account(&fake_mint, &t.buyer.pubkey(), 1_000 * USDC);
    let p = t.fresh(SPOT);
    let p = t.h.pin(&p);
    let m = market_pda("SOL/USD");
    let b = t.buyer.insecure_clone();
    let ix = t.h.ix_buy(&b.pubkey(), &fake_token, &m, &t.down, &p, &t.h.usdc_mint, 10 * USDC, BIG, 0);
    expect_err(t.h.send(&[ix], &b, &[]), "WrongMint");
    let ix = t.h.ix_buy(&b.pubkey(), &fake_token, &m, &t.down, &p, &fake_mint, 10 * USDC, BIG, 0);
    expect_err(t.h.send(&[ix], &b, &[]), "WrongMint");
    t.h.assert_invariants();
}

#[test]
fn t30_wrong_claim_destination_refused() {
    let mut t = setup(10_000 * USDC);
    let pos = t.bought(t.down, 0);
    t.h.warp(60);
    let w = t.h.sol_price(94_000_000, t.h.now());
    t.trigger(t.down, pos, w).unwrap();
    let b = t.buyer.insecure_clone();
    let (other, other_token) = t.h.user(0);
    let _ = other;
    let ix = t.h.ix_claim(&b.pubkey(), &pos, &other_token, &t.h.usdc_mint);
    expect_err(t.h.send(&[ix], &b, &[]), "NotOwner");
    let fake_mint = t.h.create_mint(6);
    let fake_dest = t.h.token_account(&fake_mint, &b.pubkey(), 0);
    let ix = t.h.ix_claim(&b.pubkey(), &pos, &fake_dest, &t.h.usdc_mint);
    expect_err(t.h.send(&[ix], &b, &[]), "WrongMint");
    t.h.assert_invariants();
    t.claim(pos).expect("correct destination works");
}

#[test]
fn t31_pda_substitution_refused() {
    let mut t = setup(10_000 * USDC);
    let pos_down = t.bought(t.down, 0);
    t.h.warp(60);
    let w = t.h.sol_price(94_000_000, t.h.now());
    let m = market_pda("SOL/USD");
    let anyone = t.h.admin.insecure_clone();

    // position from the Down series presented with the Up series
    let up_touch = t.h.sol_price(110_000_000, t.h.now());
    let ix = t.h.ix_trigger(&m, &t.up, &pos_down, &up_touch);
    expect_err(t.h.send(&[ix], &anyone, &[]), "SeriesMismatch");
    let ix = t.h.ix_expire(&t.up, &pos_down);
    expect_err(t.h.send(&[ix], &anyone, &[]), "SeriesMismatch");

    // a non-Position account (the series) in the position slot
    let ix = t.h.ix_trigger(&m, &t.down, &t.down, &w);
    expect_err(t.h.send(&[ix], &anyone, &[]), "AccountDiscriminatorMismatch");

    // a series of another market presented with the SOL/USD market
    let ix = t.h.ix_upsert_market(&anyone.pubkey(), "BTC/USD", [7u8; 32], 6_000, 100);
    t.h.send(&[ix], &anyone, &[]).unwrap();
    let btc = market_pda("BTC/USD");
    let btc_series = series_pda(&btc, 0);
    let keeper = t.h.keeper.insecure_clone();
    let ix = t.h.ix_create_series(&keeper.pubkey(), &btc, &btc_series, 0, Kind::Down, 50_000_000_000, t.expiry);
    t.h.send(&[ix], &keeper, &[]).unwrap();
    let ix = t.h.ix_trigger(&m, &btc_series, &pos_down, &w);
    expect_err(t.h.send(&[ix], &anyone, &[]), "ConstraintSeeds");
    let p = t.fresh(SPOT);
    let p = t.h.pin(&p);
    let b = t.buyer.insecure_clone();
    let ix = t.h.ix_buy(&b.pubkey(), &t.buyer_token, &m, &btc_series, &p, &t.h.usdc_mint, 10 * USDC, BIG, 9);
    expect_err(t.h.send(&[ix], &b, &[]), "ConstraintSeeds");

    t.h.assert_invariants();
    t.trigger(t.down, pos_down, w).expect("correct accounts still work");
}

// =========================================================== end-to-end

#[test]
fn full_lifecycle_down_and_up() {
    let mut t = setup(10_000 * USDC);
    let pd = t.bought(t.down, 0);
    let pu = t.bought(t.up, 1);
    let pe = t.bought(t.down, 2);
    t.h.warp(3_600);
    let up_wick = t.h.sol_price(105_500_000, t.h.now() - 3);
    t.trigger(t.up, pu, up_wick).expect("up touch");
    t.claim(pu).expect("claim up");
    t.h.warp(3_600);
    let down_wick = t.h.sol_price(94_900_000, t.h.now());
    t.trigger(t.down, pd, down_wick).expect("down touch");
    t.claim(pd).expect("claim down");
    t.h.set_time(t.expiry + GRACE);
    // pe saw the same wick but nobody proved it: it expires (late proof would have been allowed until now)
    t.expire(t.down, pe).expect("expire");
    let v = t.h.vault();
    assert_eq!((v.locked_usdc, v.active_count), (0, 0));
}
