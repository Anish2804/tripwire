//! Pricing: Rust integer math vs the Python reference (scripts/gen_phi_table.py, scipy) and vs the
//! exact continuous formula. Vectors: tests/vectors/pricing.json (regenerate with the script).
use serde_json::Value;
use tripwire::math::*;

fn vectors() -> Value {
    serde_json::from_str(include_str!("vectors/pricing.json")).expect("vectors json")
}

fn u(v: &Value) -> u64 {
    v.as_u64().expect("u64")
}

#[test]
fn phi_table_matches_scipy() {
    let v = vectors();
    let t: Vec<u64> = v["table"].as_array().unwrap().iter().map(u).collect();
    assert_eq!(t.len(), 41);
    assert_eq!(t.as_slice(), PHI_TABLE.as_slice());
    assert!(PHI_TABLE.windows(2).all(|w| w[0] > w[1]), "table strictly decreasing");
}

#[test]
fn touch_vectors_match_python_reference() {
    let v = vectors();
    let rows = v["touch"].as_array().unwrap();
    assert!(rows.len() > 1_000);
    let (mut worst_ln, mut worst_p_vs_py) = (0f64, 0f64);
    for r in rows {
        let (s, k, tau, sig) = (u(&r["spot"]), u(&r["strike"]), u(&r["tau"]), u(&r["sigma_bps"]) as u32);
        let ln = ln_dist_1e12(s, k).unwrap();
        match r["ln_1e12"].as_u64() {
            None => assert!(ln.is_none(), "{r}"),
            Some(py) => {
                let ln = ln.expect("within 30%");
                assert_eq!(ln, py as u128, "ln mismatch {r}");
                // A11: ln_dist matches math.log(S/K) within 0.01% for distances up to 30%
                let exact = r["ln_exact"].as_f64().unwrap();
                let rel = (ln as f64 / 1e12 - exact).abs() / exact;
                worst_ln = worst_ln.max(rel);
                assert!(rel < 1e-4, "ln rel err {rel} {r}");
            }
        }
        assert_eq!(sigma_sqrt_tau_1e6(sig, tau).unwrap(), u(&r["sst_1e6"]) as u128, "sst {r}");
        let p = touch_prob_1e6(s, k, sig, tau).unwrap();
        let py = u(&r["p_1e6"]);
        let rel = (p as f64 - py as f64).abs() / py as f64;
        worst_p_vs_py = worst_p_vs_py.max(rel);
        assert!(rel <= 0.0005, "p {p} vs python {py} ({r})"); // SPEC: within 0.05%
    }
    println!("max ln rel err vs math.log: {worst_ln:.3e}; max p rel diff vs Python reference: {worst_p_vs_py:.3e}");
}

#[test]
fn touch_prob_vs_exact_formula_is_vault_favouring() {
    // Linear interpolation of the convex 2*Phi(-x) overstates p, so the integer price should not
    // undercut the continuous model (beyond 1 unit of rounding + the sqrt/sigma floor effect).
    let v = vectors();
    let mut worst_under = 0f64;
    let mut worst_over = 0f64;
    for r in v["touch"].as_array().unwrap() {
        let p = u(&r["p_1e6"]) as f64 / 1e6;
        let exact = r["p_exact"].as_f64().unwrap();
        if r["ln_1e12"].is_null() || !(0.0105..=0.94).contains(&exact) {
            continue; // clamped regions
        }
        let rel = (p - exact) / exact;
        worst_under = worst_under.min(rel);
        worst_over = worst_over.max(rel);
    }
    println!("p vs exact continuous model: worst under {worst_under:.3e}, worst over {worst_over:.3e}");
    assert!(worst_under > -2e-4, "integer price undercuts the model by {worst_under}");
    assert!(worst_over < 0.02, "integer price exceeds the model by {worst_over}");
}

#[test]
fn spec_sanity_examples() {
    let s = 100_000_000u64; // $100
    let p24 = touch_prob_1e6(s, s * 91 / 100, 8_000, 86_400).unwrap();
    let p8 = touch_prob_1e6(s, s * 91 / 100, 8_000, 8 * 3_600).unwrap();
    let p1 = touch_prob_1e6(s, s * 1006 / 1000, 8_000, 3_600).unwrap();
    println!("24h 9%: {p24}  8h 9%: {p8}  1h 0.6%: {p1}  (1e6 = 100%)");
    assert!((23_500..=25_000).contains(&p24), "24h 9% ~2.4%: {p24}");
    assert_eq!(p8, P_MIN, "8h 9% hits the 1% floor");
    assert!((475_000..=490_000).contains(&p1), "1h 0.6% ~48%: {p1}");
}

#[test]
fn monotonic_in_distance_and_time() {
    let s = 64_418_861u64;
    for sigma in [3_000u32, 8_000, 20_000] {
        for tau in [600u64, 3_600, 28_800, 86_400, 604_800] {
            let mut prev_down = u64::MAX;
            let mut prev_up = u64::MAX;
            for d_bps in 1..=3_100u64 {
                let down = touch_prob_1e6(s, s - s * d_bps / 10_000, sigma, tau).unwrap();
                let up = touch_prob_1e6(s, s + s * d_bps / 10_000, sigma, tau).unwrap();
                assert!(down <= prev_down, "down not monotone at {d_bps} bps");
                assert!(up <= prev_up, "up not monotone at {d_bps} bps");
                prev_down = down;
                prev_up = up;
            }
        }
        for d_bps in [50u64, 100, 300, 900, 2_000] {
            let k = s - s * d_bps / 10_000;
            let mut prev = 0;
            for tau in (600..=604_800u64).step_by(600) {
                let p = touch_prob_1e6(s, k, sigma, tau).unwrap();
                assert!(p >= prev, "not monotone in time at tau={tau}");
                prev = p;
            }
        }
    }
}

#[test]
fn monotonic_in_sigma() {
    // Phase 1: touch probability never falls when volatility rises (all else equal), both kinds.
    let s = 64_418_861u64;
    for tau in [600u64, 3_600, 28_800, 86_400, 604_800] {
        for d_bps in [10u64, 50, 60, 100, 300, 500, 900, 1_200, 2_000, 2_990] {
            let (kd, ku) = (s - s * d_bps / 10_000, s + s * d_bps / 10_000);
            let (mut prev_down, mut prev_up) = (0u64, 0u64);
            for sigma in (3_000u32..=20_000).step_by(50) {
                let down = touch_prob_1e6(s, kd, sigma, tau).unwrap();
                let up = touch_prob_1e6(s, ku, sigma, tau).unwrap();
                assert!(down >= prev_down, "down not monotone in sigma at {sigma} (d={d_bps}, tau={tau})");
                assert!(up >= prev_up, "up not monotone in sigma at {sigma} (d={d_bps}, tau={tau})");
                prev_down = down;
                prev_up = up;
            }
        }
    }
}

#[test]
fn clamps_and_far_strikes() {
    let s = 64_418_861u64;
    assert_eq!(touch_prob_1e6(s, s, 8_000, 3_600).unwrap(), P_MAX, "at the money clamps to 95%");
    assert_eq!(touch_prob_1e6(s, s * 69 / 100, 20_000, 604_800).unwrap(), P_MIN, ">30% away -> floor");
    assert_eq!(touch_prob_1e6(s, s * 131 / 100, 20_000, 604_800).unwrap(), P_MIN, ">30% away -> floor");
    assert_eq!(touch_prob_1e6(s, s * 80 / 100, 3_000, 600).unwrap(), P_MIN, "x >= 4 -> floor");
    assert!(ln_dist_1e12(0, 1).is_err() && ln_dist_1e12(1, 0).is_err());
}

#[test]
fn utilisation_and_premium_vectors_match_python() {
    let v = vectors();
    for r in v["util"].as_array().unwrap() {
        let got = utilization_mult_bps(u(&r["locked"]), u(&r["payout"]), u(&r["balance"]), u(&r["max_util_bps"]) as u16);
        match r["mult_bps"].as_u64() {
            None => assert!(got.is_err(), "{r} should revert"),
            Some(m) => assert_eq!(got.unwrap(), m as u128, "{r}"),
        }
    }
    for r in v["premium"].as_array().unwrap() {
        let pr = premium(u(&r["p_1e6"]), u(&r["payout"]), u(&r["mult_bps"]) as u128).unwrap();
        assert_eq!(pr, u(&r["premium"]), "{r}");
        assert_eq!(fee(pr, 30).unwrap(), u(&r["fee"]), "{r}");
    }
}

#[test]
fn utilisation_cap_is_exact() {
    let bal = 100_000_000u64;
    assert_eq!(utilization_mult_bps(0, 50_000_000, bal, 8_000).unwrap(), 10_000);
    assert_eq!(utilization_mult_bps(0, 80_000_000, bal, 8_000).unwrap(), 15_000);
    assert!(utilization_mult_bps(0, 80_000_001, bal, 8_000).is_err(), "1 unit over 80% must revert");
    assert!(utilization_mult_bps(0, 1, 0, 8_000).is_err(), "empty vault must revert");
    assert_eq!(utilization_mult_bps(60_000_000, 5_000_000, bal, 8_000).unwrap(), 12_500);
}

#[test]
fn premium_rounding_floor_and_cap() {
    // rounds up
    assert_eq!(premium(10_000, 1_000_001, 10_000).unwrap(), 10_001);
    // minimum 0.01 USDC
    assert_eq!(premium(10_000, 1_000_000, 10_000).unwrap(), 10_000);
    // cap at 95% of payout
    assert_eq!(premium(950_000, 1_000_000, 15_000).unwrap(), 950_000);
    // fee rounds up
    assert_eq!(fee(10_001, 30).unwrap(), 31);
    assert_eq!(fee(10_000, 30).unwrap(), 30);
    // full quote at max size stays in range
    let q = quote(64_418_861, 58_620_164, 8_000, 86_400, 1_000_000_000, 0, 10_000_000_000, 8_000, 30).unwrap();
    assert!(q.premium >= 10_000 && q.premium <= 950_000_000 && q.fee >= 1, "{q:?}");
}

#[test]
fn pyth_scaling() {
    assert_eq!(pyth_to_usd_1e6(6_418_861_440, -8).unwrap(), 64_188_614); // floor
    assert_eq!(pyth_to_usd_1e6(64, 0).unwrap(), 64_000_000);
    assert_eq!(pyth_to_usd_1e6(64_188_614, -6).unwrap(), 64_188_614);
    assert!(pyth_to_usd_1e6(0, -8).is_err());
    assert!(pyth_to_usd_1e6(-1, -8).is_err());
    assert!(pyth_to_usd_1e6(i64::MAX, 30).is_err(), "overflow is an error, not a wrap");
    assert_eq!(pyth_to_usd_1e6(1, -40).unwrap(), 0);
}

#[test]
fn isqrt_is_exact_floor() {
    let mut x: u128 = 0x9E37_79B9_7F4A_7C15;
    for n in (0..2_000u128).chain([u64::MAX as u128, u128::MAX >> 2, 31_536_000 * 1_000_000_000_000]) {
        let r = isqrt(n);
        assert!(r * r <= n && (r + 1) * (r + 1) > n, "isqrt({n}) = {r}");
        x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        let m = x >> 64;
        let r = isqrt(m);
        assert!(r * r <= m && (r + 1) * (r + 1) > m);
    }
}
