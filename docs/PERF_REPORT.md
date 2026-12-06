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


## Design system: tokens, dark theme, accessible colours, conservative money display (2026-12-05)
Changes: D92 in docs/DECISIONS.md. `python3 perf/compare.py docs/perf/baseline/lh_base.json docs/perf/design-system/lh.json`.

**mobile** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 63 → 100 | 634 → **765** | 496 → 54 | 0.744 → 0.000 | 283.9 → 129.1 | 28 → 20 |
| /trade | 86 → 100 | 1843 → 764 | 208 → 53 | 0.224 → 0.000 | 283.9 → 129.1 | 27 → 19 |
| /positions | 95 → 100 | 1820 → 761 | 214 → 60 | 0.000 → 0.000 | 283.9 → 134.4 | 26 → 19 |
| /positions/[pda] | 81 → 100 | 1808 → 762 | 291 → 53 | 0.224 → 0.000 | 286.8 → 132.1 | 28 → 20 |
| /guard | 94 → 100 | 1812 → 760 | 254 → 59 | 0.000 → 0.000 | 283.9 → 129.1 | 24 → 16 |
| /proof | 91 → 100 | 1833 → 760 | 330 → 50 | 0.000 → 0.000 | 283.9 → 129.1 | 26 → 18 |

**desktop** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 75 → 100 | 171 → **570** | 12 → 0 | 1.199 → 0.000 | 283.9 → 129.1 | 28 → 20 |
| /trade | 83 → 100 | 1276 → 571 | 0 → 0 | 0.256 → 0.000 | 283.9 → 129.1 | 27 → 19 |
| /positions | 99 → 100 | 738 → 210 | 0 → 0 | 0.024 → 0.000 | 283.9 → 134.4 | 26 → 19 |
| /positions/[pda] | 77 → 100 | 698 → 501 | 0 → 0 | 0.582 → 0.000 | 286.8 → 132.1 | 28 → 20 |
| /guard | 99 → 100 | 736 → 210 | 0 → 0 | 0.004 → 0.000 | 283.9 → 129.1 | 24 → 16 |
| /proof | 99 → 100 | 741 → 209 | 0 → 0 | 0.012 → 0.000 | 283.9 → 129.1 | 26 → 18 |

Flagged by the script (worse than baseline beyond noise, or CLS > 0): 
 - mobile / lcp_ms: 634 → 765 (noise 43)
 - desktop / lcp_ms: 171 → 570 (noise 4)

Max CLS over all 60 runs: 0. Lowest single score: 97 (mobile `/`, one run; median 100). The `/` LCP flag is the same
one explained under Phase 1 (rewrite to /trade; Phase 3 replaces it).

**First Load JS (`next build`):** unchanged within 1 kB: /trade 110, /guard 109 (+1, theme toggle), /positions 108,
/positions/[pda] 105, /proof 112, shared 87.9 kB. JS transferred +0.9 KB per route (theme toggle and kit). No web
font (system font stack, 0 bytes). No new dependency.

**Layout shift found and fixed during this gate:** desktop /trade had CLS 0.0001 in 10 of 10 runs because a strike
row's refusal sentence changed length when the live price moved ("SOL is within 0.5%..." to "SOL has already
crossed..."), re-wrapping the row. The ladder now shows a fixed one-line label per refusal code (full sentence on
hover and in the ticket); after the fix CLS was 0 in all 60 runs.

**Accessibility (axe-core 4.14.1 via Playwright, WCAG 2.0/2.1 A and AA rules, 390 px wide, light and dark):**
/trade, /positions, /guard, /proof and /positions/[pda]: 0 violations in both themes (10 of 10 page/theme pairs).
Fixed to get there: links inside text are underlined (were colour-only), a utilisation bar's label got a role,
and the faded (60% opacity) estimate list on a refused strike was restored to full contrast. Colour pairs were also
checked by formula: every text colour is at least 4.5:1 on paper, wash and its tinted background in both themes.


## UI Phase 2: /trade redesign and the Tripwire chart (2026-12-05)
Changes: D93 in docs/DECISIONS.md. Final build, `python3 perf/compare.py docs/perf/baseline/lh_base.json docs/perf/phase2/lh_final.json`:

**mobile** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 63 → 96 | 634 → **765** | 496 → 214 | 0.744 → 0.000 | 283.9 → 132.5 | 28 → 21 |
| /trade | 86 → 99 | 1843 → 763 | 208 → 120 | 0.224 → 0.000 | 283.9 → 132.5 | 27 → 20 |
| /positions | 95 → 100 | 1820 → 760 | 214 → 89 | 0.000 → 0.000 | 283.9 → 135.8 | 26 → 20 |
| /positions/[pda] | 81 → 99 | 1808 → 765 | 291 → 122 | 0.224 → 0.000 | 286.8 → 135.5 | 28 → 21 |
| /guard | 94 → 99 | 1812 → 764 | 254 → 93 | 0.000 → 0.000 | 283.9 → 132.5 | 24 → 17 |
| /proof | 91 → 98 | 1833 → 763 | 330 → 156 | 0.000 → 0.000 | 283.9 → 132.5 | 26 → 19 |

**desktop** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 75 → 100 | 171 → **534** | 12 → 0 | 1.199 → 0.000 | 283.9 → 132.5 | 28 → 21 |
| /trade | 83 → 100 | 1276 → 533 | 0 → 0 | 0.256 → 0.000 | 283.9 → 132.5 | 27 → 20 |
| /positions | 99 → 100 | 738 → 211 | 0 → 0 | 0.024 → 0.000 | 283.9 → 135.8 | 26 → 20 |
| /positions/[pda] | 77 → 100 | 698 → 533 | 0 → 0 | 0.582 → 0.000 | 286.8 → 135.5 | 28 → 21 |
| /guard | 99 → 100 | 736 → 212 | 0 → 0 | 0.004 → 0.000 | 283.9 → 132.5 | 24 → 17 |
| /proof | 99 → 100 | 741 → 213 | 0 → 0 | 0.012 → 0.000 | 283.9 → 132.5 | 26 → 19 |

Flagged by the script (worse than baseline beyond noise, or CLS > 0): 
 - mobile / lcp_ms: 634 → 765 (noise 43)
 - desktop / lcp_ms: 171 → 534 (noise 4)

Max CLS over all 60 runs: 0. Lowest single score: 95. The `/` LCP flag is the one explained under Phase 1.

**TBT and machine load (stated plainly):** the final run's mobile TBT (89–214 ms medians) is higher than an hour
earlier on the same chart code (`docs/perf/phase2/lh_quiet.json`, mobile medians below), on every route, including
/proof and /positions/[pda], which this phase did not change. During the final run the machine's load average was
about 1.2: an unrelated Docker Kafka container's health check starts a Java process every few seconds (seen at 98%
CPU in `ps`). All TBT medians in both runs are below the baseline's. Earlier run, mobile:

**mobile** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 63 → 100 | 634 → **761** | 496 → 70 | 0.744 → 0.000 | 283.9 → 132.5 | 28 → 21 |
| /trade | 86 → 100 | 1843 → 760 | 208 → 52 | 0.224 → 0.000 | 283.9 → 132.5 | 27 → 20 |
| /positions | 95 → 100 | 1820 → 761 | 214 → 60 | 0.000 → 0.000 | 283.9 → 135.8 | 26 → 20 |
| /positions/[pda] | 81 → 100 | 1808 → 761 | 291 → 65 | 0.224 → 0.000 | 286.8 → 135.5 | 28 → 21 |
| /guard | 94 → 100 | 1812 → 762 | 254 → 54 | 0.000 → 0.000 | 283.9 → 132.5 | 24 → 17 |
| /proof | 91 → 100 | 1833 → 760 | 330 → 56 | 0.000 → 0.000 | 283.9 → 132.5 | 26 → 19 |

**First Load JS (`next build`):** /trade 110 → 115 kB (chart, price history, countdown), /guard 109 → 112, /positions
108 → 111 (price bar), /positions/[pda] 105 → 106, /proof 112, shared 87.9 kB. JS transferred per route +3.5 KB
(129.0 → 132.5). No library: the chart is ~150 lines of SVG/HTML. Against the 284 KB baseline every route still
transfers less than half.

**Interactions (/trade, 3 runs; `docs/perf/phase2/interact.json`):** expiry click 16–18 ms (baseline 17–21), strike
→ quote 284–618 ms (baseline 231–776; one /api/quote request, now debounced 250 ms instead of 300), wallet click →
picker 27–35 ms (baseline 21–43). No long task over 50 ms during load or interactions. The script's selectors were
updated for the new markup (strike rail; it now waits for the first quote, then times a second strike's quote).

**Idle (60 s):** requests per minute unchanged on every route (/trade 4 markets + 2 Phoenix; /proof 4;
/positions/[pda] 2; others 0). /trade idle CPU 0.11% (baseline 0.14%, Phase 1 0.11%). JS heap 2.2–3.2 MB (baseline
3.5–4.6). An intermediate build measured 0.25% on /trade: a seconds countdown repainted every second; the
countdown now has minute resolution (series close to new buys 10 minutes before expiry), measured 0.10%.

**Layout shift found and fixed during this gate:** the mobile sticky Buy bar shifted when its label changed while
data loaded (two causes: the label wrapped inside a fixed-width button, and the centred text moved). The bar now
has a fixed size and a label that does not change during load (not connected: "Connect wallet to buy", always
enabled). Chart labels and the spot marker move with CSS transforms, which are not layout shifts.

**Accessibility:** axe-core, WCAG 2.0/2.1 A+AA rules, 390 px, light and dark: 0 violations on /trade, /positions,
/guard, /proof, /positions/[pda]. The chart has a text alternative (role="img" with a full sentence: spot, strike,
distance, payout, expiry, and the range of recorded prices).


## UI Phase 3: pages (landing, positions, proof explorer timeline, guard, proof) and a cheaper default strike (2026-12-05)
Changes: D94 in docs/DECISIONS.md. `python3 perf/compare.py docs/perf/baseline/lh_base.json docs/perf/phase3/lh.json`:

**mobile** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 63 → 96 | 634 → **782** | 496 → 210 | 0.744 → 0.000 | 283.9 → 134.9 | 28 → 19 |
| /trade | 86 → 99 | 1843 → 764 | 208 → 100 | 0.224 → 0.000 | 283.9 → 134.9 | 27 → 21 |
| /positions | 95 → 99 | 1820 → 766 | 214 → 107 | 0.000 → 0.000 | 283.9 → 139.1 | 26 → 21 |
| /positions/[pda] | 81 → 98 | 1808 → 767 | 291 → 150 | 0.224 → 0.000 | 286.8 → 138.8 | 28 → 22 |
| /guard | 94 → 99 | 1812 → 767 | 254 → 125 | 0.000 → 0.000 | 283.9 → 134.9 | 24 → 18 |
| /proof | 91 → 99 | 1833 → 766 | 330 → 113 | 0.000 → 0.000 | 283.9 → 134.9 | 26 → 21 |

**desktop** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 75 → 100 | 171 → **214** | 12 → 0 | 1.199 → 0.000 | 283.9 → 134.9 | 28 → 20 |
| /trade | 83 → 100 | 1276 → 608 | 0 → 0 | 0.256 → 0.000 | 283.9 → 134.9 | 27 → 21 |
| /positions | 99 → 100 | 738 → 214 | 0 → 0 | 0.024 → 0.000 | 283.9 → 139.1 | 26 → 21 |
| /positions/[pda] | 77 → 100 | 698 → 525 | 0 → 0 | 0.582 → 0.000 | 286.8 → 138.8 | 28 → 22 |
| /guard | 99 → 100 | 736 → 214 | 0 → 0 | 0.004 → 0.000 | 283.9 → 134.9 | 24 → 18 |
| /proof | 99 → 100 | 741 → 217 | 0 → 0 | 0.012 → 0.000 | 283.9 → 134.9 | 26 → 21 |

Flagged by the script (worse than baseline beyond noise, or CLS > 0): 
 - mobile / lcp_ms: 634 → 782 (noise 43)
 - desktop / lcp_ms: 171 → 214 (noise 4)

Max CLS over all 60 runs: 0. Machine load average during the run: 1.25 at the start, 2.28 at the end (the unrelated
Docker Kafka health check). Five single mobile runs scored 75–89 with TBT 454–1323 ms, including TBT 1323 ms on `/`,
a page with almost no JavaScript of its own: load spikes. Medians above.

**`/` LCP is still flagged, and this phase did not fix it.** `/` is now a real page (Server Component, ISR 60 s), and
its LCP is the same first-paint floor as every other route (mobile ~765–780 ms, desktop ~214 ms). Lighthouse's LCP
breakdown for `/` (`node perf/lcp_detail.mjs http://localhost:3000/`): LCP = FCP = 764 ms, TTFB 10 ms, element render
delay 116 ms; LCP element is the intro paragraph. The floor is the HTML plus one 5 KB (gzip) render-blocking
stylesheet under Lighthouse's simulated slow 4G. The 634 ms / 171 ms baseline measured a near-empty page that then
redirected in the browser to /trade (baseline /trade LCP 1843 ms mobile). Going below the floor needs inlined CSS;
Next 14's `optimizeCss` (critters) targets the pages router, so it was not forced in.

**TBT A/B under identical load** (`node perf/ab_tbt.mjs <Phase 2 build> <Phase 3 build> 9 /proof /positions`,
alternating builds run by run): /proof median 212 vs 220 ms; /positions 148 vs 85 ms. No regression attributable to
this phase; the variance is the machine (single runs 40–479 ms).

**First Load JS:** / 103 kB (Server Component; header island only), /trade 116, /guard 112, /positions 112,
/positions/[pda] 107, /proof 114, shared 87.9 kB. JS transferred per route 134.9–139.1 KB (baseline 284): +2.4 KB vs
Phase 2 is Next's prefetch of the larger /proof and /positions page chunks via header links. The deployment JSON is
tree-shaken (only the TEST USDC mint is in the /proof chunk; checked in the built file).

**Interactions (/trade, 3 runs):** expiry click 26–37 ms, strike → quote 277–293 ms, wallet click → picker 71–160 ms
in the full run; re-measured alone (4 runs, `wallet_time`): 34–48 ms with the wallet code preloaded by the strike
click. Long tasks: 2 during one load (run 1, under load), none during interactions.

**Idle (60 s):** requests per minute unchanged except `/`: 0 (it served /trade before: 6). /trade idle CPU 0.16%
(full run) and 0.139–0.16% alone, against baseline 0.14% and Phase 2's 0.10–0.11% measured at a quieter time. DOM
mutations while idle are only the poll updates (19 in 20 s, none per second). Stated as measured: equal to the
baseline, not better.

**Accessibility:** axe-core WCAG 2.0/2.1 A+AA, 390 px, light and dark, 7 views (/, /trade, /positions,
/positions?owner=<keeper test wallet>, /guard, /proof, /positions/[pda]): 0 violations (one fixed during the gate:
a wallet link inside a span relied on colour; links in spans are now underlined).

After the gate one sentence of the landing page's step 2 was changed (text only, in a card; "Levels far from the
price cost little; close ones cost a lot"), and the app was rebuilt by npm run verify.


## UI Phase 4: transaction stepper, pre-buy balance check, wallet guidance (2026-12-05)
Changes: D95 in docs/DECISIONS.md. `python3 perf/compare.py docs/perf/baseline/lh_base.json docs/perf/phase4/lh.json`:

**mobile** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 63 → 100 | 634 → **760** | 496 → 77 | 0.744 → 0.000 | 283.9 → 137.1 | 28 → 19 |
| /trade | 86 → 100 | 1843 → 760 | 208 → 67 | 0.224 → 0.000 | 283.9 → 137.1 | 27 → 21 |
| /positions | 95 → 100 | 1820 → 763 | 214 → 68 | 0.000 → 0.000 | 283.9 → 141.3 | 26 → 21 |
| /positions/[pda] | 81 → 100 | 1808 → 765 | 291 → 86 | 0.224 → 0.000 | 286.8 → 141.0 | 28 → 22 |
| /guard | 94 → 100 | 1812 → 759 | 254 → 84 | 0.000 → 0.000 | 283.9 → 137.1 | 24 → 18 |
| /proof | 91 → 98 | 1833 → 761 | 330 → 152 | 0.000 → 0.000 | 283.9 → 137.1 | 26 → 21 |

**desktop** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 75 → 100 | 171 → **212** | 12 → 0 | 1.199 → 0.000 | 283.9 → 137.1 | 28 → 20 |
| /trade | 83 → 100 | 1276 → 539 | 0 → 0 | 0.256 → 0.000 | 283.9 → 137.1 | 27 → 21 |
| /positions | 99 → 100 | 738 → 209 | 0 → 0 | 0.024 → 0.000 | 283.9 → 141.3 | 26 → 21 |
| /positions/[pda] | 77 → 100 | 698 → 514 | 0 → 0 | 0.582 → 0.000 | 286.8 → 141.0 | 28 → 22 |
| /guard | 99 → 100 | 736 → 212 | 0 → 0 | 0.004 → 0.000 | 283.9 → 137.1 | 24 → 18 |
| /proof | 99 → 100 | 741 → 210 | 0 → 0 | 0.012 → 0.000 | 283.9 → 137.1 | 26 → 21 |

Flagged by the script (worse than baseline beyond noise, or CLS > 0): 
 - mobile / lcp_ms: 634 → 760 (noise 43)
 - desktop / lcp_ms: 171 → 212 (noise 4)

Max CLS over all 60 runs: 0; lowest single score 97 (load average 1.1–1.7 during the run). `/` LCP: the same
first-paint floor explained in Phase 3, unchanged.

**First Load JS:** / 103 kB, /trade 117 (+1), /guard 113 (+1), /positions 112, /positions/[pda] 107, /proof 114,
shared 87.9 kB. JS transferred per route 137.1–141.3 KB (+2.2 KB vs Phase 3: the prefetched /trade and /guard chunks
now carry the stepper; baseline 284).

**Interactions (/trade, 3 runs):** expiry click 15–18 ms, strike → quote 284–582 ms, wallet click → picker 28–34 ms;
no long tasks. **Idle (60 s):** requests per minute identical to Phase 3 on every route; idle CPU 0.02–0.08%.
The pre-buy balance read happens only on a Buy press, so it does not appear in these idle numbers.

**Accessibility:** axe WCAG 2.1 AA, 7 views × light/dark: 0 violations. Wallet picker order checked in the built
app (Playwright, no extension installed): Solflare, Phantom.

Not exercised here: the stepper and pre-buy check with a real wallet extension (signing needs one). They run on
the same code path as before (buildSignSend unchanged); a by-hand test with Phantom or Solflare is still pending.


## UI Phase 5: responsive pass, 390 / 768 / 1440, light and dark (2026-12-05)
Changes: D96 in docs/DECISIONS.md. `node perf/responsive.mjs http://localhost:3000 docs/screens`: 0 of 36 views
flagged after the fixes (before: 14, plus 2 table overflows the checker learned to catch). Screenshots: docs/screens/.

`python3 perf/compare.py docs/perf/baseline/lh_base.json docs/perf/phase5/lh.json`:

**mobile** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 63 → 100 | 634 → **761** | 496 → 56 | 0.744 → 0.000 | 283.9 → 137.1 | 28 → 19 |
| /trade | 86 → 100 | 1843 → 759 | 208 → 52 | 0.224 → 0.000 | 283.9 → 137.1 | 27 → 21 |
| /positions | 95 → 100 | 1820 → 759 | 214 → 58 | 0.000 → 0.000 | 283.9 → 141.4 | 26 → 21 |
| /positions/[pda] | 81 → 100 | 1808 → 760 | 291 → 54 | 0.224 → 0.000 | 286.8 → 141.1 | 28 → 22 |
| /guard | 94 → 100 | 1812 → 758 | 254 → 63 | 0.000 → 0.000 | 283.9 → 137.1 | 24 → 18 |
| /proof | 91 → 100 | 1833 → 759 | 330 → 54 | 0.000 → 0.000 | 283.9 → 137.1 | 26 → 21 |

**desktop** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 75 → 100 | 171 → **212** | 12 → 0 | 1.199 → 0.000 | 283.9 → 137.1 | 28 → 20 |
| /trade | 83 → 100 | 1276 → 537 | 0 → 0 | 0.256 → 0.000 | 283.9 → 137.1 | 27 → 21 |
| /positions | 99 → 100 | 738 → 211 | 0 → 0 | 0.024 → 0.000 | 283.9 → 141.4 | 26 → 21 |
| /positions/[pda] | 77 → 100 | 698 → 500 | 0 → 0 | 0.582 → 0.000 | 286.8 → 141.1 | 28 → 22 |
| /guard | 99 → 100 | 736 → 211 | 0 → 0 | 0.004 → 0.000 | 283.9 → 137.1 | 24 → 18 |
| /proof | 99 → 100 | 741 → 210 | 0 → 0 | 0.012 → 0.000 | 283.9 → 137.1 | 26 → 21 |

Flagged by the script (worse than baseline beyond noise, or CLS > 0): 
 - mobile / lcp_ms: 634 → 761 (noise 43)
 - desktop / lcp_ms: 171 → 212 (noise 4)

Max CLS over all 60 runs: 0; lowest single score 99 (load average 0.7–1.2, a quiet machine). `/` LCP: the
first-paint floor explained in Phase 3, unchanged.

**Interactions (/trade, 3 runs):** expiry click 15–20 ms, strike → quote 282–549 ms, wallet click → picker 29–41 ms;
no long tasks. **Idle (60 s):** requests per minute identical to Phase 3 and 4 on every route; idle CPU 0.02–0.11%.
**Accessibility:** axe WCAG 2.1 AA, 7 views × light/dark: 0 violations. `npm run verify`: OK, Rust 73 passed.


## UI Phase 6: final verification of HEAD vs the Phase 0 baseline (2026-12-05)
Build: `npm run build` exit 0. First Load JS: / 103 kB, /trade 117, /guard 113, /positions 112,
/positions/[pda] 107, /proof 114, shared 87.9 kB. `python3 perf/compare.py docs/perf/baseline/lh_base.json docs/perf/final/lh.json`
(noise floor = baseline max − min per cell):

**mobile** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 63 → 100 | 634 → **765** | 496 → 64 | 0.744 → 0.000 | 283.9 → 137.1 | 28 → 19 |
| /trade | 86 → 100 | 1843 → 763 | 208 → 62 | 0.224 → 0.000 | 283.9 → 137.1 | 27 → 21 |
| /positions | 95 → 100 | 1820 → 760 | 214 → 54 | 0.000 → 0.000 | 283.9 → 141.4 | 26 → 21 |
| /positions/[pda] | 81 → 100 | 1808 → 762 | 291 → 58 | 0.224 → 0.000 | 286.8 → 141.1 | 28 → 22 |
| /guard | 94 → 100 | 1812 → 759 | 254 → 77 | 0.000 → 0.000 | 283.9 → 137.1 | 24 → 18 |
| /proof | 91 → 100 | 1833 → 760 | 330 → 77 | 0.000 → 0.000 | 283.9 → 137.1 | 26 → 21 |

**desktop** (median of 5 runs; before → after; noise = baseline max − min)

| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |
|---|---|---|---|---|---|---|
| / | 75 → 100 | 171 → **211** | 12 → 0 | 1.199 → 0.000 | 283.9 → 137.1 | 28 → 20 |
| /trade | 83 → 100 | 1276 → 538 | 0 → 0 | 0.256 → 0.000 | 283.9 → 137.1 | 27 → 21 |
| /positions | 99 → 100 | 738 → 210 | 0 → 0 | 0.024 → 0.000 | 283.9 → 141.4 | 26 → 21 |
| /positions/[pda] | 77 → 100 | 698 → 502 | 0 → 0 | 0.582 → 0.000 | 286.8 → 141.1 | 28 → 22 |
| /guard | 99 → 100 | 736 → 208 | 0 → 0 | 0.004 → 0.000 | 283.9 → 137.1 | 24 → 18 |
| /proof | 99 → 100 | 741 → 210 | 0 → 0 | 0.012 → 0.000 | 283.9 → 137.1 | 26 → 21 |

Flagged by the script (worse than baseline beyond noise, or CLS > 0): 
 - mobile / lcp_ms: 634 → 765 (noise 43)
 - desktop / lcp_ms: 171 → 211 (noise 4)

Max CLS over all 60 runs: 0. Lowest single run: 92 (load average 1.2–1.4; medians all 100).

**Verdict per metric (median vs baseline):**
- Score: better on every route.
- CLS: 0 on every route (baseline up to 1.199).
- JS transferred: 137–141 KB on every route (baseline 284–287).
- Requests: 18–22 (baseline 24–28).
- TBT: better or equal on every route.
- LCP: better on every route except `/`, and **`/` is worse: 634 → 765 ms mobile, 171 → 211 ms desktop. Not fixed.**
  - The baseline `/` was an empty page redirecting to /trade (whose LCP was 1843 ms). The new `/` has the same
    first-paint floor as every route.
  - The available fix, Next's `optimizeCss`, does not run for App Router pages in Next 14.2: critters is only called
    from `next/dist/server/render.js` (Pages Router), checked in the installed source.
  - Details in the Phase 3 section and docs/UI_NOTES.md.

**Idle and interactions** (Phase 5 run on the identical app build, docs/perf/phase5/interact.json; no app change
since): requests per minute equal to the baseline's per-route pattern; idle CPU 0.02–0.11% (baseline /trade 0.14%);
no long tasks during interactions. **Accessibility:** axe WCAG 2.1 AA, 7 views × light/dark: 0 violations.
**Responsive:** 0 of 36 views flagged (perf/responsive.mjs).

**Scope check** (`git diff --stat f5c0da3 HEAD`):
- Nothing under programs/, keeper/, tests/, app/src/server or the deploy scripts changed.
- `app/src/ui/sign.ts` and `app/src/ui/revoke.ts` changed only at the edges (Phase 1): the wallet type
  (`WalletContextState` → `WalletLike`), and web3.js imported lazily at the signing step.
- Transaction bytes, instructions, accounts and endpoints are unchanged.

## D113: landing restyle (framed dark layout, display font), Dec 6

Same `perf/lh.mjs` (local `next start`, 2 runs × 6 routes × mobile/desktop), before = commit 74e82fb, after = this change:

| | mobile `/` | other mobile routes | desktop, all routes | CLS | JS per route |
|---|---|---|---|---|---|
| before | 92, 96 | 94–98.5 (means) | 99–100 | 0 | 139.1–143.6 KB |
| after | 80, 95; rerun 94, 98, 98, 99 | 96.5–99 (means) | 99–100 | 0 | 139.0–143.5 KB |

The 80 was the first, cold run of the batch (TBT 758 ms); a home-only rerun of 4 gave 94–99 (TBT 120–260 ms).
Added weight: one 13,312-byte woff2 (preloaded, `font-display: optional`, served `immutable` for a year from /fonts so later views read it from cache). No new JavaScript, no new dependency.
`perf/responsive.mjs` (now sets the theme the way the toggle does): 36 of 36 views pass (no sideways scroll, no text
under 12 px); the wide landing tables stack into cards below 640 px.

## D114: opening animation, Dec 6

`perf/lh.mjs` on `/` only, 4 runs, local `next start`: mobile 98, 91, 99, 99 (LCP 871–899 ms; the 91 run had TBT
368 ms, and the animation adds no JavaScript), desktop 100, 99, 100, 100 (LCP 242–263 ms). CLS 0 in all runs.
Before D114 (same setup): mobile 94–99, LCP about 900 ms. `perf/responsive.mjs`: 36 of 36 views pass.

## D115: scroll/hover motion, simulator, quadrant, footer, Dec 6

Local `next start`, `perf/lh.mjs`, 2 runs × 6 routes (other routes): mobile 93–100, desktop 100, CLS 0; JS per route
+2.6 KB (141.6 KB). Home only, after `content-visibility` on below-fold rows: mobile 88, 98, 92, 90 (LCP 1,007–1,147
ms, TBT 168–398 ms), desktop 100 ×4 (LCP 300–314 ms). D114 on the same setup: mobile 91–99, LCP 871–899 ms. So the
home page pays about 110–150 ms of simulated mobile LCP for the extra content (HTML 206 → 246 KB raw, 36 → 44 KB
gzip; locally the gzip page needs one more simulated round trip). Long-task tracing under 4x CPU throttle showed the
same single hydration task with all motion on, the marquee off, or all motion off: the motion itself costs no
main-thread time.
Live (Vercel, brotli 33.6 KB), 4 runs, network noisy at the time (unchanged /trade scored 83–97 in the same batch):
home mobile 80 (first run after deploy), 92, 91, 98; desktop 99, 100, 100, 100. CLS 0 in every run except the
first desktop request after the deploy (0.0345); 9 further live runs (5 desktop, 4 mobile) gave CLS 0.
`perf/responsive.mjs`: 36 of 36 views pass.

## D116: tabs over all expiries, odds bars, vault figure, Dec 6

Local `next start`, `/` only, 4 runs: mobile 94, 97, 97, 97 (LCP 1,001–1,106 ms, TBT 189–217 ms), desktop 100 ×4
(LCP 298–310 ms); CLS 0. HTML 283 KB raw / 47.7 KB gzip (D115: 246 / 44). No new JavaScript (tabs are CSS).
`perf/responsive.mjs`: 36 of 36 views pass. For scale, roster.finance home on the same tool: mobile 32–33, desktop 52–55.
