#!/usr/bin/env python3
"""Tripwire pricing reference (run with .venv/bin/python; scipy lives only in .venv).

1. Generates T[i] = round(2*Phi(-i/10)*1e6), i=0..40 with scipy.stats.norm and writes it into
   programs/tripwire/src/math.rs between the GENERATED markers.
2. Mirrors the on-chain INTEGER pricing algorithm exactly (Python ints are arbitrary precision,
   the Rust side uses checked u128) and writes test vectors to tests/vectors/pricing.json.
   Each vector also carries the exact continuous value (math.log / scipy) for comparison.

Usage:  .venv/bin/python scripts/gen_phi_table.py          # regenerate
        .venv/bin/python scripts/gen_phi_table.py --check  # fail if math.rs or vectors are stale
"""
import json
import math
import sys
from pathlib import Path

from scipy.stats import norm

ROOT = Path(__file__).resolve().parent.parent
MATH_RS = ROOT / "programs/tripwire/src/math.rs"
VECTORS = ROOT / "tests/vectors/pricing.json"
BEGIN = "// BEGIN GENERATED PHI TABLE (scripts/gen_phi_table.py, do not edit)"
END = "// END GENERATED PHI TABLE"

ONE = 1_000_000            # 1e6 fixed point (USD, probability, x)
ONE12 = 1_000_000_000_000  # 1e12 internal precision for ln
YEAR = 31_536_000
P_MIN, P_MAX = 10_000, 950_000  # [100, 9500] bps of 1e6


def phi_table():
    return [round(2 * norm.cdf(-i / 10) * ONE) for i in range(41)]


T = phi_table()


def isqrt(n):
    return math.isqrt(n)


def ln_dist_1e12(s, k):
    """A11 symmetric atanh log, kept at 1e12 internally. None = more than 30% away."""
    diff = abs(s - k)
    if diff * 10_000 > s * 3_000:
        return None
    y = diff * ONE12 // (s + k)
    y2 = y * y // ONE12
    y3 = y2 * y // ONE12
    y5 = y3 * y2 // ONE12
    return 2 * (y + y3 // 3 + y5 // 5)


def sigma_sqrt_tau_1e6(sigma_bps, tau_secs):
    sigma_fp = sigma_bps * 100
    sqrt_tau = isqrt(tau_secs * ONE12 // YEAR)
    return max(sigma_fp * sqrt_tau // ONE, 1)


def touch_prob_1e6(s, k, sigma_bps, tau_secs):
    ln = ln_dist_1e12(s, k)
    if ln is None:
        return P_MIN
    x = ln // sigma_sqrt_tau_1e6(sigma_bps, tau_secs)  # ln(1e12)/sst(1e6) -> x in 1e6
    i = x // 100_000
    if i >= 40:
        p = T[40]
    else:
        frac = x % 100_000
        p = T[i] - (T[i] - T[i + 1]) * frac // 100_000  # floor of the drop = p rounded up
    return min(max(p, P_MIN), P_MAX)


def ceil_div(a, b):
    return -(-a // b)


def utilization_mult_bps(locked, payout, vault_balance, max_util_bps):
    if vault_balance == 0:
        return None
    if (locked + payout) * 10_000 > vault_balance * max_util_bps:
        return None
    util = ceil_div((locked + payout) * 10_000, vault_balance)
    if util <= 5_000:
        return 10_000
    return 10_000 + (util - 5_000) * 5_000 // 3_000


def premium(p, payout, mult_bps):
    raw = ceil_div(p * payout * mult_bps, ONE * 10_000)
    cap = payout * 9_500 // 10_000
    return max(min(raw, cap), 10_000)


def fee(prem, fee_bps):
    return ceil_div(prem * fee_bps, 10_000)


def exact_prob(s, k, sigma_bps, tau_secs):
    d = abs(math.log(s / k))
    return 2 * norm.cdf(-d / (sigma_bps / 10_000 * math.sqrt(tau_secs / YEAR)))


def vectors():
    out = []
    spots = [64_418_861, 150_000_000, 1_234_567]  # $64.418861, $150, $1.234567 (1e6 USD)
    dists_bps = [10, 50, 60, 100, 300, 500, 900, 1200, 2000, 2990, 3000, 3010, 4500]
    taus = [600, 3_600, 8 * 3_600, 24 * 3_600, 7 * 86_400]
    sigmas = [3_000, 8_000, 20_000]
    for s in spots:
        for d in dists_bps:
            for kind, k in (("down", s - s * d // 10_000), ("up", s + s * d // 10_000)):
                ln = ln_dist_1e12(s, k)
                for tau in taus:
                    for sig in sigmas:
                        out.append({
                            "spot": s, "strike": k, "kind": kind, "tau": tau, "sigma_bps": sig,
                            "ln_1e12": ln,
                            "ln_exact": abs(math.log(s / k)),
                            "sst_1e6": sigma_sqrt_tau_1e6(sig, tau),
                            "p_1e6": touch_prob_1e6(s, k, sig, tau),
                            "p_exact": exact_prob(s, k, sig, tau),
                        })
    util_cases = []
    for locked, payout, bal in [(0, 1_000_000, 100_000_000), (40_000_000, 10_000_000, 100_000_000),
                                (60_000_000, 10_000_000, 100_000_000), (79_000_000, 1_000_000, 100_000_000),
                                (79_000_000, 1_000_001, 100_000_000), (0, 1, 0), (55_555_555, 3_333_333, 77_777_777)]:
        util_cases.append({"locked": locked, "payout": payout, "balance": bal, "max_util_bps": 8_000,
                           "mult_bps": utilization_mult_bps(locked, payout, bal, 8_000)})
    prem_cases = []
    for p in [10_000, 24_321, 484_000, 950_000]:
        for payout in [1_000_000, 7_777_777, 1_000_000_000]:
            for mult in [10_000, 12_345, 15_000]:
                pr = premium(p, payout, mult)
                prem_cases.append({"p_1e6": p, "payout": payout, "mult_bps": mult, "premium": pr, "fee": fee(pr, 30)})
    return {"table": T, "touch": out, "util": util_cases, "premium": prem_cases}


def render_table():
    rows = ",\n".join("    " + ", ".join(f"{v}" for v in T[i:i + 8]) for i in range(0, 41, 8))
    return f"{BEGIN}\n/// T[i] = round(2*Phi(-i/10)*1e6), i = 0..=40 (scipy.stats.norm).\npub const PHI_TABLE: [u64; 41] = [\n{rows},\n];\n{END}"


def self_check(v):
    """Reference-level sanity: ln parity (A11 test) and the SPEC sanity examples."""
    worst = 0.0
    for r in v["touch"]:
        if r["ln_1e12"] is not None and r["ln_exact"] > 0:
            worst = max(worst, abs(r["ln_1e12"] / ONE12 - r["ln_exact"]) / r["ln_exact"])
    assert worst < 1e-4, f"ln parity {worst}"
    s = 100 * ONE
    ex = {
        "24h 9% down": touch_prob_1e6(s, s * 91 // 100, 8_000, 86_400),
        "8h 9% down": touch_prob_1e6(s, s * 91 // 100, 8_000, 8 * 3_600),
        "1h 0.6% up": touch_prob_1e6(s, s * 1006 // 1000, 8_000, 3_600),
    }
    print(f"ln_dist max relative error vs math.log: {worst:.3e}")
    for name, p in ex.items():
        print(f"sanity {name}: p = {p} / 1e6 = {p / 1e4:.2f}%")


def main():
    check = "--check" in sys.argv
    v = vectors()
    self_check(v)
    src = MATH_RS.read_text()
    a, b = src.index(BEGIN), src.index(END) + len(END)
    new_src = src[:a] + render_table() + src[b:]
    new_vec = json.dumps(v, indent=1) + "\n"
    if check:
        stale = [p for p, new in ((MATH_RS, new_src), (VECTORS, new_vec)) if not p.exists() or p.read_text() != new]
        if stale:
            sys.exit(f"STALE: {', '.join(str(p.relative_to(ROOT)) for p in stale)}; rerun gen_phi_table.py")
        print("phi table and pricing vectors are up to date")
        return
    MATH_RS.write_text(new_src)
    VECTORS.parent.mkdir(parents=True, exist_ok=True)
    VECTORS.write_text(new_vec)
    print(f"wrote PHI_TABLE ({len(T)} entries) into {MATH_RS.relative_to(ROOT)}; "
          f"{len(v['touch'])} touch vectors into {VECTORS.relative_to(ROOT)}")
    print("T =", T)


if __name__ == "__main__":
    main()
