//! ADDENDUM A4 fuzz: 300 random sequences of buy, trigger, claim, expire, withdraw_free, set_paused,
//! clock advances (plus spot moves, fund and new series to keep sequences alive), against the real
//! compiled program in LiteSVM. I1-I4 (+ the vault ledger, see harness) asserted after EVERY step.
//! L1: ~15% of steps are Autopilot ops (arm = rule + ApproveChecked, revoke, auto_buy by the agent or an
//! intruder), and I5 (agent USDC unchanged, no Position owned by the agent) is asserted after every step.
//! Deterministic: FUZZ_SEED (default 0x7419) and FUZZ_SEQUENCES (default 300) env vars.
use anchor_lang::prelude::Pubkey;
use pyth_solana_receiver_sdk::price_update::VerificationLevel;
use std::collections::BTreeMap;
use tripwire::state::*;
use tripwire_tests::harness::*;

const STEPS: usize = 40;
const GRACE: i64 = 3_600;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        // SplitMix64
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn range(&mut self, lo: u64, hi: u64) -> u64 {
        lo + self.next() % (hi - lo + 1)
    }
    fn chance(&mut self, pct: u64) -> bool {
        self.next() % 100 < pct
    }
    fn pick<T: Copy>(&mut self, v: &[T]) -> T {
        v[(self.next() % v.len() as u64) as usize]
    }
}

#[derive(Clone, Copy)]
struct S {
    key: Pubkey,
    kind: Kind,
    strike: u64,
    expiry: i64,
}

#[derive(Clone, Copy)]
struct P {
    key: Pubkey,
    series: usize,
    owner: usize,
}

#[derive(Default)]
struct Stats(BTreeMap<&'static str, (u64, u64)>);
impl Stats {
    fn rec(&mut self, op: &'static str, r: &TxResult) {
        let e = self.0.entry(op).or_default();
        if r.is_ok() { e.0 += 1 } else { e.1 += 1 }
    }
}

fn new_series(h: &mut Harness, rng: &mut Rng, spot: u64) -> S {
    let kind = if rng.chance(50) { Kind::Down } else { Kind::Up };
    let d = rng.range(60, 1_200);
    let strike = match kind {
        Kind::Down => spot - spot * d / 10_000,
        Kind::Up => spot + spot * d / 10_000,
    };
    let odd = 700 + rng.range(0, 5_000) as i64;
    let expiry = h.now() + rng.pick(&[3_600i64, 8 * 3_600, 86_400, 7 * 86_400, odd]);
    let key = h.series(kind, strike, expiry);
    S { key, kind, strike, expiry }
}

fn run(seed: u64, stats: &mut Stats) {
    let mut rng = Rng(seed);
    let mut h = Harness::new();
    let admin_token = h.setup_vault(rng.range(500, 20_000) * USDC);
    let users: Vec<(Kp, Pubkey)> = (0..3).map(|_| h.user(5_000 * USDC)).collect();
    let mut spot: u64 = rng.range(20, 300) * USDC; // $20-$300 (1e6 USD, same scale as USDC)
    let mut series: Vec<S> = (0..4).map(|_| new_series(&mut h, &mut rng, spot)).collect();
    let mut pos: Vec<P> = vec![];
    let mut nonce = 0u64;
    let admin = h.admin.insecure_clone();
    let (agent, _) = h.agent(10 * USDC);
    let (intruder, _) = h.agent(0);
    let mut armed = [false; 3];

    for _ in 0..STEPS {
        if rng.chance(15) {
            l1_step(&mut h, &mut rng, stats, &users, &agent, &intruder, &series, &mut pos, &mut armed, spot, &mut nonce);
            h.assert_invariants();
            continue;
        }
        match rng.range(0, 99) {
            // clock advance (+ random walk)
            0..=11 => {
                h.warp(rng.range(1, 3 * 3_600) as i64);
                h.svm.expire_blockhash();
                stats.0.entry("advance").or_default().0 += 1;
            }
            12..=19 => {
                let bps = rng.range(0, 400);
                spot = if rng.chance(50) { spot + spot * bps / 10_000 } else { spot - spot * bps / 10_000 };
                spot = spot.clamp(5 * USDC, 2_000 * USDC);
            }
            // buy
            20..=44 => {
                let u = rng.range(0, 2) as usize;
                let si = rng.range(0, series.len() as u64 - 1) as usize;
                let payout = if rng.chance(5) { rng.pick(&[0, USDC - 1, 1_000 * USDC + 1]) } else { rng.range(1, 1_000) * USDC };
                let age = if rng.chance(10) { rng.range(61, 600) as i64 } else { rng.range(0, 60) as i64 };
                let now = h.now();
                let price = h.sol_price(spot, now - age);
                let max_cost = if rng.chance(15) { rng.range(0, payout.max(1)) } else { u64::MAX };
                let (b, bt) = (users[u].0.insecure_clone(), users[u].1);
                let r = h.buy(&b, &bt, &series[si].key, &price, payout, max_cost, nonce);
                if r.is_ok() {
                    pos.push(P { key: position_pda(&series[si].key, &b.pubkey(), nonce), series: si, owner: u });
                }
                nonce += 1;
                stats.rec("buy", &r);
            }
            // trigger
            45..=62 if !pos.is_empty() => {
                let p = pos[rng.range(0, pos.len() as u64 - 1) as usize];
                let s = series[p.series];
                let pp = h.position(&p.key);
                let now = h.now();
                let lo = pp.purchase_ts - 120;
                let publish = lo + rng.range(0, (now - lo).max(0) as u64 + 30) as i64;
                let px = match rng.range(0, 3) {
                    0 => spot,
                    1 => s.strike,
                    2 => match s.kind {
                        Kind::Down => s.strike - s.strike * rng.range(1, 500) / 10_000,
                        Kind::Up => s.strike + s.strike * rng.range(1, 500) / 10_000,
                    },
                    _ => match s.kind {
                        Kind::Down => s.strike + 1,
                        Kind::Up => s.strike - 1,
                    },
                };
                let acct = match rng.range(0, 19) {
                    0 => h.forge_price(pyth_solana_receiver_sdk::ID, VerificationLevel::Partial { num_signatures: 5 }, SOL_USD_FEED, px as i64 * 100, 1, -8, publish),
                    1 => h.forge_price(Pubkey::new_unique(), VerificationLevel::Full, SOL_USD_FEED, px as i64 * 100, 1, -8, publish),
                    2 => h.forge_price(pyth_solana_receiver_sdk::ID, VerificationLevel::Full, [3u8; 32], px as i64 * 100, 1, -8, publish),
                    _ => h.sol_price(px, publish),
                };
                let r = h.trigger(&s.key, &p.key, &acct);
                stats.rec("trigger", &r);
            }
            // claim (sometimes by the wrong wallet)
            63..=74 if !pos.is_empty() => {
                let p = pos[rng.range(0, pos.len() as u64 - 1) as usize];
                let u = if rng.chance(15) { (p.owner + 1) % 3 } else { p.owner };
                let (k, t) = (users[u].0.insecure_clone(), users[u].1);
                h.svm.expire_blockhash();
                let r = h.claim(&k, &p.key, &t);
                stats.rec("claim", &r);
            }
            // expire
            75..=82 if !pos.is_empty() => {
                let p = pos[rng.range(0, pos.len() as u64 - 1) as usize];
                let r = h.expire(&series[p.series].key, &p.key);
                stats.rec("expire", &r);
            }
            // withdraw_free (random, often more than free)
            83..=88 => {
                let bal = h.balance(&vault_token_pda());
                let amt = rng.range(1, bal.max(1) + 10 * USDC);
                let r = h.withdraw(&admin_token, amt);
                stats.rec("withdraw_free", &r);
            }
            // fund from whatever the admin holds
            89..=91 => {
                let have = h.balance(&admin_token);
                if have > 0 {
                    let r = h.fund(&admin_token, rng.range(1, have));
                    stats.rec("fund", &r);
                }
            }
            // set_paused
            92..=95 => {
                let p = rng.chance(50);
                let ix = h.ix_set_paused(&admin.pubkey(), p);
                h.svm.expire_blockhash();
                let r = h.send(&[ix], &admin, &[]);
                stats.rec("set_paused", &r);
            }
            // new series
            _ => {
                let s = new_series(&mut h, &mut rng, spot);
                series.push(s);
            }
        }
        h.assert_invariants();
    }

    // Settle everything: past every expiry + grace, expire all Active, claim all Triggered.
    let last = series.iter().map(|s| s.expiry).max().unwrap();
    h.set_time(last + GRACE);
    for p in &pos {
        match h.position(&p.key).status {
            PositionStatus::Active => {
                h.expire(&series[p.series].key, &p.key).expect("final expire");
            }
            PositionStatus::Triggered => {
                let (k, t) = (users[p.owner].0.insecure_clone(), users[p.owner].1);
                h.claim(&k, &p.key, &t).expect("final claim");
            }
            _ => {}
        }
        h.assert_invariants();
    }
    let v = h.vault();
    assert_eq!((v.locked_usdc, v.active_count), (0, 0), "seed {seed:#x}: not fully settled");
    let free = h.balance(&vault_token_pda());
    if free > 0 {
        h.withdraw(&admin_token, free).expect("everything withdrawable after settlement");
    }
    h.assert_invariants();
}

#[allow(clippy::too_many_arguments)]
fn l1_step(
    h: &mut Harness, rng: &mut Rng, stats: &mut Stats, users: &[(Kp, Pubkey)], agent: &Kp, intruder: &Kp,
    series: &[S], pos: &mut Vec<P>, armed: &mut [bool; 3], spot: u64, nonce: &mut u64,
) {
    let u = rng.range(0, 2) as usize;
    let (owner, owner_token) = (users[u].0.insecure_clone(), users[u].1);
    h.svm.expire_blockhash();
    match rng.range(0, 9) {
        // arm: create_or_update_rule + ApproveChecked (sometimes too small, sometimes missing)
        0..=2 => {
            let long = rng.chance(50);
            // mostly plausible rules: liq 0-2% beyond an existing strike of the right kind (as a user whose
            // perp liquidates just past that strike); the rest anywhere 0-30% from spot
            let want = if long { Kind::Down } else { Kind::Up };
            let near: Vec<u64> = series.iter().filter(|s| s.kind == want).map(|s| s.strike).collect();
            let liq = if !near.is_empty() && rng.chance(80) {
                let k = rng.pick(&near);
                let b = rng.range(0, 200);
                if long { k - k * b / 10_000 } else { k + k * b / 10_000 }
            } else {
                let r_bps = rng.range(0, 3_000);
                if long { spot - spot * r_bps / 10_000 } else { spot + spot * r_bps / 10_000 }
            };
            let payout = rng.range(1, 200) * USDC;
            let max_cost = if rng.chance(75) { payout } else { rng.range(1, payout) };
            let now = h.now();
            let expiry = now + rng.range(600, 2 * 86_400) as i64;
            let horizon = rng.pick(&[600u32, 600, 600, 3_600, 28_800]);
            let d = rng.pick(&[300u16, 600, 1_200]);
            let mut ixs = vec![h.ix_rule(&owner.pubkey(), &agent.pubkey(), long, liq, d, horizon, payout, max_cost, expiry)];
            match rng.range(0, 9) {
                0 => {}
                1 => ixs.push(h.ix_approve(&owner.pubkey(), &owner_token, max_cost - 1)),
                _ => ixs.push(h.ix_approve(&owner.pubkey(), &owner_token, max_cost)),
            }
            let r = h.send(&ixs, &owner, &[]);
            if r.is_ok() {
                armed[u] = true;
            }
            stats.rec("arm", &r);
        }
        // revoke: rule + SPL Revoke, or the rule alone
        3 if armed[u] => {
            let r = if rng.chance(70) {
                h.disarm(&owner, &owner_token)
            } else {
                let ix = h.ix_revoke_rule(&owner.pubkey());
                h.send(&[ix], &owner, &[])
            };
            stats.rec("revoke", &r);
        }
        // auto_buy (mostly by the agent, sometimes an intruder; sometimes a stale price)
        _ if armed[u] => {
            // 75%: pick like the keeper (matching kind, strike inside the rule bound); else any series
            let rule = h.rule(&owner.pubkey());
            let fits: Vec<usize> = (0..series.len())
                .filter(|&i| {
                    let s = series[i];
                    if rule.perp_is_long { s.kind == Kind::Down && s.strike >= rule.liq_price } else { s.kind == Kind::Up && s.strike <= rule.liq_price }
                })
                .collect();
            let si = if !fits.is_empty() && rng.chance(75) { rng.pick(&fits) } else { rng.range(0, series.len() as u64 - 1) as usize };
            let age = if rng.chance(10) { rng.range(61, 600) as i64 } else { rng.range(0, 60) as i64 };
            let now = h.now();
            let price = h.sol_price(spot, now - age);
            let signer = if rng.chance(10) { intruder } else { agent };
            let r = h.auto_buy(signer, &owner.pubkey(), &owner_token, &series[si].key, &price, *nonce);
            if r.is_ok() {
                assert_eq!(h.position(&position_pda(&series[si].key, &owner.pubkey(), *nonce)).owner, owner.pubkey());
                pos.push(P { key: position_pda(&series[si].key, &owner.pubkey(), *nonce), series: si, owner: u });
            }
            *nonce += 1;
            stats.rec("auto_buy", &r);
        }
        _ => {}
    }
}

#[test]
fn fuzz_sequences_hold_invariants() {
    let seed: u64 = std::env::var("FUZZ_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(0x7419);
    let n: u64 = std::env::var("FUZZ_SEQUENCES").ok().and_then(|s| s.parse().ok()).unwrap_or(300);
    let mut stats = Stats::default();
    for i in 0..n {
        let s = seed.wrapping_mul(1_000_003).wrapping_add(i);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(s, &mut stats)));
        if r.is_err() {
            panic!("fuzz sequence {i} failed; reproduce with FUZZ_SEED={seed} (sequence seed {s:#x})");
        }
    }
    println!("fuzz: {n} sequences x {STEPS} steps, base seed {seed:#x}");
    for (op, (ok, err)) in &stats.0 {
        println!("  {op:<14} ok {ok:>6}   refused {err:>6}");
    }
    // the fuzz must actually exercise the happy paths, not only refusals
    for op in ["buy", "trigger", "claim", "expire", "withdraw_free", "set_paused", "arm", "revoke", "auto_buy"] {
        assert!(stats.0.get(op).map(|x| x.0).unwrap_or(0) > 0, "{op} never succeeded");
    }
}
