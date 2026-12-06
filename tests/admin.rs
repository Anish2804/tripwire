//! Phase 1: admin instructions (init_vault, fund_vault, withdraw_free, upsert_market,
//! create_series, set_paused) against the real compiled program in LiteSVM.
//! Invariants I1 and I4 are asserted after every step.
use anchor_lang::Space;
use tripwire::state::*;
use tripwire_tests::harness::*;

fn sol_market() -> anchor_lang::prelude::Pubkey {
    market_pda("SOL/USD")
}

// ------------------------------------------------------------------ init_vault

#[test]
fn init_vault_sets_defaults() {
    let mut h = Harness::new();
    h.setup_vault(0);
    h.assert_invariants();
    let v = h.vault();
    assert_eq!(v.admin, h.admin.pubkey());
    assert_eq!(v.keeper, h.keeper.pubkey());
    assert_eq!(v.usdc_mint, h.usdc_mint);
    assert_eq!(v.vault_token, vault_token_pda());
    assert_eq!(v.fee_token, fee_token_pda());
    assert_eq!((v.locked_usdc, v.active_count), (0, 0));
    assert_eq!((v.max_util_bps, v.fee_bps, v.grace_secs, v.buy_max_age_secs), (8_000, 30, 3_600, 60));
    assert!(!v.paused);
}

#[test]
fn init_vault_refused_for_non_upgrade_authority() {
    // A14 #32 (init_vault): an attacker cannot front-run initialisation and take the admin seat.
    let mut h = Harness::new();
    let attacker = Kp::new();
    h.svm.airdrop(&attacker.pubkey(), 10_000_000_000).unwrap();
    let ix = h.ix_init_vault(&attacker.pubkey(), &h.usdc_mint, &attacker.pubkey());
    expect_err(h.send(&[ix], &attacker, &[]), "NotAdmin");
    assert!(h.svm.get_account(&vault_pda()).is_none());
}

#[test]
fn init_vault_refused_when_program_is_immutable() {
    let mut h = Harness::new();
    h.set_upgrade_authority(None);
    let admin = h.admin.insecure_clone();
    let ix = h.ix_init_vault(&admin.pubkey(), &h.usdc_mint, &h.keeper.pubkey());
    expect_err(h.send(&[ix], &admin, &[]), "NotAdmin");
}

#[test]
fn init_vault_refused_for_non_6_decimal_mint() {
    let mut h = Harness::new();
    let bad_mint = h.create_mint(9);
    let admin = h.admin.insecure_clone();
    let ix = h.ix_init_vault(&admin.pubkey(), &bad_mint, &h.keeper.pubkey());
    expect_err(h.send(&[ix], &admin, &[]), "WrongMint");
}

#[test]
fn init_vault_cannot_run_twice() {
    let mut h = Harness::new();
    h.setup_vault(0);
    let admin = h.admin.insecure_clone();
    let ix = h.ix_init_vault(&admin.pubkey(), &h.usdc_mint, &h.keeper.pubkey());
    let logs = h.send(&[ix], &admin, &[]).unwrap_err();
    assert!(logs.iter().any(|l| l.contains("already in use")), "{logs:?}");
}

// ------------------------------------------------------------------ fund / withdraw

#[test]
fn fund_and_withdraw_free_move_real_tokens() {
    let mut h = Harness::new();
    let admin_token = h.setup_vault(10_000 * USDC);
    h.assert_invariants();
    assert_eq!(h.balance(&vault_token_pda()), 10_000 * USDC);
    assert_eq!(h.balance(&admin_token), 0);

    let admin = h.admin.insecure_clone();
    h.withdraw(&admin_token, 2_500 * USDC).expect("withdraw_free");
    h.assert_invariants();
    assert_eq!(h.balance(&vault_token_pda()), 7_500 * USDC);
    assert_eq!(h.balance(&admin_token), 2_500 * USDC);

    // more than the balance (locked is 0 in Phase 1; test 12 with locked > 0 is Phase 2)
    let ix = h.ix_withdraw(&admin.pubkey(), &admin_token, 7_500 * USDC + 1);
    expect_err(h.send(&[ix], &admin, &[]), "InsufficientFreeLiquidity");
    let ix = h.ix_withdraw(&admin.pubkey(), &admin_token, 0);
    expect_err(h.send(&[ix], &admin, &[]), "InvalidConfig");
    h.assert_invariants();
}

#[test]
fn fund_vault_refused_for_non_admin() {
    // A14 #32 (fund_vault)
    let mut h = Harness::new();
    h.setup_vault(0);
    let attacker = Kp::new();
    h.svm.airdrop(&attacker.pubkey(), 10_000_000_000).unwrap();
    let t = h.token_account(&h.usdc_mint.clone(), &attacker.pubkey(), 100 * USDC);
    let ix = h.ix_fund(&attacker.pubkey(), &t, &h.usdc_mint, 100 * USDC);
    expect_err(h.send(&[ix], &attacker, &[]), "NotAdmin");
    h.assert_invariants();
}

#[test]
fn fund_vault_refused_for_wrong_mint() {
    // A14 #29 (fund_vault): a token account / mint that is not the vault's test USDC.
    let mut h = Harness::new();
    h.setup_vault(0);
    let fake = h.create_mint(6);
    let admin = h.admin.insecure_clone();
    let fake_token = h.token_account(&fake, &admin.pubkey(), 100 * USDC);
    let ix = h.ix_fund(&admin.pubkey(), &fake_token, &fake, 100 * USDC);
    expect_err(h.send(&[ix], &admin, &[]), "WrongMint");
    // right mint account, wrong-mint source token account
    let ix = h.ix_fund(&admin.pubkey(), &fake_token, &h.usdc_mint, 100 * USDC);
    expect_err(h.send(&[ix], &admin, &[]), "WrongMint");
    h.assert_invariants();
}

#[test]
fn withdraw_free_refused_for_non_admin() {
    // A14 #32 (withdraw_free)
    let mut h = Harness::new();
    h.setup_vault(1_000 * USDC);
    let attacker = Kp::new();
    h.svm.airdrop(&attacker.pubkey(), 10_000_000_000).unwrap();
    let t = h.token_account(&h.usdc_mint.clone(), &attacker.pubkey(), 0);
    let ix = h.ix_withdraw(&attacker.pubkey(), &t, 1);
    expect_err(h.send(&[ix], &attacker, &[]), "NotAdmin");
    assert_eq!(h.balance(&vault_token_pda()), 1_000 * USDC);
    h.assert_invariants();
}

#[test]
fn withdraw_free_refused_to_foreign_token_account() {
    // Admin cannot route withdrawals into someone else's token account.
    let mut h = Harness::new();
    h.setup_vault(1_000 * USDC);
    let other = Kp::new();
    let t = h.token_account(&h.usdc_mint.clone(), &other.pubkey(), 0);
    let admin = h.admin.insecure_clone();
    let ix = h.ix_withdraw(&admin.pubkey(), &t, 1);
    expect_err(h.send(&[ix], &admin, &[]), "NotAdmin");
}

// ------------------------------------------------------------------ markets

#[test]
fn upsert_market_creates_and_updates() {
    let mut h = Harness::new();
    h.setup_vault(0);
    let m: Market = h.fetch(&sol_market());
    assert_eq!(m.symbol, "SOL/USD");
    assert_eq!(m.pyth_feed_id, SOL_USD_FEED);
    assert_eq!((m.sigma_bps, m.max_conf_bps, m.series_count), (8_000, 100, 0));
    assert_eq!(m.last_sigma_ts, START_TS);

    h.warp(60);
    let admin = h.admin.insecure_clone();
    let ix = h.ix_upsert_market(&admin.pubkey(), "SOL/USD", SOL_USD_FEED, 12_000, 150);
    h.send(&[ix], &admin, &[]).expect("update market");
    let m: Market = h.fetch(&sol_market());
    assert_eq!((m.sigma_bps, m.max_conf_bps), (12_000, 150));
    assert_eq!(m.last_sigma_ts, START_TS + 60);
}

#[test]
fn upsert_market_validates_bounds() {
    let mut h = Harness::new();
    h.setup_vault(0);
    let admin = h.admin.insecure_clone();
    for (sigma, conf, feed) in [
        (2_999, 100, SOL_USD_FEED),
        (20_001, 100, SOL_USD_FEED),
        (8_000, 0, SOL_USD_FEED),
        (8_000, 201, SOL_USD_FEED),
        (8_000, 100, [0u8; 32]),
    ] {
        let ix = h.ix_upsert_market(&admin.pubkey(), "SOL/USD", feed, sigma, conf);
        expect_err(h.send(&[ix], &admin, &[]), "InvalidConfig");
    }
    // boundaries accepted
    for (sigma, conf) in [(3_000, 1), (20_000, 200)] {
        let ix = h.ix_upsert_market(&admin.pubkey(), "SOL/USD", SOL_USD_FEED, sigma, conf);
        h.send(&[ix], &admin, &[]).expect("boundary values");
    }
}

#[test]
fn p2_feed_id_is_immutable_and_confidence_cannot_tighten_with_open_positions() {
    // D110: otherwise the admin could block every trigger.
    let mut h = Harness::new();
    h.setup_vault(10_000 * USDC);
    let admin = h.admin.insecure_clone();
    let mut other_feed = SOL_USD_FEED;
    other_feed[0] ^= 1;
    let ix = h.ix_upsert_market(&admin.pubkey(), "SOL/USD", other_feed, 8_000, 100);
    expect_err(h.send(&[ix], &admin, &[]), "FeedIdImmutable");

    // no open position: tightening is allowed (and back)
    let ix = h.ix_upsert_market(&admin.pubkey(), "SOL/USD", SOL_USD_FEED, 8_000, 50);
    h.send(&[ix], &admin, &[]).expect("tighten with no open position");
    let ix = h.ix_upsert_market(&admin.pubkey(), "SOL/USD", SOL_USD_FEED, 8_000, 100);
    h.send(&[ix], &admin, &[]).expect("loosen");

    // one open position: tightening refused, same or looser accepted, sigma still adjustable
    let series = h.series(Kind::Down, 95_000_000, START_TS + 86_400);
    let (buyer, buyer_token) = h.user(1_000 * USDC);
    let px = h.sol_price(100_000_000, h.now() - 1);
    h.buy(&buyer, &buyer_token, &series, &px, 10 * USDC, u64::MAX, 0).expect("buy");
    h.warp(1);
    let ix = h.ix_upsert_market(&admin.pubkey(), "SOL/USD", SOL_USD_FEED, 8_000, 99);
    expect_err(h.send(&[ix], &admin, &[]), "ConfidenceTightenedWithOpenPositions");
    let ix = h.ix_upsert_market(&admin.pubkey(), "SOL/USD", SOL_USD_FEED, 9_000, 100);
    h.send(&[ix], &admin, &[]).expect("same confidence, new sigma");
    let ix = h.ix_upsert_market(&admin.pubkey(), "SOL/USD", SOL_USD_FEED, 9_000, 150);
    h.send(&[ix], &admin, &[]).expect("looser confidence");
    h.assert_invariants();
}

#[test]
fn withdraw_fees_moves_only_fees_and_only_for_the_admin() {
    // audit 2 #13: fees were stuck in fee_token; collateral (vault_token, locked) must stay untouched.
    let mut h = Harness::new();
    let admin_token = h.setup_vault(10_000 * USDC);
    let admin = h.admin.insecure_clone();
    let series = h.series(Kind::Down, 95_000_000, START_TS + 86_400);
    let (buyer, buyer_token) = h.user(1_000 * USDC);
    let px = h.sol_price(100_000_000, h.now() - 1);
    h.buy(&buyer, &buyer_token, &series, &px, 100 * USDC, u64::MAX, 0).expect("buy");
    let fees = h.balance(&fee_token_pda());
    assert!(fees > 0, "the buy paid a fee");
    let (vault_before, locked_before) = (h.balance(&vault_token_pda()), h.vault().locked_usdc);

    let ix = h.ix_withdraw_fees(&admin.pubkey(), &admin_token, fees + 1);
    expect_err(h.send(&[ix], &admin, &[]), "InsufficientFees");
    let ix = h.ix_withdraw_fees(&admin.pubkey(), &admin_token, 0);
    expect_err(h.send(&[ix], &admin, &[]), "InvalidConfig");
    let attacker = Kp::new();
    h.svm.airdrop(&attacker.pubkey(), 10_000_000_000).unwrap();
    let t = h.token_account(&h.usdc_mint.clone(), &attacker.pubkey(), 0);
    let ix = h.ix_withdraw_fees(&attacker.pubkey(), &t, 1);
    expect_err(h.send(&[ix], &attacker, &[]), "NotAdmin");
    let ix = h.ix_withdraw_fees(&admin.pubkey(), &t, 1);
    expect_err(h.send(&[ix], &admin, &[]), "NotAdmin"); // destination must be the admin's own account

    let before = h.balance(&admin_token);
    let ix = h.ix_withdraw_fees(&admin.pubkey(), &admin_token, fees);
    let meta = h.send(&[ix], &admin, &[]).expect("withdraw_fees");
    assert!(meta.logs.iter().any(|l| l.starts_with("Program data: ")), "FeesWithdrawn event");
    h.fees_withdrawn += fees;
    assert_eq!(h.balance(&admin_token), before + fees);
    assert_eq!(h.balance(&fee_token_pda()), 0);
    assert_eq!((h.balance(&vault_token_pda()), h.vault().locked_usdc), (vault_before, locked_before), "collateral untouched");
    h.assert_invariants();
}

#[test]
fn set_keeper_replaces_the_series_authority_admin_only() {
    // audit 2 #14: a leaked keeper key can be replaced without redeploying.
    let mut h = Harness::new();
    h.setup_vault(0);
    let (admin, old) = (h.admin.insecure_clone(), h.keeper.insecure_clone());
    let new = Kp::new();
    h.svm.airdrop(&new.pubkey(), 10_000_000_000).unwrap();
    let ix = h.ix_set_keeper(&old.pubkey(), new.pubkey());
    expect_err(h.send(&[ix], &old, &[]), "NotAdmin");
    let ix = h.ix_set_keeper(&admin.pubkey(), anchor_lang::prelude::Pubkey::default());
    expect_err(h.send(&[ix], &admin, &[]), "InvalidConfig");
    let ix = h.ix_set_keeper(&admin.pubkey(), new.pubkey());
    h.send(&[ix], &admin, &[]).expect("set_keeper");
    assert_eq!(h.vault().keeper, new.pubkey());

    let m = sol_market();
    let expiry = START_TS + 3_600;
    let ix = h.ix_create_series(&old.pubkey(), &m, &series_pda(&m, 0), 0, Kind::Down, 62_000_000, expiry);
    expect_err(h.send(&[ix], &old, &[]), "NotAdminOrKeeper");
    let ix = h.ix_create_series(&new.pubkey(), &m, &series_pda(&m, 0), 0, Kind::Down, 62_000_000, expiry);
    h.send(&[ix], &new, &[]).expect("new keeper creates a series");
    h.assert_invariants();
}

#[test]
fn upsert_market_refused_for_non_admin() {
    // A14 #32 (upsert_market)
    let mut h = Harness::new();
    h.setup_vault(0);
    let attacker = Kp::new();
    h.svm.airdrop(&attacker.pubkey(), 10_000_000_000).unwrap();
    let ix = h.ix_upsert_market(&attacker.pubkey(), "SOL/USD", [9u8; 32], 3_000, 200);
    expect_err(h.send(&[ix], &attacker, &[]), "NotAdmin");
    let m: Market = h.fetch(&sol_market());
    assert_eq!(m.pyth_feed_id, SOL_USD_FEED);
}

// ------------------------------------------------------------------ series

#[test]
fn create_series_by_admin_and_keeper() {
    let mut h = Harness::new();
    h.setup_vault(0);
    let (admin, keeper) = (h.admin.insecure_clone(), h.keeper.insecure_clone());
    let m = sol_market();
    let expiry = START_TS + 8 * 3_600;

    let s0 = series_pda(&m, 0);
    let ix = h.ix_create_series(&admin.pubkey(), &m, &s0, 0, Kind::Down, 62_000_000, expiry);
    h.send(&[ix], &admin, &[]).expect("admin creates series 0");
    let s1 = series_pda(&m, 1);
    let ix = h.ix_create_series(&keeper.pubkey(), &m, &s1, 1, Kind::Up, 66_000_000, expiry);
    h.send(&[ix], &keeper, &[]).expect("keeper creates series 1");

    let s: Series = h.fetch(&s0);
    assert_eq!((s.market, s.series_id, s.kind, s.strike, s.created_ts, s.expiry_ts), (m, 0, Kind::Down, 62_000_000, START_TS, expiry));
    let s: Series = h.fetch(&s1);
    assert_eq!((s.kind, s.strike), (Kind::Up, 66_000_000));
    let mk: Market = h.fetch(&m);
    assert_eq!(mk.series_count, 2);
}

#[test]
fn create_series_refused_for_stranger() {
    let mut h = Harness::new();
    h.setup_vault(0);
    let stranger = Kp::new();
    h.svm.airdrop(&stranger.pubkey(), 10_000_000_000).unwrap();
    let m = sol_market();
    let ix = h.ix_create_series(&stranger.pubkey(), &m, &series_pda(&m, 0), 0, Kind::Down, 62_000_000, START_TS + 3_600);
    expect_err(h.send(&[ix], &stranger, &[]), "NotAdminOrKeeper");
}

#[test]
fn create_series_validates_inputs() {
    let mut h = Harness::new();
    h.setup_vault(0);
    let admin = h.admin.insecure_clone();
    let m = sol_market();
    let cases = [
        (1u64, 62_000_000u64, START_TS + 3_600), // series id out of sequence
        (0, 0, START_TS + 3_600),                // zero strike
        (0, 62_000_000, START_TS + 600),         // expiry exactly now + 10 min (must be strictly later)
        (0, 62_000_000, START_TS - 1),           // expiry in the past
    ];
    for (id, strike, expiry) in cases {
        let ix = h.ix_create_series(&admin.pubkey(), &m, &series_pda(&m, id), id, Kind::Down, strike, expiry);
        expect_err(h.send(&[ix], &admin, &[]), "InvalidConfig");
    }
    let ix = h.ix_create_series(&admin.pubkey(), &m, &series_pda(&m, 0), 0, Kind::Down, 62_000_000, START_TS + 601);
    h.send(&[ix], &admin, &[]).expect("now + 601 s accepted");
}

#[test]
fn create_series_refuses_pda_substitution() {
    // A14 #31 (Series/Market): accounts that do not match their seeds are refused.
    let mut h = Harness::new();
    h.setup_vault(0);
    let admin = h.admin.insecure_clone();
    let m = sol_market();
    // series account for id 5 while claiming id 0
    let ix = h.ix_create_series(&admin.pubkey(), &m, &series_pda(&m, 5), 0, Kind::Down, 62_000_000, START_TS + 3_600);
    expect_err(h.send(&[ix], &admin, &[]), "ConstraintSeeds");
    // a "market" that is not a Market PDA (the vault state account)
    let ix = h.ix_create_series(&admin.pubkey(), &vault_pda(), &series_pda(&vault_pda(), 0), 0, Kind::Down, 62_000_000, START_TS + 3_600);
    expect_err(h.send(&[ix], &admin, &[]), "AccountDiscriminatorMismatch");
}

// ------------------------------------------------------------------ pause

#[test]
fn set_paused_admin_only() {
    let mut h = Harness::new();
    h.setup_vault(0);
    let admin = h.admin.insecure_clone();
    let ix = h.ix_set_paused(&admin.pubkey(), true);
    h.send(&[ix], &admin, &[]).expect("pause");
    assert!(h.vault().paused);

    // A14 #32 (set_paused): keeper and strangers cannot unpause
    let keeper = h.keeper.insecure_clone();
    let ix = h.ix_set_paused(&keeper.pubkey(), false);
    expect_err(h.send(&[ix], &keeper, &[]), "NotAdmin");
    assert!(h.vault().paused);

    // pause does not block series creation (pause blocks buys only)
    let m = sol_market();
    let ix = h.ix_create_series(&keeper.pubkey(), &m, &series_pda(&m, 0), 0, Kind::Down, 62_000_000, START_TS + 3_600);
    h.send(&[ix], &keeper, &[]).expect("series while paused");

    let ix = h.ix_set_paused(&admin.pubkey(), false);
    h.send(&[ix], &admin, &[]).expect("unpause");
    assert!(!h.vault().paused);
}

#[test]
fn every_state_change_emits_an_event() {
    let mut h = Harness::new();
    h.strict_ledger = false; // this test moves vault funds with raw instructions
    let admin = h.admin.insecure_clone();
    let admin_token = h.token_account(&h.usdc_mint.clone(), &admin.pubkey(), 10 * USDC);
    let m = sol_market();
    let ixs = vec![
        h.ix_init_vault(&admin.pubkey(), &h.usdc_mint, &h.keeper.pubkey()),
        h.ix_fund(&admin.pubkey(), &admin_token, &h.usdc_mint, 10 * USDC),
        h.ix_withdraw(&admin.pubkey(), &admin_token, USDC),
        h.ix_upsert_market(&admin.pubkey(), "SOL/USD", SOL_USD_FEED, 8_000, 100),
        h.ix_create_series(&admin.pubkey(), &m, &series_pda(&m, 0), 0, Kind::Down, 62_000_000, START_TS + 3_600),
        h.ix_set_paused(&admin.pubkey(), true),
    ];
    for ix in ixs {
        let meta = h.send(&[ix], &admin, &[]).expect("ok");
        assert!(meta.logs.iter().any(|l| l.starts_with("Program data: ")), "no event: {:?}", meta.logs);
        h.assert_invariants();
    }
}

#[test]
fn l1_rule_layout() {
    // Rule: owner, agent, market (3 x 32) + perp_is_long 1 + liq_price 8 + trigger_distance_bps 2
    // + min_horizon_secs 4 + payout 8 + max_total_cost 8 + expiry_ts 8 + fired 1 + revoked 1 + bump 1
    assert_eq!(Rule::INIT_SPACE, 96 + 1 + 8 + 2 + 4 + 8 + 8 + 8 + 1 + 1 + 1);
    assert_eq!(RULE_SEED, b"rule");
    assert_eq!(AUTHORITY_SEED, b"authority");
    assert_eq!((DEFAULT_TRIGGER_DISTANCE_BPS, DEFAULT_MIN_HORIZON_SECS), (600, 28_800));
}
