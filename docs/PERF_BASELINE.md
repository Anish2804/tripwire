# Frontend performance baseline (Phase 0, before any UI change)

Measured 2026-12-05 on commit `30a102f` (the live app at that time). Every number below comes from a command that
was run; raw data is in `docs/perf/baseline/`. Later phases must be equal or better within the noise floor.

## Setup
- Production build (`npx next build`, Next.js 14.2.35) served by `next start` on `localhost:3000` (WSL2, 8 vCPU,
  3 GB RAM). Data comes from devnet through the app's own routes, as in production.
- Browser: Chrome for Testing 159.0.8154.6 (the Playwright 1.65.2 build). Lighthouse 13.7.0, default simulated
  throttling: `mobile` = Lighthouse default (Moto G Power, slow 4G); `desktop` = Lighthouse desktop config.
- Tools live in `perf/` (own `package.json`, outside the app and its npm workspace, never deployed):
  `perf/lh.mjs` (Lighthouse), `perf/api.mjs` (API timings), `perf/interact.mjs` (Playwright).
  Bundle treemap: `ANALYZE=1 npx next build` in `app/` (the analyzer is loaded from `perf/` only when ANALYZE=1).
- `/` currently redirects to `/trade`; it is measured as served.
- Routes: `/`, `/trade`, `/positions`, `/positions/[pda]` (`C3ccd8fS…`, the claimed Autopilot shield), `/guard`, `/proof`.

Rerun: `cd app && npx next build && npx next start -p 3000`, then from the repo root
`node perf/lh.mjs http://localhost:3000 5 out.json`, `node perf/api.mjs http://localhost:3000 out.json`,
`node perf/interact.mjs http://localhost:3000 3 out.json`.

## 1. First Load JS (`next build`)
| Route | Page size | First Load JS |
|---|---|---|
| / | 137 B | 87.5 kB |
| /guard | 15.1 kB | 203 kB |
| /positions | 3.78 kB | 191 kB |
| /positions/[pda] | 2.52 kB | 105 kB |
| /proof | 8.4 kB | 111 kB |
| /trade | 6.34 kB | 194 kB |
| shared by all | | 87.4 kB |

## 2. Client bundle treemap (bundle analyzer, gzip)
Total client JS: **365.1 KB gzip in 24 chunks**. Largest packages (parsed / gzip KB):

| Package | Parsed | Gzip |
|---|---|---|
| next (runtime, router) | 432.8 | 177.3 |
| @solana/wallet-adapter-react | 128.8 | 42.2 |
| react-dom | 126.0 | 40.3 |
| @solana/web3.js | 139.8 | 33.8 |
| app code (src, scripts/lib) | 82.2 | 29.5 |
| @noble/curves | 41.4 | 16.8 |
| qrcode | 22.0 | 11.4 |
| bn.js | 43.1 | 11.3 |
| @solana/spl-token | 22.5 | 9.8 |
| @solflare-wallet/sdk | 33.1 | 7.7 |
| @noble/hashes, buffer, wallet-adapter-react-ui, borsh, buffer-layout, react, rpc-websockets | | 6.9, 6.9, 5.1, 3.2, 3.2, 2.9, 2.6 |

Largest chunks (gzip KB): 874 58.3 · 134 53.3 · 618f8807 52.4 · framework 43.8 · main 33.3 · 364 31.0 · bd84c710 29.9.

## 3. Lighthouse (5 runs per cell, median; noise floor = max − min across the 5 runs)

**Mobile**

| Route | Perf score | LCP ms | TBT ms | CLS | JS transferred KB | Requests |
|---|---|---|---|---|---|---|
| / | 63 (±4) | 634 (±43) | 496 (±320) | 0.744 (±0.632) | 283.9 | 28 |
| /trade | 86 (±18) | 1843 (±108) | 208 (±209) | 0.224 (±0.254) | 283.9 | 27 |
| /positions | 95 (±9) | 1820 (±61) | 214 (±285) | 0.000 | 283.9 | 26 |
| /positions/[pda] | 81 (±5) | 1808 (±237) | 291 (±107) | 0.224 | 286.8 | 28 |
| /guard | 94 (±6) | 1812 (±142) | 254 (±172) | 0.000 | 283.9 | 24 |
| /proof | 91 (±9) | 1833 (±154) | 330 (±273) | 0.000 (±0.011) | 283.9 | 26 |

**Desktop**

| Route | Perf score | LCP ms | TBT ms | CLS | JS transferred KB | Requests |
|---|---|---|---|---|---|---|
| / | 75 (±4) | 171 (±4) | 12 (±59) | 1.199 (±0.758) | 283.9 | 28 |
| /trade | 83 (±11) | 1276 (±362) | 0 | 0.256 (±0.215) | 283.9 | 27 |
| /positions | 99 (±1) | 738 (±159) | 0 | 0.024 | 283.9 | 26 |
| /positions/[pda] | 77 | 698 (±101) | 0 | 0.582 (±0.001) | 286.8 | 28 |
| /guard | 99 (±2) | 736 (±186) | 0 | 0.004 | 283.9 | 24 |
| /proof | 99 (±1) | 741 (±171) | 0 | 0.012 (±0.000) | 283.9 | 26 |

Noise: mobile TBT varies by up to ±320 ms and the score by up to ±18 between identical runs on this machine, so
single runs prove nothing; compare medians, and treat a change as real only if it exceeds the range above.

## 4. API response times (local server, sequential requests)
| Route | n | p50 ms | p95 ms | max ms | Status |
|---|---|---|---|---|---|
| GET /api/health | 20 | 6 | 10 | 27 | 200×20 |
| GET /api/markets | 20 | 4 | 5 | 5 | 200×20 |
| GET /api/phoenix | 20 | 4 | 7 | 671 | 200×20 |
| GET /api/quote | 20 | 4 | 5 | 6 | 200×20 |
| GET /api/activity?part=ledger | 20 | 4 | 5 | 436 | 200×20 |
| GET /api/activity?part=rows | 20 | 4 | 5 | 128 | 200×20 (cache warm) |
| GET /api/activity | 20 | 4 | 6 | 9 | 200×20 |
| GET /api/positions?owner | 20 | 626 | 9330 | 9443 | 200×17, 503×3 |
| GET /api/positions/[pda] | 20 | 1127 | 10242 | 10392 | 200×20 |
| GET /api/guard?owner | 20 | 511 | 1129 | 4918 | 200×20 |
| GET /api/guard (estimate) | 20 | 3 | 5 | 9 | 200×20 |
| POST /api/tx/buy (build + simulate) | 10 | 1545 | 15184 | 15184 | 200×9, 502×1 |
| POST /api/tx/rule (build + simulate) | 10 | 230 | 1852 | 1852 | 200×10 |
| POST /api/tx/claim (refusal: already claimed) | 10 | 528 | 1344 | 1344 | 409×10 |
| POST /api/faucet (refusal: already funded) | 10 | 2670 | 11535 | 11535 | 409×10 |
| POST /api/feed/refresh | 10 | 113 | 3998 | 3998 | 200×10 |
| POST /api/hermes/update (refusal: already claimed) | 5 | 770 | 868 | 868 | 409×5 |
| POST /api/tx/send | — | — | — | — | not measured: it broadcasts a signed transaction |

Cached routes (30 s cache) answer in ~4 ms. Routes that read devnet per request are bound by the public devnet RPC
(seconds at p95, occasional 429-driven 503/502). The UI work does not change these routes; they are listed so that
a slow page can be told apart from a slow RPC.

## 5. Interaction latency (Playwright, /trade, 1440×900, no throttling, 3 runs)
| Interaction | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| Expiry chip (24h) click → highlighted (local state) | 20 ms | 21 ms | 17 ms |
| Strike click → quote shown (one /api/quote request) | 231 ms | 268 ms | 776 ms |
| "Select Wallet" click → wallet picker visible | 43 ms | 21 ms | 26 ms |
| Long tasks > 50 ms during load | none | 55 ms | none |
| Long tasks > 50 ms during the interactions | none | none | none |

"Click Buy → status change" is **not measurable headlessly today**: Buy is disabled until a wallet is connected, and
the baseline has no test wallet in the browser. Phase 4 must add a way to measure it (for example a Playwright run
with a wallet), and that first measurement becomes its baseline.

## 6. Idle (open, settle 5 s, then 60 s idle; Chromium, 1440×900)
| Route | CPU busy | JS heap | DOM nodes | Requests / min (all to the app's own /api) |
|---|---|---|---|---|
| / (→ /trade) | 0.19% | 4.2 MB | 302 | 6 (markets 4, phoenix 2) |
| /trade | 0.14% | 4.1 MB | 281 | 6 (markets 4, phoenix 2) |
| /positions (no wallet) | 0.07% | 3.6 MB | 90 | 0 |
| /positions/[pda] | 0.10% | 3.8 MB | 249 | 2 (positions/[pda] 2) |
| /guard (no wallet) | 0.06% | 3.5 MB | 154 | 0 |
| /proof | 0.09% | 4.6 MB | 1301 | 4 (ledger 2, rows 2) |

No page calls a Solana RPC directly while idle, and none opens a websocket. Polling while the tab is hidden was not
measured here (Phase 1+ must pause it; measure then with the page hidden).

## 7. What the baseline already shows (to fix, not to protect)
- **CLS is not 0 today.** `/` (the redirect) 0.74 mobile / 1.20 desktop, `/trade` 0.22 / 0.26,
  `/positions/[pda]` 0.22 / 0.58: content appears after data loads without reserved space.
- **Every route downloads the same ~284 KB of JS, wallet code included,** even `/proof` and `/positions/[pda]`,
  which need no wallet for reading. The wallet adapter, web3.js and their crypto dependencies (~120 KB gzip) are the
  obvious bytes to defer until the user shows intent.
- Mobile LCP is ~1.8 s on every app route (simulated slow 4G); `/` adds a redirect.
- Desktop is fast except where CLS drags the score (`/trade`, `/positions/[pda]`, `/`).

## Gate for every later phase
For each route and preset: median Lighthouse performance score not below baseline minus its noise; LCP, TBT, JS
transferred and requests not above baseline plus noise; CLS = 0 (the baseline values above are defects, not
allowances); First Load JS per route not above the table in section 1; idle requests per minute not above
section 6; no new long tasks during interactions.
