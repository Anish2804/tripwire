# Decisions log

## Phase 0 (2026-12-04)
- D1 Versions pinned exactly: anchor-lang/spl =1.2.2, pyth-solana-receiver-sdk =2.0.0, litesvm =0.18.3
  (A21). Anchor.toml pins solana_version 4.1.2 because pythnet-sdk drags in solana-program 5.0.0.
- D2 Root `tests/` is its own crate (`tripwire-tests`, MSRV 1.97.1 for litesvm); programs stay at 1.89.
- D3 Oracle reads: `Account<PriceUpdateV2>` for owner and discriminator; buy = `get_price_no_older_than` + our own
  future-timestamp check (the SDK has none); trigger = explicit `== Full` + `get_price_unchecked` + window.
- D4 Buy oracle = devnet push feed `7UVimf…jLiE` (about 31 s cadence measured) → buy_max_age 60 s (A18).
- D5 Hermes is server-side only (no CORS, key required). Sigma fixed at 8000 bps (Benchmarks 404).
- D6 Node: npm override for jito-ts web3.js; keeper code is CommonJS.
- OPEN: posting an older Hermes update (late-proof length) is untested because of the Hermes 429. Fallback is A9.
