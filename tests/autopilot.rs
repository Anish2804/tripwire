//! L1 Autopilot (SPEC "L1 AUTOPILOT"): the 8 required tests, plus the remaining auto_buy checks, against the
//! real compiled program in LiteSVM. I1-I5 are asserted after every step (I5: the agent's USDC never moves
//! and the agent never owns a Position).
use anchor_lang::prelude::Pubkey;
use tripwire::state::*;
use tripwire_tests::harness::*;

const DAY: i64 = 86_400;
const SPOT: u64 = 100_000_000; // $100.00 (1e6)
const LIQ: u64 = 96_000_000; // long perp liquidation $96: danger zone (6%) is spot <= $101.76
const STRIKE: u64 = 97_000_000; // Down strike between liq and spot (>= 0.5% buffer from spot)
const PAYOUT: u64 = 100 * USDC;
const MAX_COST: u64 = 60 * USDC;

struct T {
    h: Harness,
    user: Kp,
    user_token: Pubkey,
    agent: Kp,
    series: Pubkey,
}

fn setup() -> T {
    let mut h = Harness::new();
    h.setup_vault(10_000 * USDC);
    let series = h.series(Kind::Down, STRIKE, START_TS + DAY);
    let (user, user_token) = h.user(1_000 * USDC);
    let (agent, _agent_token) = h.agent(5 * USDC);
    h.assert_invariants();
    T { h, user, user_token, agent, series }
}

impl T {
    fn arm(&mut self, perp_is_long: bool, liq: u64, max_cost: u64, expiry: i64) {
        let (u, ut, a) = (self.user.insecure_clone(), self.user_token, self.agent.pubkey());
        self.h.arm(&u, &ut, &a, perp_is_long, liq, PAYOUT, max_cost, expiry).expect("arm");
        self.h.assert_invariants();
    }
    fn fire(&mut self, series: Pubkey, spot: u64, nonce: u64) -> TxResult {
        let now = self.h.now();
        let px = self.h.sol_price(spot, now);
        let (a, u, ut) = (self.agent.insecure_clone(), self.user.pubkey(), self.user_token);
        let r = self.h.auto_buy(&a, &u, &ut, &series, &px, nonce);
        self.h.assert_invariants();
        r
    }
}

// ------------------------------------------------------------------- the 8 SPEC Autopilot tests

#[test]
fn a1_outside_danger_zone_refused() {
    let mut t = setup();
    t.arm(true, LIQ, MAX_COST, START_TS + 2 * DAY);
    // $102 > $96 * 1.06 = $101.76
    expect_err(t.fire(t.series, 102_000_000, 1), "NotInDangerZone");
    // boundary: exactly $101.76 is inside the zone
    t.fire(t.series, 101_760_000, 2).expect("spot == liq*(1+d) is in the danger zone");
}

#[test]
fn a2_over_max_total_cost_refused() {
    let mut t = setup();
    t.arm(true, LIQ, USDC, START_TS + 2 * DAY); // allows at most 1 USDC; the quote is ~46 USDC
    expect_err(t.fire(t.series, SPOT, 1), "SlippageExceeded");
    assert!(!t.h.rule(&t.user.pubkey()).fired);
}

#[test]
fn a3_after_revoke_refused() {
    let mut t = setup();
    t.arm(true, LIQ, MAX_COST, START_TS + 2 * DAY);
    let (u, ut) = (t.user.insecure_clone(), t.user_token);
    t.h.disarm(&u, &ut).expect("revoke_rule + SPL Revoke");
    let tok = t.h.token(&t.user_token);
    assert!(tok.delegate.is_none() && tok.delegated_amount == 0, "SPL delegation removed");
    assert!(t.h.rule(&t.user.pubkey()).revoked);
    expect_err(t.fire(t.series, SPOT, 1), "RuleRevoked");
    // revoke_rule alone (delegation left in place) is also enough
    t.arm(true, LIQ, MAX_COST, START_TS + 2 * DAY);
    let ix = t.h.ix_revoke_rule(&u.pubkey());
    t.h.send(&[ix], &u, &[]).expect("revoke_rule");
    expect_err(t.fire(t.series, SPOT, 2), "RuleRevoked");
}

#[test]
fn a4_position_owner_is_user_never_agent() {
    let mut t = setup();
    t.arm(true, LIQ, MAX_COST, START_TS + 2 * DAY);
    let before = t.h.balance(&t.user_token);
    t.fire(t.series, SPOT, 7).expect("auto_buy");
    let pos_key = position_pda(&t.series, &t.user.pubkey(), 7);
    let pos = t.h.position(&pos_key);
    assert_eq!(pos.owner, t.user.pubkey(), "Position.owner = rule.owner");
    assert_ne!(pos.owner, t.agent.pubkey());
    assert_eq!(pos.payout, PAYOUT);
    assert_eq!(pos.status, PositionStatus::Active);
    let cost = pos.premium_paid + pos.fee_paid;
    assert!(cost > 0 && cost <= MAX_COST);
    assert_eq!(before - t.h.balance(&t.user_token), cost, "cost pulled from the user via the delegate");
    let tok = t.h.token(&t.user_token);
    assert_eq!(tok.delegated_amount, MAX_COST - cost, "delegation consumed by exactly the cost");
    assert!(t.h.rule(&t.user.pubkey()).fired);

    // the agent cannot claim; the user can, after a real touch
    let now = t.h.now();
    t.h.warp(60);
    let touch = t.h.sol_price(STRIKE - 1_000_000, now + 30);
    t.h.trigger(&t.series, &pos_key, &touch).expect("trigger");
    let (agent, _) = (t.agent.insecure_clone(), ());
    let agent_token = t.h.agent_tokens[0].0;
    expect_err(t.h.claim(&agent, &pos_key, &agent_token), "NotOwner");
    let (u, ut) = (t.user.insecure_clone(), t.user_token);
    t.h.claim(&u, &pos_key, &ut).expect("owner claims");
    assert_eq!(t.h.balance(&t.user_token), before - cost + PAYOUT);
    t.h.assert_invariants();
}

#[test]
fn a5_second_fire_refused() {
    let mut t = setup();
    t.arm(true, LIQ, MAX_COST, START_TS + 2 * DAY);
    t.fire(t.series, SPOT, 1).expect("first fire");
    expect_err(t.fire(t.series, SPOT, 2), "RuleFired");
    // updating the rule re-arms it (with a fresh approval)
    t.arm(true, LIQ, MAX_COST, START_TS + 2 * DAY);
    t.fire(t.series, SPOT, 3).expect("re-armed rule fires once more");
}

#[test]
fn a6_expired_rule_refused() {
    let mut t = setup();
    t.arm(true, LIQ, MAX_COST, START_TS + 3_600);
    t.h.warp(3_600);
    expect_err(t.fire(t.series, SPOT, 1), "RuleExpired");
}

#[test]
fn a7_strike_outside_bound_refused() {
    let mut t = setup();
    t.arm(true, LIQ, MAX_COST, START_TS + 2 * DAY);
    // long: strike must be >= liq_price. $95 < $96 would only pay after liquidation.
    let below = t.h.series(Kind::Down, 95_000_000, START_TS + DAY);
    expect_err(t.fire(below, SPOT, 1), "StrikeOutsideBound");
    // short: strike must be <= liq_price
    let mut s = setup();
    s.arm(false, 104_000_000, MAX_COST, START_TS + 2 * DAY);
    let above = s.h.series(Kind::Up, 105_000_000, START_TS + DAY);
    expect_err(s.fire(above, SPOT, 1), "StrikeOutsideBound");
    let ok = s.h.series(Kind::Up, 103_000_000, START_TS + DAY);
    s.fire(ok, SPOT, 2).expect("short rule, Up strike between spot and liq");
}

#[test]
fn a8_missing_delegation_refused() {
    let mut t = setup();
    let (u, ut, a) = (t.user.insecure_clone(), t.user_token, t.agent.pubkey());
    // rule without any approval
    let ix = t.h.ix_rule(&u.pubkey(), &a, true, LIQ, 600, 28_800, PAYOUT, MAX_COST, START_TS + 2 * DAY);
    t.h.send(&[ix], &u, &[]).expect("rule only");
    expect_err(t.fire(t.series, SPOT, 1), "NoDelegation");
    // approval smaller than max_total_cost
    let ix = t.h.ix_approve(&u.pubkey(), &ut, MAX_COST - 1);
    t.h.send(&[ix], &u, &[]).expect("approve less");
    expect_err(t.fire(t.series, SPOT, 2), "NoDelegation");
    // approval to some other delegate
    let other = Pubkey::new_unique();
    let ix = anchor_spl::token::spl_token::instruction::approve_checked(
        &anchor_spl::token::spl_token::ID, &ut, &t.h.usdc_mint, &other, &u.pubkey(), &[], MAX_COST, 6,
    )
    .unwrap();
    t.h.send(&[ix], &u, &[]).expect("approve other");
    expect_err(t.fire(t.series, SPOT, 3), "NoDelegation");
}

// ------------------------------------------------------------------- the other auto_buy checks

#[test]
fn l1_state_changes_emit_events() {
    // SPEC: an event on every state change (RuleArmed, AutoBought + ShieldBought, RuleDisarmed)
    let mut t = setup();
    let (u, ut, a) = (t.user.insecure_clone(), t.user_token, t.agent.pubkey());
    let has_event = |logs: &[String]| logs.iter().any(|l| l.starts_with("Program data: "));
    let meta = t.h.arm(&u, &ut, &a, true, LIQ, PAYOUT, MAX_COST, START_TS + 2 * DAY).expect("arm");
    assert!(has_event(&meta.logs), "create_or_update_rule emitted no event");
    let meta = t.fire(t.series, SPOT, 1).expect("auto_buy");
    assert_eq!(meta.logs.iter().filter(|l| l.starts_with("Program data: ")).count(), 2, "auto_buy: ShieldBought + AutoBought");
    let meta = t.h.disarm(&u, &ut).expect("revoke");
    assert!(has_event(&meta.logs), "revoke_rule emitted no event");
    t.h.assert_invariants();
}

#[test]
fn only_the_rule_agent_can_fire() {
    let mut t = setup();
    t.arm(true, LIQ, MAX_COST, START_TS + 2 * DAY);
    let (intruder, _) = t.h.agent(0);
    let now = t.h.now();
    let px = t.h.sol_price(SPOT, now);
    let (u, ut, s) = (t.user.pubkey(), t.user_token, t.series);
    expect_err(t.h.auto_buy(&intruder, &u, &ut, &s, &px, 1), "UnauthorizedAgent");
    // the user cannot fire their own rule either (only the agent)
    let user = t.user.insecure_clone();
    expect_err(t.h.auto_buy(&user, &u, &ut, &s, &px, 2), "UnauthorizedAgent");
    t.h.assert_invariants();
}

#[test]
fn wrong_kind_and_short_horizon_refused() {
    let mut t = setup();
    t.arm(true, LIQ, MAX_COST, START_TS + 2 * DAY);
    let up = t.h.series(Kind::Up, 103_000_000, START_TS + DAY);
    expect_err(t.fire(up, SPOT, 1), "KindMismatch");
    // default min horizon is 8h; a series ending in 7h is refused
    let soon = t.h.series(Kind::Down, STRIKE, START_TS + 7 * 3_600);
    expect_err(t.fire(soon, SPOT, 2), "HorizonTooShort");
}

#[test]
fn stale_oracle_and_buy_rules_still_apply() {
    let mut t = setup();
    t.arm(true, LIQ, MAX_COST, START_TS + 2 * DAY);
    let now = t.h.now();
    let max_age = t.h.vault().buy_max_age_secs as i64; // the vault's configured buy age limit
    let old = t.h.sol_price(SPOT, now - max_age - 1);
    let (a, u, ut, s) = (t.agent.insecure_clone(), t.user.pubkey(), t.user_token, t.series);
    expect_err(t.h.auto_buy(&a, &u, &ut, &s, &old, 1), "StaleOracle");
    t.h.assert_invariants();
    // spot inside the 0.5% buffer above the strike: the normal buy rule refuses
    expect_err(t.fire(t.series, 97_400_000, 2), "TooCloseToStrike");
    // paused vault blocks auto_buy like any buy
    let admin = t.h.admin.insecure_clone();
    let ix = t.h.ix_set_paused(&admin.pubkey(), true);
    t.h.send(&[ix], &admin, &[]).expect("pause");
    expect_err(t.fire(t.series, SPOT, 3), "Paused");
}

#[test]
fn rule_parameters_validated() {
    let mut t = setup();
    let (u, a) = (t.user.insecure_clone(), t.agent.pubkey());
    let exp = START_TS + DAY;
    let cases: [(Instruction, &str); 6] = [
        (t.h.ix_rule(&u.pubkey(), &u.pubkey(), true, LIQ, 600, 28_800, PAYOUT, MAX_COST, exp), "InvalidConfig"), // agent == owner
        (t.h.ix_rule(&u.pubkey(), &a, true, 0, 600, 28_800, PAYOUT, MAX_COST, exp), "InvalidConfig"),
        (t.h.ix_rule(&u.pubkey(), &a, true, LIQ, 0, 28_800, PAYOUT, MAX_COST, exp), "InvalidConfig"),
        (t.h.ix_rule(&u.pubkey(), &a, true, LIQ, 600, 28_800, PAYOUT, PAYOUT + 1, exp), "InvalidConfig"),
        (t.h.ix_rule(&u.pubkey(), &a, true, LIQ, 600, 28_800, 999_999, 1, exp), "PayoutOutOfRange"),
        (t.h.ix_rule(&u.pubkey(), &a, true, LIQ, 600, 28_800, PAYOUT, MAX_COST, START_TS), "RuleExpired"),
    ];
    for (ix, err) in cases {
        expect_err(t.h.send(&[ix], &u, &[]), err);
    }
    // only the owner can revoke (the rule PDA is derived from the signer)
    t.arm(true, LIQ, MAX_COST, exp);
    let stranger = Kp::new();
    t.h.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    let mut ix = t.h.ix_revoke_rule(&stranger.pubkey());
    ix.accounts[1].pubkey = rule_pda(&u.pubkey());
    assert!(t.h.send(&[ix], &stranger, &[]).is_err(), "stranger cannot revoke someone else's rule");
    assert!(!t.h.rule(&u.pubkey()).revoked);
    t.h.assert_invariants();
}

use anchor_lang::solana_program::instruction::Instruction;

#[test]
fn p1_auto_buy_reads_only_the_push_feed() {
    // D110: same pinning as buy_shield.
    let mut t = setup();
    t.arm(true, LIQ, MAX_COST, START_TS + 2 * DAY);
    let now = t.h.now();
    let other = t.h.sol_price(100_000_000, now);
    let (a, u, ut) = (t.agent.insecure_clone(), t.user.pubkey(), t.user_token);
    let ix = t.h.ix_auto_buy(&a.pubkey(), &u, &ut, &t.series, &other, 1);
    expect_err(t.h.send(&[ix], &a, &[]), "WrongPriceAccount");
    t.fire(t.series, 100_000_000, 2).expect("push-feed account accepted");
}
