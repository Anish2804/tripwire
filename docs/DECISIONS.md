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

## A9 fallback chosen (2026-12-04, user decision)
- Hermes key is valid but quota-limited (429; a fake key gets 403). Posting an older update stays untested.
- Triggering is live-window only: the keeper must post a fresh update promptly after a touch. The on-chain
  rule is unchanged (`purchase_ts < publish_time <= expiry_ts`, submit until expiry + grace), so late proofs
  work automatically if older updates turn out to be postable. The README must say so plainly (A9).
- Note for Phase 2+: the devnet push feed account (`7UVimf…jLiE`, Full, about 31 s cadence) is itself a valid
  receiver-owned price account, so trigger_position can accept it without any Hermes call. That catches touches
  that last across a push sample, not sub-31 s wicks. To be evaluated with the keeper design.

## Phase 1 (2026-12-04)
- D7 init_vault is restricted to the program's upgrade authority (ProgramData check), so the admin seat
  cannot be front-run. A14 #32 covers init_vault through this.
- D8 VaultState gains `keeper` (SPEC: create_series is "admin or keeper"), set at init. There is no rotation
  instruction yet.
- D9 Market gains `series_count`; series ids must be sequential (series_id == series_count), so the app and
  keeper can enumerate series without a database.
- D10 Pricing precision: ln_dist is kept at 1e12 internally (A11 used 1e6). At 1e6, a 0.5% strike carries about 0.03%
  truncation error, which would fail A11's own 0.01% test. x = ln_1e12 / sigma_sqrt_tau_1e6 gives the same 1e6 x.
  Measured max ln error is 4.4e-6 relative.
- D11 Utilisation cap is checked exactly ((locked+payout)*1e4 > balance*max_util → revert) and util_bps
  rounds UP for the multiplier, so "locked+payout <= 80% of balance" holds exactly. The multiplier formula is as in SPEC.
- D12 premium = ceil(p*payout*mult / 1e10) in one step (one rounding, upward), then capped at 95% of payout and
  floored at 0.01 USDC. fee = ceil(premium*fee_bps/1e4).
- D13 Linear interpolation of the convex 2Φ(-x) table overstates p versus the continuous model. Measured over 1170
  vectors in the unclamped band: at most 0.76% over, and at most 0.0063% under (from flooring sigma*sqrt(tau)).
  Rust matches the Python integer reference exactly (0 difference).
- D14 Extra errors (not in SPEC): NotAdmin, NotAdminOrKeeper, NonPositivePrice.
- D15 tests/admin.rs added for admin-instruction tests (not in REPO LAYOUT; refusals.rs is reserved for the
  buy/trigger/claim refusals in Phase 2). Partial A14 coverage so far: #29 (fund_vault), #31 (Series/Market seeds),
  #32 (all five admin instructions).
- OPEN: programs/pyth_smoke is still deployed on devnet (3a1Mrm…, 0.227 SOL) and its LiteSVM tests still run.
  Remove both once Phase 2's oracle tests replace them.
