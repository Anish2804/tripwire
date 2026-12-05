# Frontend performance report

Each phase of the UI upgrade is measured with the Phase 0 method (docs/PERF_BASELINE.md) on a local production
build and compared with the baseline. Raw data per phase: docs/perf/<phase>/.

## Phase 1: wallet code on intent, zero layout shift (2026-12-05)
Changes: D91 in docs/DECISIONS.md. Lighthouse: 5 runs per route and preset, `python3 perf/compare.py
docs/perf/baseline/lh_base.json docs/perf/phase1/lh.json`.

**mobile** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 63 → 100 | 634 → **764** | 496 → 52 | 0.744 → 0.000 | 283.9 → 128.1 | 28 → 20 |
| /trade | 86 → 100 | 1843 → 765 | 208 → 53 | 0.224 → 0.000 | 283.9 → 128.1 | 27 → 19 |
| /positions | 95 → 100 | 1820 → 761 | 214 → 57 | 0.000 → 0.000 | 283.9 → 133.2 | 26 → 19 |
| /positions/[pda] | 81 → 100 | 1808 → 762 | 291 → 48 | 0.224 → 0.000 | 286.8 → 130.9 | 28 → 20 |
| /guard | 94 → 100 | 1812 → 762 | 254 → 53 | 0.000 → 0.000 | 283.9 → 128.1 | 24 → 16 |
| /proof | 91 → 100 | 1833 → 761 | 330 → 64 | 0.000 → 0.000 | 283.9 → 128.1 | 26 → 18 |

**desktop** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 75 → 100 | 171 → **577** | 12 → 0 | 1.199 → 0.000 | 283.9 → 128.1 | 28 → 20 |
| /trade | 83 → 100 | 1276 → 569 | 0 → 0 | 0.256 → 0.000 | 283.9 → 128.1 | 27 → 19 |
| /positions | 99 → 100 | 738 → 212 | 0 → 0 | 0.024 → 0.000 | 283.9 → 133.2 | 26 → 19 |
| /positions/[pda] | 77 → 100 | 698 → 504 | 0 → 0 | 0.582 → 0.000 | 286.8 → 130.9 | 28 → 20 |
| /guard | 99 → 100 | 736 → 210 | 0 → 0 | 0.004 → 0.000 | 283.9 → 128.1 | 24 → 16 |
| /proof | 99 → 100 | 741 → 211 | 0 → 0 | 0.012 → 0.000 | 283.9 → 128.1 | 26 → 18 |

Flagged by the script (worse than baseline beyond noise, or CLS > 0): 
 - mobile / lcp_ms: 634 → 764 (noise 43)
 - desktop / lcp_ms: 171 → 577 (noise 4)

Max CLS over all 60 runs: 0.

**Verdict: pass, with one flagged cell explained.** `/` baseline LCP (634 ms mobile, 171 ms desktop) measured a
nearly empty page that redirected in the browser. `/` now serves the /trade page by rewrite, so its LCP equals
/trade's (765 ms mobile, 569 ms desktop, both far better than /trade's baseline). The flag stays in this report
until Phase 3 replaces `/` with a static landing page, which must then beat 634 ms / 171 ms.

**First Load JS (`next build`):** /trade 194 → 110 kB, /guard 203 → 108 kB, /positions 191 → 108 kB,
/positions/[pda] 105 → 105 kB, /proof 111 → 112 kB (the wallet bridge, +1 kB), shared 87.4 → 87.9 kB.

**Interactions (/trade, 3 runs):** expiry chip 18–24 ms (baseline 17–21), strike → quote 246–534 ms (231–776,
one /api/quote request), wallet click → picker 37–57 ms (21–43; now includes loading the wallet chunk on first
click). Long tasks over 50 ms: none during load or interactions.

**Idle (60 s):** CPU 0.03–0.13 % (baseline 0.06–0.19 %), JS heap 2.1–3.1 MB (3.5–4.6 MB), requests per minute
unchanged (/trade 6, /proof 4, /positions/[pda] 2, others 0). No Solana RPC call from the browser while idle.

**API (p50/p95 ms):** unchanged within the public RPC's noise (the routes were not changed); see
docs/perf/phase1/api.json.

**Wallet behaviour checked in a browser (Playwright, no wallet extension):** Connect loads the wallet chunk and
opens the picker (Phantom, Solflare); picking a strike pre-loads it; a remembered wallet loads it after idle; no
console errors. Signing with a real Phantom/Solflare extension was not exercised by these runs [UNVERIFIED until
a manual check]; the adapter state the pages use is the adapter's own object, passed through unchanged.
