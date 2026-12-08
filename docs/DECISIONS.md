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
- (closed in Phase 2) programs/pyth_smoke: see below.

## Phase 2 (2026-12-04)
- D16 Oracle checks are written out explicitly in oracle.rs (Full, feed, price > 0, conf, future/age or window)
  rather than calling the SDK's get_price_no_older_than (same semantics, verified in Phase 0), so each failure has
  its SPEC name (StaleOracle, WrongFeed, NotFullyVerified...). The wrong owner is refused by Anchor's
  `Account<PriceUpdateV2>` as AccountOwnedByWrongProgram (3007). That is test 15's named error.
- D17 Strike crossings (trigger) and the side/0.5% buffer (buy) are compared EXACTLY in oracle units
  (common_scale), with no 1e6 rounding. Pricing uses spot floored to 1e6.
- D18 Touch is inclusive: Down triggers at price <= strike, Up at price >= strike. The buy buffer is inclusive at
  exactly 0.5%.
- D19 Confidence (<= max_conf_bps of price) is enforced on trigger as well as buy (SPEC touch rule).
- D20 FutureOracleTimestamp (A12) applies to buys only. A trigger proof is bounded by expiry_ts anyway.
- D21 Extra error SeriesMismatch (a position presented with a different series). The claim destination token
  account must be owned by the position owner (NotOwner) and hold the vault mint (WrongMint) (A14 #30).
- D22 Trigger and expire have no signer requirement beyond the fee payer (permissionless, A4).
- D23 Test harness ledger: vault balance == funded - withdrawn + sum(premium) - sum(payout of Claimed), and the fee
  account == sum(fee_paid). Checked after every step together with I1, I2 and I4. A second payment of any position
  would break the ledger (I3).
- D24 Mutation check: 6 deliberate program weakenings (no ProofBeforePurchase, no pause check, claim ignoring
  status, claim not releasing locked, buffer 0.4%, no Full check) were each caught by the suite, then reverted.
- D25 pyth_smoke closed on devnet (0.226736475 SOL reclaimed) and removed from the workspace. Its LiteSVM
  coverage is superseded by refusals.rs (t01, t06, t07, t14, t15).

## Phase 3 (2026-12-04)
- D26 Fuzz: SplitMix64, deterministic (FUZZ_SEED, FUZZ_SEQUENCES env). 300 × 40 steps; ops per A4 plus spot moves,
  fund and new series so sequences stay alive. Every sequence ends by settling all positions (locked must reach 0)
  and withdrawing all free funds. The test asserts that each happy path succeeded at least once.
- D27 `[profile.dev.package."*"] opt-level = 2`: dependencies (LiteSVM/SVM runtime) are optimised in test builds.
  Fuzz went from 222 s to 17 s; our own crates stay debug (overflow checks on).
- D28 TS client = IDL-driven Borsh coder (scripts/lib/client.ts) over the committed idl/tripwire.json
  (verify.sh checks it equals the build). Reason: @coral-xyz/anchor 0.29 (pinned by the Pyth SDK) cannot read
  Anchor 1.x IDLs. All amounts are bigint. package.json is now "type": "commonjs" (Phase 0: the Pyth SDK only
  loads via require).
- D29 TEST USDC mint has a vanity address starting with `TEST` (TESTpCnDEY4E…) so it is labelled in any explorer.
  Mint authority = admin. Minted: admin 100k, faucet 1M, farm 1k.
- D30 Program upgrade authority = admin wallet (required by init_vault's upgrade-authority check).
- D31 Public devnet RPC returns 429 under bursts. The seed throttles (1.2 s/tx), persists progress after every step
  and supports --resume-from. A 429 during confirmation does NOT mean the transaction failed (series 3 landed
  anyway). The keeper must re-read chain state before retrying. SPEC suggests the OrbitFlare free RPC; RPC_URL
  currently points at the public endpoint.
- D32 The first devnet buy used the 24h Down 5% series with 1 TEST USDC payout and max_cost = payout. The premium
  matched the Python reference exactly.

## Phase 4 (2026-12-04)
- D33 Keeper = one stateless Node process (`npx tsx keeper/index.ts`); all state is re-read from chain (no DB).
  Loops: sigma 60 s, ladder 5 min, positions refresh 30 s, watcher 2 s, expire 60 s, farm 60 s, heartbeat 5 s.
  Price input = WebSocket `onAccountChange` on the devnet Pyth push-feed account (7UVi…), RPC poll fallback if WS
  is quiet for 45 s. RPC_URL / WS_URL from .env; the keeper refuses to start unless the genesis hash is devnet
  and the keeper key equals vault.keeper.
- D34 Trigger evidence (A9 fallback): the push-feed account itself (receiver-owned, Full). The watcher runs the same
  checks as the program off-chain (touchVerdict: Full, feed, conf, window, exact touch) and only sends when they
  pass, so refusals cost no fee (preflight). The Hermes post path (scripts/lib/trigger.ts) exists but is
  [UNVERIFIED] end to end: Hermes still returns 429 for our key. (Superseded by D85, 2026-12-05: with a new key,
  posting an older Hermes update with Full verification is proven; no Hermes-evidenced trigger has landed yet.)
- D35 Ladder batches are grouped by (tier, expiry_ts) with ±10 min tolerance on duration. Reason: created_ts is the
  chain clock at landing, so durations drift (3592–3600 s observed). The first two keeper trial runs used exact
  duration matching, failed to recognise the seeded tiers and created 44 extra (valid, harmless) series
  (ids 24–67, ~0.025 SOL keeper rent). Fixed, with a regression test on the real devnet values
  (scripts/test_ladder.ts, in verify.sh).
- D36 Refresh rule: a tier is replaced when its newest batch has < (1h: 15 min, 8h: 2 h, 24h: 6 h, 7d: 1 d) left,
  or when spot drifted by more than half the tier's smallest pct from the batch centre (at most once per 20 min).
  So a new 1h batch appears about every 45 min, not on the hour.
- D37 Farm ("keeper test wallet", G4qX…): within 20 min of a new 1h batch it buys 1 TEST USDC on the Down 0.6% and
  Up 0.6% series (skips any the program would refuse: wrong side / within 0.5%), and claims its own triggered
  positions. It is never presented as a user.
- D38 Sigma: Pyth Benchmarks still 404 → fixed 8000 bps. The keeper holds no admin key and cannot change sigma on
  chain; it reports source and on-chain value in the heartbeat.
- D39 Phoenix (30-min box, 4 min used): @ellipsis-labs/phoenix-sdk 2.0.3 is Phoenix spot; no perp API. Mainnet
  SOL/USDC book best bid 60.03 / ask 133.822 (unusable as a mark), devnet book 0 bids. Marked UNAVAILABLE; perp
  inputs in the app are typed by the user and labelled MANUAL. The SDK was not added to the repo.
- D40 App = Next.js 14.2.35 App Router in app/ (npm workspace). Shared code is imported from scripts/lib via
  `experimental.externalDir` (one implementation for keeper, app and tests). The app keeps TypeScript 5.9.3 for
  Next; the root keeps TS 7. The Pyth CJS packages are loaded with Node's require hidden from webpack (their
  exports maps put "default" before "types", which webpack rejects).
- D41 Read routes share one 30 s in-memory cache of protocol inputs. If devnet cannot be read they serve the
  committed app/data/snapshot.json (written by `npm run snapshot`), labelled SNAPSHOT, with buying disabled.
  Quotes use the parity-tested bigint port of the on-chain math (scripts/lib/math.ts).
- D42 Faucet: 0.02 SOL + 1,000 TEST USDC from the faucet wallet; refuses a wallet holding both (409), non-wallet
  addresses (400), and rate-limits per wallet (1 h) and per IP (1 min) in memory. Sends are serialised.
- D43 POST /api/hermes/update: permissionless trigger relay paid by the keeper wallet: push-feed evidence first,
  then Hermes if the push feed does not show a touch. 10 s cooldown per position and per IP. The Hermes key is
  read server-side only and never returned or logged.

## Phase 5 (2026-12-04)
- D44 Wallet flow: the server builds each user transaction (v0), SIMULATES it, and returns it unsigned; the wallet
  (Phantom / Solflare via @solana/wallet-adapter) only signs; POST /api/tx/send submits and confirms. Reasons:
  refusals are explained in plain English before the wallet opens; all protocol code stays server-side (one
  implementation, parity-tested); no browser RPC (public devnet RPC rate limits). /api/tx/send relays only
  transactions that call Tripwire (plus compute budget / ATA) and are signed.
- D45 Buy = ONE transaction [compute budget, create TEST USDC ATA if missing, buy_shield]. The Phase 5 prompt asked
  for "price update + buy_shield in one transaction"; ADDENDUM A18 overrides this: a Full-verified update needs
  several transactions, so buyers post nothing and buy_shield reads the devnet push-feed account. Stated on /trade.
- D46 max_cost = quoted total + 2% (ceil). If the price moves more before the buy lands, the program refuses with
  SlippageExceeded (shown in plain English; observed once during Gate 3).
- D47 Trigger button = POST /api/hermes/update {position}, relayed by the keeper wallet; works with the keeper
  process off (Gate 3 ran with the keeper stopped). A17: Hermes is called at most once per 60 s server-wide and
  backs off 5 min after a 429; `evidence: "push_feed"` skips Hermes.
- D48 Claim builds claim_payout with NO oracle account (SPEC: claims read zero oracle accounts).
- D49 Dependency fix: @solana/wallet-adapter-react pulls react-native 0.88 (via the mobile wallet adapter), which
  hoisted react 19.3.1 and nested @types/react 19 into the tree (react-dom/next 18 then crashed at prerender, and
  tsc rejected the providers). Fixed with root npm overrides (react, react-dom 18.3.1, @types/react 18.3.32) and
  by correcting the stale package-lock entries. A tsconfig `paths` workaround was tried and reverted (Next also
  applies paths at bundle time).
- D50 Public devnet RPC rejects batched getTransactions (429). Event reads fetch one transaction at a time with
  back-off and cache decoded events per signature in memory (confirmed transactions never change). The first
  /api/activity load is slow (~47 s cold), later loads are served from cache.
- D51 /proof test counts come from app/data/test-results.json, written by scripts/record_tests.sh from a real run
  (commit and time recorded). Milestones list only signatures already verified in docs/PROOFS.md.
- D52 Perp scenario table: bigint, MANUAL inputs; liquidation ≈ entry × (1 ∓ 1/leverage), ignoring fees, funding
  and maintenance margin (stated on screen). Scenario C states plainly when liquidation comes before the strike,
  in which case the shield pays nothing.

## Audit of Phases 0-5 (2026-12-04, while Gate 3 runs)
Checked every phase prompt against code, tests and docs. Fixed:
- D53 Phase 1 asked for monotonicity in distance, time AND sigma; sigma had no test. Added
  tests/pricing.rs `monotonic_in_sigma` (Down and Up, 5 horizons × 10 distances × sigma 30%-200% in 0.5% steps): passes.
- D54 SPEC live proof "one refused transaction with its log" was missing: scripts/refused_tx.ts landed a refused
  buy_shield (WrongSideOfStrike, 6007) on devnet; signature and full log in PROOFS §7 and deployments/devnet.json.
- D55 SPEC GET /api/quote takes (kind, strike, expiry, payout); the route now accepts that form (expiry = unix
  ts or a tier label) as well as series=<address>.
- D56 SPEC honest limit "Protection bought close to the level is expensive" was not on screen: added to the
  footer of every page and as a warning on the /trade ticket when model touch odds are 30% or more.
- D57 /positions distance display now uses bigint formatting (no float, even for percentages of money).
- D58 docs/FEASIBILITY.md rows 4c-4e, 5 and 6e updated to the current facts (Hermes still 429; Phoenix
  unavailable; smoke crate superseded).
Fixed after the user approved the program change and devnet upgrade (PROOFS §2, Upgrade 1):
- D59 Phase 1: state.rs now has Rule (PDA ["rule", owner], every SPEC L1 field), the AUTHORITY_SEED and the L1
  defaults (600 bps, 8 h); layout test tests/admin.rs l1_rule_layout. (Upgrade 1 also had an empty Authority
  struct; Phase 6 removed it, see D64.)
- D60 Phase 2: buy logic moved into programs/tripwire/src/buy.rs `execute_buy` (checks in the SPEC order, quote,
  transfers, lock, Position, ShieldBought). The transfer signer (buyer, or the Authority PDA with seeds) and the
  Position owner are parameters, so auto_buy can reuse it with owner = rule.owner. Behaviour unchanged: all 60
  Rust tests pass and the live program simulates buy_shield correctly after the upgrade.
- D61 The Gate 3 / faucet-test wallet 9f4q… is project-controlled: labelled "UI test wallet (project)" on /proof
  and in the proof explorer, never "user wallet". The keeper wallet is labelled "keeper wallet".
Naming: the SPEC calls the table PHI2_TABLE; the code calls it PHI_TABLE (same content: T[i] = 2·Φ(−i/10)).
Phase 1 asked for 500 vectors; the reference has 1,170 touch vectors (superset).
- D62 Gate 3 PASSED (PROOFS §8): 3 buys, 2 triggers via POST /api/hermes/update with the keeper process off,
  2 claims via /api/tx/claim, on the upgraded program. The extension UI click is the one untested step.
- D63 Known noise: after a keeper restart its burst (ladder + farm) hits public-RPC 429s; web3.js's confirmation
  polling rejects outside our handlers, logged as "unhandled" (9 lines, 18:54:52-18:55:10 UTC, then none). No
  transaction was lost (sendRawAndConfirm re-checks status). A paid RPC (SPEC: OrbitFlare) removes it.

## Phase 6 (L1 Autopilot)
- D64 Authority is a data-less PDA ["authority"]: an SPL delegate only needs an address the program can sign
  for, so no account (and no rent) exists. The empty `Authority` struct added in the audit was removed.
- D65 auto_buy check order: agent, revoked, fired, expired, market, kind, fresh oracle, danger zone, strike bound,
  horizon, then NoDelegation (delegate == Authority PDA and delegated_amount >= max_total_cost), then every
  buy_shield rule via buy::execute_buy. Inside execute_buy the utilisation cap is enforced by the quote before the
  cost cap; SPEC lists cost then utilisation. Both refuse; only which error is reported differs.
- D66 The agent pays the Position rent in SOL (it is the fee payer). I5 is about USDC: the agent never pays or
  receives USDC and never owns a Position (agent != owner is enforced when a rule is set).
- D67 One rule per wallet; create_or_update_rule replaces the rule and re-arms it (clears fired/revoked). Bounds:
  distance 0.01-30%, horizon 10 min-8 days, payout 1-1,000, 0 < max_total_cost <= payout, expiry in the future.
- D68 auto_buy uses the vault's buy age limit (60 s on devnet, D4 / A18), like buy_shield, not SPEC's 10 s.
- D69 Arm goes through the app (server builds + simulates, wallet signs). Revoke is built in the browser and sent
  by the wallet to the public devnet RPC, so it works with our servers off. /api/tx/send now relays the SPL Token
  program, but only its Revoke (5) and ApproveChecked (13) instructions, and only alongside a Tripwire instruction.
- D70 keeper/autopilot.ts: rules (agent = keeper) re-read every 30 s; every 2 s each armed rule is checked against
  the cached push-feed price; in the zone it re-reads vault/market, picks the cheapest series the program will
  accept (scripts/lib/autopilot.ts, shared with /guard and unit-tested against the Rust boundaries), sends
  auto_buy, and backs off 60 s after a refusal or when no series fits.
- D71 Fuzz L1 ops: ~15% of steps (arm, revoke, auto_buy by the agent or an intruder). Rule parameters are biased
  toward plausible ones (liquidation 0-2% beyond an existing strike; cost cap = payout 75% of the time) and the
  agent picks a fitting series 75% of the time, else any series. Run with base seed 0x7419: arm ok 561,
  revoke ok 55, auto_buy ok 17 / refused 233; I1-I5 asserted after every step.
- D72 Autopilot liquidation prices are MANUAL (typed by the user); the danger zone is measured on the Pyth SOL/USD
  price, not on the venue's mark, so the basis-risk disclosure applies to Autopilot too.
- D73 Audit of Phases 0-6 (second pass). Fixed: /guard Revoke now sends only SPL Revoke when no rule account exists
  (revoke_rule would fail); the keeper checks the owner's approval and balance before auto_buy and backs off 5 min
  instead of sending a transaction the program would refuse every minute; the keeper quotes with chain time; the
  Arm route validates the rule lifetime explicitly; new test l1_state_changes_emit_events; stale D59 text and a
  state.rs comment (comment only: the binary is unchanged, sha256 86272b8f… = deployed). Kept: decimal.js is
  installed in app/ but unused (all money is bigint); removing it means an npm reinstall, which earlier re-hoisted
  react 19 (D-lockfile fix), so it waits for the deploy work.

## Phase 7 (verify, proofs, README, video)
- D74 verify.sh runs with no keys, funds or RPC. The scipy re-derivation is skipped (and says so) when .venv/scipy
  is absent; a fresh clone has no .venv, and the committed table and vectors are still checked by the TS parity
  and Rust pricing tests. cargo test runs once; each step prints elapsed time. VERIFY_SKIP_APP=1 skips the
  Next.js build.
- D75 The SPEC asks for a refused ProofBeforePurchase or NotInDangerZone attack. The earlier refused transaction
  was WrongSideOfStrike, so the retroactive-proof attack was landed on devnet (PROOFS §11).
- D76 capture_proofs.ts is read-only. It takes one canonical signature per required action, reads each
  transaction back, records the Tripwire compute units (from the "consumed N of" log line) and counts accounts
  owned by the Pyth receiver. It fails if any claim touched one, or if a result differs from the expected one.
- D77 The README states only facts from runs in this repo. Not claimed: a live Vercel app (not deployed),
  withdraw_free/set_paused on devnet (tests only), the wallet-extension click path, Hermes posting.

## Verification fixes (after docs/VERIFICATION_REPORT.md)
- D78 A18 clamp: no instruction sets buy_max_age_secs, so `MAX_BUY_MAX_AGE_SECS` is enforced by a compile-time
  assert on the same source line (adding lines shifted embedded line numbers and changed the binary; the
  single-line form keeps sha256 86272b8f…, identical to the deployed program, so no redeploy).
- D79 Trigger coverage is stated plainly: with Hermes at HTTP 429, only wicks caught by a push-feed update
  (about 31 s cadence) are provable.
- D80 No close instructions: adding them needs a program upgrade near the freeze. Rent per account is documented
  instead (Series 0.00052015 SOL, Position 0.00066435 SOL).
- D81 /api/agent/quotes is not a SPEC route and is not built; no document claims it.
- D82 Hosting: the Next.js app is on Vercel (project tripwire-devnet, root app/, install `cd .. && npm ci` for the
  workspace, Node 22). Keys are hosted-only encrypted env secrets (`*_KEYPAIR_JSON`, read by
  `keypairFromEnv`); local runs keep using `*_KEYPAIR_PATH`. `.vercelignore` keeps .env, keys/, keeper state,
  target/ and the Rust sources off the upload. The keeper stays off Vercel (long-running websocket loops).
  Hosted /api/health reports the keeper's latest on-chain transaction rather than claiming a heartbeat.
- D83 Hosted health counts only transactions SIGNED by the keeper (fee payer), checking up to 8 recent ones, cached
  30 s. Pass 2 found the old version citing an admin→keeper SOL transfer. `ok` is true when the chain is LIVE and
  the keeper either has a fresh heartbeat (same machine) or signed a transaction in the last 75 min.
- D84 Keeper SOL burn: measured 34 create_series/h (about 0.018 SOL/h of locked rent) because drift refreshes were
  allowed every 20 min on every tier. MIN_TIER_REFRESH_SECS is now 60 min. Expiry-driven refreshes are
  unchanged, so every tier still has a live ladder.
- D85 (2026-12-05) New Hermes key: HTTP 200 for latest and historical updates (up to 8 days back). Posting a
  1,800 s-old update to devnet with Full verification is now PROVEN (`scripts/verify_hermes_post.ts`, PROOFS.md);
  a simulated trigger_position passed every evidence check and stopped at NotTouched. This resolves the OPEN
  late-proof question above: older updates can be posted. The shipped keeper and Trigger route still use only the
  push feed and the latest Hermes update (no history search), so the README coverage statement stays. No
  Hermes-evidenced trigger has landed on chain yet.
- D86 (2026-12-05) OrbitFlare devnet RPC was tried: the key is accepted but the endpoint answers
  "IP not whitelisted" (HTTP 403) from the dev machine. Vercel functions have no fixed IP, so an IP-whitelisted
  RPC cannot serve the hosted app unless the whitelist is disabled. The running keeper still uses the public RPC.
- D87 (2026-12-05) Feed refresher (keeper/feed.ts, scripts/lib/feed.ts). Observed: Pyth's devnet pusher stalled
  for several minutes twice on 2026-12-05, blocking every buy. The account Tripwire reads is the push-oracle shard-0
  SOL/USD feed, and `update_price_feed` is permissionless, so the keeper posts the latest Hermes update when the
  feed is > 30 s old, at most once per 30 s, 5-min back-off after 429, only if the Hermes update is newer than
  on chain. Worst-case age in a long stall: 30 + 10 (tick) + 15 (tx budget) = 55 s < 60 s buy limit (asserted in
  scripts/test_feed.ts). Cost about 0.000015 SOL per refresh. Deviates from A17 (Hermes only at touch time):
  approved by the author. No program change. A first version used 45 s / 60 s, which would have let the feed
  reach ~62-70 s between refreshes; corrected before commit.
- D88 (2026-12-05) App: the breaker badge re-reads only the push-feed account with a 5 s cache (overlaid on the
  30 s inputs cache when newer). Live check after deploy: 35 of 36 five-second samples showed the on-chain
  publish_time exactly; the one lagging sample caught up by the next. Keeper: a refresh that THROWS (RPC 429 /
  "fetch failed") no longer counts against the 30 s interval and retries on the next 10 s tick. Seen once before
  this fix: a failed attempt at 05:18:11 delayed the next refresh to 05:18:34, feed age 68 s (> 60 s buy limit).
  The 55 s worst case in scripts/test_feed.ts assumes the RPC answers; with OrbitFlare's free tier the keeper
  logged 246 RPC 429 retries in 12 min (public devnet RPC: 21 in several hours).
- D89 (2026-12-05) App-side feed refresh, so buying survives a dead keeper (SPEC "A dead keeper must not break
  judging"). Audit found: keeper killed by a machine reboot at 06:28 UTC, Pyth's devnet pusher stalled, feed
  180 s old, hosted /trade showed STALE_ORACLE and nobody could buy. Fix: `app/src/server/feedRefresh.ts` reuses the
  keeper's tested rules (scripts/lib/feed.ts: refresh only when > 30 s old, at most once per 30 s per server
  instance, 5-min back-off after Hermes 429, only with a newer update), paid by the keeper wallet, Hermes key
  server-side. Called by `buildBuy` before simulating, and by `POST /api/feed/refresh`, which /trade calls when it
  sees STALE_ORACLE (labelled "posted by the keeper wallet"). Cost per refresh as in D87. Concurrent calls share
  one attempt. Autopilot still needs the keeper (it is the rule's agent).
- D90 (2026-12-05) Phoenix mark basis display (SPEC A8 S1), display only. The 2026-12-04 time-box looked at the
  spot SDK (@ellipsis-labs/phoenix-sdk 2.0.3, no perps). The official Phoenix perp docs list a REST mark-price
  endpoint, `GET https://perp-api.phoenix.trade/v1/market/{symbol}/mark-price` (no auth in the spec), which returned
  the SOL mark on first probe. /api/phoenix reads it (15 s cache, 5 s timeout), parses the decimal text into 1e6
  fixed point without floats, and returns the basis in bps against the Pyth price. /trade shows it labelled
  "PHOENIX MAINNET · READ-ONLY" and "Display only". Not used for quotes, triggers or payouts; on any failure the
  line says "unavailable" with the reason. Reading a trader's position (SPEC line 165) is not done: perp inputs
  stay MANUAL. Test: scripts/test_phoenix.ts.
- D91 (2026-12-05) UI upgrade Phase 1: wallet code on intent, zero layout shift. The wallet adapter, its modal,
  web3.js and their crypto dependencies moved out of the root layout into one async chunk (app/src/ui/WalletRuntime.tsx)
  loaded by a small bridge (app/src/ui/wallet.tsx) only on a Connect click, on picking a strike on /trade, or after
  idle when the adapter's remembered wallet is in localStorage (key "walletName", the adapter's default, read from
  the installed WalletProvider source). Pages read the same adapter state through the bridge; transaction contents,
  build routes and signing are unchanged (web3.js is imported at the signing step; Revoke's code on the Revoke
  click). Layout shift: the disclaimer renders first on every page in every state (server HTML), main is at least
  one screen tall, late lines (Phoenix mark, ledger counts) have measured reserved heights, /positions renders its
  no-wallet content on the server unless ?owner= is set, and "/" serves /trade by rewrite (a client redirect
  rendered first and shifted). Measured in docs/PERF_REPORT.md against docs/PERF_BASELINE.md.


## D92: Design tokens, dark theme, conservative rounding of displayed costs (2026-12-05)
Colours are CSS variables (light and dark) behind the existing Tailwind names, so pages needed no class renames
beyond five hard-coded colours. Dark follows the system setting unless the user picks a theme with the header
toggle (stored in localStorage "theme", applied by a tiny inline script before first paint, so no flash). Every
text colour meets 4.5:1 in both themes (checked by formula and by axe). Money shown with fewer than 6 decimals is
now rounded against the user: costs, fees and maximums round up (fmt6Up/Cost, full 6-decimal value on hover), and
the scenario table rounds losses up and gains down (usdOutcome). Display only: the program, quotes, max_cost and
transactions are unchanged. Tested by scripts/test_format.ts, now part of npm run verify. Polling (usePoll) pauses
while the tab is hidden and refreshes once on return if stale: never more requests than before. Measured in
docs/PERF_REPORT.md.


## D93: /trade redesign and the Tripwire chart (2026-12-05)
- Layout: desktop two columns (ticket left; chart and scenario table right); phones a single column with a sticky
  bottom bar (cost + the one primary button). Without a wallet the button reads "Connect wallet to buy" and opens
  the picker; connected, it buys. buy(), buildSignSend, the quote and the transaction are unchanged.
- The ticket is one plain sentence with the numbers in bold, a cost breakdown, and "What you are signing" before
  the wallet opens (from the real instruction list in src/server/tx.ts buildBuy: create-ATA-idempotent +
  buy_shield; position rent paid by the buyer).
- Strike rail: each strike shows distance from SOL and cost as % of payout (ladder quotes are per 100 TEST USDC,
  rounded up); unbuyable strikes are disabled with a one-line reason (full sentence on hover). On first load, if
  the default 1h drop has nothing buyable, the page opens on the nearest expiry/direction that has, and says so.
- Payout presets 10/50/100 plus the input. Quote debounce 300 -> 250 ms (never more requests).
- Tripwire chart (ui/TripwireChart.tsx, no library): Pyth prices the page already polled (no new request;
  kept in sessionStorage for the tab, LIVE only, 2 h), strike line, payout zone, protection window to expiry on
  its own labelled time scale, "bought" marker when a purchase time is in range. Pixel positions use plain
  numbers derived from bigint prices; every label is formatted from bigint. PriceBar (mini) on /positions rows
  (SOL vs strike, payout zone) and /guard (SOL, buy point, liquidation, strike, danger zone).
- One shared 1 s ticker (ui/ticker.ts), stopped when hidden or unused; subscribers re-render only when their text
  changes. Countdown at minute resolution. The Phoenix line owns its poll (re-renders only itself); Scenarios is
  memoised.
- Measured in docs/PERF_REPORT.md (UI Phase 2).

## D94: UI Phase 3 pages, and a cheaper default strike (2026-12-05)
- /trade default strike: the closest buyable strike whose model touch odds are under 30% (the threshold of the
  "expensive" warning), else the closest buyable one. Before, the closest buyable strike could cost ~78% of payout.
- "/" is a real landing page (Server Component, ISR 60 s): promise, 3 steps, a live numbers strip read on the server
  through the same cached inputs as /api/markets (LIVE or SNAPSHOT label with time; omitted if nothing is readable),
  "Try it on devnet", the disclaimer, links to a real paid-out position and /proof. The "/" -> /trade rewrite is gone.
  Server reads for "/" are at most one per minute per region, through the existing 30 s cache.
- /positions: table from 640 px, cards below; status pills with an icon and the word; one primary action per row
  (Claim when triggered, else Trigger while it can still trigger, else Proof). trigger()/claim() unchanged.
- /positions/[pda]: timeline of purchase_ts, the oracle publish_time used, expiry_ts and the trigger deadline, with
  the verdict computed from those fields (accepted only if purchase_ts < publish_time <= expiry_ts and touched).
- /guard: Revoke is its own always-visible panel ("Works even if our servers are offline"); without a wallet it
  offers to connect; with nothing armed or approved it says "Nothing to revoke". revokeInBrowser unchanged.
- /proof: "Judge quick start" whose steps tick from real state for the connected wallet: balances read once via the
  wallet's own devnet connection (getBalance, getParsedTokenAccountsByOwner for the TEST USDC mint from
  deployments/devnet.json) on connect and after a faucet drip, positions via one /api/positions read; never polled.
  Copy buttons on proof-table signatures; #faucet and #whats-real anchors.
- Measured in docs/PERF_REPORT.md (UI Phase 3).

## D95: UI Phase 4, transaction states and wallet guidance (2026-12-05)
- Buy, Arm and Revoke show a stepper that stays on screen: Review (simulated on devnet) -> Sign in wallet -> Send ->
  Confirmed, driven by the real progress messages of buildSignSend; a failure marks the step it failed at. Revoke
  never uses the server, so its stepper is Sign -> Send from your browser -> Confirmed. sign.ts and revoke.ts unchanged.
- Before a buy asks the wallet to sign, the app reads the wallet's devnet SOL and TEST USDC once (wallet's own devnet
  connection; two RPC reads per Buy press, user-initiated, never polled) and refuses in plain English if it cannot
  pay: no funds at all (with "if your wallet is on mainnet, switch to Devnet"), SOL below 0.005, or TEST USDC below
  the max cost; each links to the faucet. If the read fails, the buy proceeds and the server simulation refuses.
- Wallet network: the wallet adapters expose no cluster, so the app cannot detect a wallet set to mainnet. It says
  so in words instead: "Your wallet should be set to Devnet... a wallet set to mainnet may warn that it will fail,
  because it previews on its own network". [UNVERIFIED] how each wallet words that warning; check by hand.
- Wallet picker: Solflare first, then Phantom (wallet-adapter-react-ui keeps this order within installed / not installed).
- /guard: without a wallet, Arm becomes "Connect wallet to arm" (was a disabled button). Arm and Revoke outcomes
  show in their own panels.
- Shared: ui/funds.ts (readFunds, MIN_SOL, solText; /proof quick start now uses it), ui/TxSteps.tsx.

## D96: UI Phase 5, responsive pass at 390 / 768 / 1440 in light and dark (2026-12-05)
- perf/responsive.mjs checks 6 routes x 3 widths x 2 themes (36 views): page wider than the screen, elements sticking
  out, boxes that scroll or clip sideways, buttons/inputs under 44 px, text under 12 px; and saves the top 2400 px of
  each view to docs/screens/<route>-<width>-<theme>.jpg (fixed bottom bar hidden in the image only).
- Found and fixed: inputs were 36-42 px tall (now min 44 px); chart labels were 11 px on phones (now 12 px);
  /positions table clipped its action column at 768 px (table now from 1024 px, two-column cards from 640 px);
  both /proof tables scrolled sideways at 390 px (signer and time now stack under the action on phones).
- After the fixes: 0 of 36 views flagged.

## D97: confirm transactions by HTTP polling, not a websocket (2026-12-05, bug fix)
- Found by the fresh-judge E2E run against the live Vercel app: faucet 40 s, each buy 38-42 s, all in
  `/api/tx/send` (build + simulate was 0.6 s). The same faucet route on a local server: 1.3 s.
- Cause: `sendRawAndConfirm` (scripts/lib/chain.ts, shared by the app routes and the keeper) used web3.js 1.99.0
  `confirmTransaction`, which waits for a websocket `signatureSubscribe` notification (index.cjs.js
  getTransactionConfirmationPromise). From Vercel's serverless functions that websocket was the slow part.
- Fix: poll `getSignatureStatuses` every 500 ms; every 3 s check the block height, and once it passes
  lastValidBlockHeight do one last status read, then fail with BlockhashExpired (plain-English message already
  mapped). 120 s overall cap. Transactions, instructions and accounts are unchanged; only how the server waits
  for "confirmed". Local faucet after the change: 1.96 s. Live timings in docs/e2e/.

## D98: demo-stall pass, plain-English failures (2026-12-05)
- Ten first-time-user failures provoked or checked; results and exact texts in docs/STALL_TESTS.md.
- Fixed:
  - Faucet: a missing faucet token account crashed the route (empty 500); it now counts as empty. Devnet trouble
    while reading balances is now in plain English.
  - Routes that read or build (positions, position proof, activity, buy/claim/rule builds) map rate limits (429)
    and unreachable RPC through `devnetTrouble` (server/http.ts). The message says what failed and that nothing was
    sent, instead of the raw RPC error.
  - The client error map: InvalidAccountForFee/AccountNotFound now mean "needs devnet SOL"; 429 means rate limited;
    a bare HTTP 5xx means a server error.
  - Wording: second faucet claim, and Trigger pressed before a touch ("nothing was sent; shield still active").
  - /trade re-quotes by itself after a SlippageExceeded refusal (before, the message said "Refresh the quote" with
    no way to do it).
- Not provoked (and why) is listed per row. Transactions, accounts and the program are unchanged.

## D99: wallet bridge render loop (2026-12-06, bug fix)
- Found by hand on the live app (Chrome, phone width, Phantom connected): navbar links did nothing, `/proof` stayed
  on "Reading your balances…", and the console showed thousands of `429 Too Many Requests` from
  api.devnet.solana.com.
- Cause: once the wallet runtime loaded, `WalletBridge` re-rendered `<Runtime>` on every state change.
  `ConnectionProvider` (@solana/wallet-adapter-react 0.15.40) builds its default config object on every render, so
  each render made a new `Connection`, and the wallet context object was new too. `Reporter`'s effect then called
  `onState` → `setRt` → re-render, an endless loop. The CPU was pinned (Next.js navigations never ran), and
  `/proof`'s balance read re-ran on each new connection.
- Fix: the bridge memoises the `<Runtime>` element (it re-renders only on its own state), and `ConnectionProvider`
  gets a module-level config. Transactions, routes and the program are unchanged.
- Check: `node perf/wallet_loop.mjs <baseUrl>` (390 px, wallet runtime loaded as for a returning user). Live before
  the fix: 4.96 s and 5.02 s CPU busy in 5 s idle, navbar click never navigated. Local production build after:
  0 s busy, no Solana RPC calls, navbar clicks 138 ms and 70 ms; the wallet picker still opens.
- Why the perf gates missed it: their idle runs never loaded the wallet runtime (no remembered wallet, no click).

## D100: clearer Trigger message when Hermes is rate-limited (2026-12-06)
- Found by hand on /positions: pressing Trigger before a touch showed "The SOL price in this update did not
  reach the strike. (Hermes: Hermes rate limit: next attempt allowed in 42 s)". The check was real (the relay
  reads the devnet push-feed account first and it returned NotTouched), but the bracket read as if the rate limit
  were the reason.
- Now: "Checked the latest Pyth price on devnet: SOL has not reached the strike yet. The backup check through Pyth
  Hermes was skipped: it is rate-limited for another 42 s. Nothing was sent…". Text only; the route is unchanged.

## D101: live sigma from realised Pyth volatility (2026-12-06, replaces the A20 fixed default)
- Pyth Benchmarks still returns HTTP 404 (rechecked 2026-12-06), so the keeper measures volatility itself from the
  Pyth SOL/USD price it already reads (the devnet push-feed account, Full verification). No extra Hermes calls (A17).
- keeper/sigma.ts samples one (publish_time, price) a minute into keeper/state/price_samples.jsonl (25 h kept,
  survives restarts). scripts/lib/vol.ts (decimal.js, no floats): 5-minute buckets, log returns, gaps over 15 min
  skipped, zero-mean realised variance per second annualised (31,536,000 s), at least 6 h and 60 returns, up to
  24 h, rounded to bps and clamped to the program's [3000, 20000].
- Writer: with ADMIN_KEYPAIR_PATH set, upsert_market (symbol, feed id and confidence cap unchanged) at most hourly
  and only on a change of 100 bps or more. upsert_market is admin-only, so this job holds the admin key on the
  keeper machine (user decision, a disclosed trust assumption). Simulated on devnet before use (success).
- The app shows "measured, set <time>" when the market's last_sigma_ts is after the 2026-12-04 seeding, else
  "fixed default". Tests: scripts/test_vol.ts (in npm run verify).

## D102: custom strikes on demand (2026-12-06)
- create_series accepts the admin or the keeper, so with no program change POST /api/series/custom creates a series
  at the strike a trader types, signed by the keeper wallet (about 0.00052 SOL rent each), then it is bought like
  any listed strike.
- Rules (scripts/lib/custom.ts, tested in scripts/test_custom.ts): whole cents; the program's side and 0.5% buffer;
  at most 15% from spot; the tier's live ladder expiry with at least 15 minutes left. The /trade hint shows exactly
  the accepted range (tested on 5,000 random prices).
- Convention: a custom series expires 1 s before its tier's ladder batch. It is never "the newest batch", so the
  keeper ladder, the touch farm, /api/health and the ladder centre ignore it; /api/markets lists it in that tier
  with custom: true. Duplicates return the existing series.
- Abuse limits: a global cap of 20 custom series per hour read from chain (series created in the last hour whose
  expiry is 1 s before another), plus 5 per IP per hour per server instance.
- Tested on devnet from a local production build: series F6SLy32H… created (3bwjTcqv…), listed as custom, quoted,
  ladder centre unchanged; a repeat request returned the same series; wrong-side, junk and bad-tier input refused
  in plain English.

## D103: faucet limits read from chain (2026-12-06)
- The per-wallet hour limit was a Map in server memory, so on Vercel each instance (and each cold start) had its
  own. Now the binding limits come from chain, which every instance sees: one drip per wallet per hour (a
  transaction in the wallet's recent history that the faucet wallet also signed), at most 5 faucet transactions a
  minute and 30 an hour for everyone. No database (SPEC 14). The in-memory per-IP minute limit stays as an extra
  soft layer only.
- scripts/lib/faucet_limits.ts (pure) + scripts/test_faucet.ts (in npm run verify). Tested on devnet from a local
  production build: drip to a new wallet (3wK1fuYE…), server restarted (memory empty), second request from another
  IP refused with WalletCooldown, "next in about 60 min".

## D104: landing-page CSS inlined (2026-12-06)
- Next 14 App Router has no CSS-inlining option, and the one external stylesheet was the only render-blocking
  request (it set LCP). app/scripts/inline-css.mjs compiles globals.css with the app's own Tailwind/PostCSS config
  into src/generated/inline-css.ts (gitignored, regenerated by next.config.mjs before every dev/build) and the root
  layout puts it in a <style> in <head>. generated/ is excluded from Tailwind's content scan (otherwise the CSS
  string feeds back into itself and grows every build).
- Same styling: 28 full-page screenshots (7 routes x 390/1440 x light/dark, API calls blocked) compared pixel by
  pixel before/after; the only differences were live values rendered on the server (read time, SOL price, active
  count).
- Lighthouse on `/`, local production build, 5 runs each: mobile LCP median 761 -> 666 ms, desktop 212 -> 182 ms.

## D105: CI, wallet adapters, E2E retries (2026-12-06)
- CI: actions/checkout@v5 and actions/setup-node@v5 (their release notes: v5 moved the action runtime to node24),
  ending the Node 20 deprecation warning. Swatinem/rust-cache@v2 already resolves to v2.9.3, which runs on node24.
- Wallets: an installed Phantom or Solflare registers as a Wallet Standard wallet and the adapter drops the legacy
  adapter with "…can be removed from your app". The legacy adapters are now added only when that wallet is not
  injected (same detection as the adapters' own source), so the warning is gone and the picker still lists a
  not-installed wallet with its install link. Checked headless: no wallet -> picker "Solflare, Phantom", no warnings.
- scripts/judge_e2e.ts retries network errors ("fetch failed") 3 times with backoff; HTTP errors are reported as
  before. Every call it makes is safe to repeat.

## D106: a Hermes-evidenced trigger, on purpose (2026-12-06)
- Every touch so far was triggered by the keeper's push-feed watcher (every 2 s), so the Hermes path (post a signed
  update with the Pyth receiver, then trigger_position) had never landed. The program accepts any Full-verified
  price published after purchase and before expiry, so a Hermes update is valid evidence.
- keeper/crank.ts gains WATCHER_SKIP_OWNERS (opt-in, empty by default). scripts/hermes_trigger_proof.ts runs one
  test wallet through the live app (faucet, custom strikes at the 0.5% edge, buy), polls the push feed over RPC,
  and only when a touch is visible fetches Hermes (latest, then the touching publish_time) and triggers with it;
  then claims. Results: docs/E2E_REPORT.md once it lands.

## D107: fewer public-RPC calls from browsers; CDN cache for /proof rows (2026-12-06)
- Balance reads (/trade Buy check, /proof quick start) went from the browser to api.devnet.solana.com, which
  rate-limits by IP. They now go through GET /api/funds?owner=, which reads with the server's RPC_URL. The browser
  still holds a devnet connection for the wallet adapter and for Revoke, which deliberately works without the
  Tripwire server (2-3 calls per press).
- /api/activity?part=rows (past transactions, 75 s to rebuild on a cold server over the public RPC) now sends
  `Cache-Control: public, s-maxage=30, stale-while-revalidate=86400` (5 s and no stale use when the list is
  incomplete), so Vercel's CDN serves the last complete list while it refreshes in the background
  (vercel.com/docs/headers/cache-control-headers). The ledger part stays no-store (fast, live invariants).
- Result: landed 2026-12-06. Rise $59.22 shield CA5VGtVd…, push feed showed $59.2495 at publish_time 1796543911;
  Hermes update for that second posted and accepted: tx ZU92epaZ38QDVQzATBGF2mjeJepxHUmLiFRaPos7su187sDVB75sJjYenMmukWAtknWpn3MS35Xn4HZp5SEsgHg. Claimed via the app: 2ZBdq4TzNE9jMhcPfqD4c57S5XUNJhV4YcSwMHeMDFR1u5Qb6SjAzzoyz56iSmoozqgeYTBnmYFZQLLDFFQnHHxe.
  The first attempt failed (ComputationalBudgetExceeded: with tightComputeBudget the Pyth SDK sums declared
  computeUnits, and trigger_position had none, so it got ~6,000). Fixed: TRIGGER_CU = 40,000 in scripts/lib/trigger.ts
  (also used by the app's Trigger-button Hermes fallback). Keeper restarted without WATCHER_SKIP_OWNERS.

## D108: dedicated devnet RPC (2026-12-06)
- Keeper `.env` RPC_URL/WS_URL and Vercel `RPC_URL` set to the Helius devnet endpoint (the user's free key; key in
  env only, never committed). Checked before use: genesis hash EtWTRABZ… (devnet); program account scans, signature
  history, 25 parallel getTransaction (1.2 s) and batch getTransactions all work; WebSocket gave 17 slot
  notifications in 6 s. The mainnet Helius URL would be refused by the app's genesis check.
- Live after redeploy: /api/activity uncached 5.5 s, a fresh rows build 4.4 s (was 43-75 s), faucet 2.2 s,
  /api/funds 0.9 s. The first 1h batch built on Helius (08:35 UTC) has all 4 strikes; the 07:50 batch built on the
  public RPC lost one to a 429.

## D109: hosted keeper tick, no always-on machine (2026-12-06)
- Why: the keeper ran on the builder's laptop and stopped for hours twice (overnight Dec 5-6; a reboot on Dec 6,
  ~09:05-12:30 UTC, when the 1h ladder lapsed and /api/health returned 503). Judging runs until Dec 17, with no
  budget for a server and no laptop left on.
- What: POST /api/keeper/tick (secret header `x-keeper-secret` = env KEEPER_TICK_SECRET; 503 when unset, 401 when
  wrong) runs ONE pass of the keeper duties on Vercel: feed refresh if stale, ladder, push-feed triggers,
  expiries, Autopilot, touch farm (if FARM_KEYPAIR_JSON is set). Logic in scripts/lib/tick.ts. Callers: an
  external scheduler about every minute, plus .github/workflows/keeper-tick.yml every 10 minutes as a backup.
- A ladder tier is created in ONE transaction (all its create_series instructions), so a timeout can never leave a
  half-built tier. The largest tier (24h, 8 series) is an 886-byte transaction (scripts/test_tick.ts).
  needsRefresh moved unchanged from keeper/crank.ts to scripts/lib/ladder.ts so both paths share it.
- Trade-offs: touches are checked about once a minute instead of every 2 s (the push feed itself updates about
  every 31 s, and the Trigger button still works any time); no measured sigma (needs hours of persisted samples),
  so the market keeps its on-chain sigma; one pass at a time per server instance only, so overlapping passes on
  two instances are possible: a duplicate trigger is refused in preflight, and the ladder re-reads chain state
  right before sending.
- Tested 2026-12-06 on a local production build against devnet, laptop keeper stopped: missing and wrong secret
  -> 401; passes took 2.5-10.7 s; at 13:15 UTC the tick rolled the 1h ladder (series 530-533) in one transaction
  5iStAuMc6xjgNx7gpj6DucTnrnngpAKjmyMTRUmxHk4QAuHWf8KtyH5WGVnaofsenRzgHPwPTsS626ir4v8NTgcZ (4 SeriesCreated events,
  59,440 CU, fee 5,000 lamports), and the farm step bought its Down and Up 0.6% shields
  (B7ZTB3JF…, 62kLcZkq…).
- Live 2026-12-06: the user set KEEPER_TICK_SECRET and FARM_KEYPAIR_JSON in Vercel, the GitHub repo secret, and a
  cron-job.org job (every minute). A hand call to the live route returned 200 (pass 520 ms); a manual run of the
  GitHub backup workflow got HTTP 200 (run 47663503955). The laptop keeper was stopped at 14:54 UTC; at 15:33 UTC
  the scheduled pass alone rolled the 1h ladder in one transaction
  3bVTTuM1ZBhyQ6MfJHiRBbAZrfLtBS71RANPocDxU7pppASyKFVx2YjveyTYeFhHp7cWMA3KrWyzTkUmM7Zdckfh (4 SeriesCreated, 59,440 CU),
  and /api/health returned ok:true, keeper active_on_chain.
- σ: the measured-σ job (D101) never wrote on chain (it needs 6 h of samples), so README, /proof and /api/markets
  now say σ is the fixed 80% default.

## D110: program upgrade 3, buy price pinning and feed-id lock (2026-12-06)
- Audit finding P1: buy_shield/auto_buy accepted any Full-verified SOL/USD PriceUpdateV2 up to 60 s old, so a buyer
  could post the most favourable Hermes update of the last minute and buy a strike the real price had already
  crossed. Fix: the buy price account is pinned to the push feed (it only moves forward), and the strike buffer
  widens by 0.02% per second past 30 s of age (1.1% at 60 s). Rejected: a 10-30 s max age (Pyth's devnet pusher
  runs ~31 s, so most buys would fail with StaleOracle); a fresh price posted per buy (several transactions, A18).
  Triggers still accept any Full-verified update in the window: that is the permissionless-proof design.
- Audit finding P2: upsert_market could switch an existing market's feed id or tighten max_conf_bps, letting the
  admin block triggers. Fix: feed id fixed once set; max_conf_bps may only go down when no position is Active.
- New errors appended at the end of the enum (existing codes unchanged). TypeScript mirrors the buffer
  (scripts/lib/math.ts strikeBufferBps, parity test in scripts/test_math.ts). Deployment: docs/PROOFS.md, upgrade 3.
- Not done (not requested): a fee withdrawal instruction (fees stay in fee_token).

## D111: snapshot fallback after one failed read (2026-12-06)
- /api/markets sometimes showed the committed SNAPSHOT (2 days old). Captured live_error:
  "failed to get block time for slot 530152464: Block not available for slot 530152464". readState now falls back
  to the wall clock when getBlockTime throws (it already did for null), and getInputs serves the last good live read
  (< 5 min) before the snapshot. The snapshot file was regenerated from devnet (2026-12-06, 556 series).

## D112: fixes from audit 2 (2026-12-06 evening, asked for by the user: "whatever u can solve, solve that")
- RPC failover (scripts/lib/rpc.ts): the app server's Connection uses a fetch that sends a request again to
  `https://api.devnet.solana.com` when Helius answers 401/403/429/5xx or is unreachable, then skips Helius for 60 s.
  Reason: the Helius free-tier quota is unknown to us and judging runs until Dec 17. web3.js's own 429 retry is
  off for this Connection so the switch is immediate. Counters on /api/health (`rpc`). Checked 2026-12-06 against
  real endpoints: a Helius URL with an invalid key answered HTTP 401 and getSlot/getGenesisHash were served by the
  public devnet RPC (devnet genesis hash). Live keeper pass after deploy: wick step scanned 16 seconds, 3 shields near strike.
- Faucet day cap: 20 drips a day for everyone (hour cap lowered 30 -> 10). 4.6 SOL / (20 x 0.02 SOL) is about
  11.5 days of worst-case draining from Dec 6, so the faucet lasts until judging ends.
- Autopilot fire cap in the keeper pass: at most 6 auto_buys an hour (counted from chain: Active positions bought
  in the last hour by owners of fired rules). Each auto_buy makes the keeper pay position rent; TEST USDC is free.
  The program itself is unchanged here.
- Wick scan in the keeper pass: for Active positions within 1.5% of spot, signed Hermes updates are fetched for
  every 4th second since the last scan (at most 64 s back; GET /v2/updates/price/<t> returned the update published
  at exactly <t> on 2026-12-06) and a touching one is posted and used to trigger (the D106 Hermes path). A
  read-only live run fetched 16 samples in 1.6 s. 10-minute pause after any Hermes error (quota [UNVERIFIED]).
- /trade opens on Sleep 8h instead of 1h, so the first price shown is not a 1h strike 0.6% away.
- Program upgrade 4: `withdraw_fees` (admin; only fee_token, never vault_token, so collateral and invariants are
  untouched; `InsufficientFees`) and `set_keeper` (admin; replaces the series authority, e.g. after a key leak).
  2 new Rust tests (79 total); the harness fee ledger now subtracts withdrawn fees. Deployment: docs/PROOFS.md.

## D113: Landing restyle on a framed dark layout (Dec 6)
- Reference: roster.finance's design language only (no text, names or assets): near-black neutral palette, hairline
  "blueprint" frame with crosshair marks, centered hero and two-tone section heads, cell grids, mono labels.
- Dark is now the default theme; the toggle saves "light". Palette re-checked for WCAG AA: lowest text contrast
  5.45:1 (light, green on wash), 6.95:1 (dark); form borders >= 3.55:1.
- Headings use self-hosted Space Grotesk 500 latin (13 KB, OFL, notice in app/public/fonts/README.txt), preloaded,
  `font-display: optional` (no layout shift, no render delay). Body text stays on system fonts.
- Landing content is unchanged in substance: live terms table, live ledger counts, receipts, Phoenix vs Pyth,
  comparison, FAQ, try-it. New: three product cards with drawings labelled "schematic · not data"; the timeline
  example stays labelled illustrative. Perf: docs/PERF_REPORT.md (D113).

## D114: Opening animation on the landing page (Dec 6)
- Same effect as roster.finance's load sequence, rebuilt from scratch in CSS only (no JavaScript, no library): badge
  and headline sharpen from a blur and rise 8 px; the lede reveals word by word; buttons and the disclaimer follow;
  the live terms panel appears through a tile dissolve (16 × 8 page-coloured tiles fading out in a fixed scattered
  order). Done about 1.7 s after load; no animation keeps running.
- Only opacity, transform and filter are animated; the headline starts at 0 ms, so LCP is not held back.
- `prefers-reduced-motion: reduce` turns all of it off (checked: 0 animations, tiles hidden).
- Decoration only: no data is animated or invented. Perf: docs/PERF_REPORT.md (D114).

## D115: Scroll and hover motion, payout simulator, quadrant, footer (Dec 6)
- From a frame-by-frame study of roster.finance (keyframes, transitions, scroll behaviour, hover states), rebuilt in our
  own form, no text or assets copied. Motion is CSS only and runs only where scroll-driven animations are supported
  (`animation-timeline: view()`); elsewhere the page is static. All of it is off under prefers-reduced-motion.
  - Section heads rise in; the main part of each heading fills from grey to ink as it scrolls up (one element, no
    per-letter spans); rows, cells and cards stagger in; live ledger counts count up (CSS @property counter; the
    real number stays in the DOM for screen readers and other browsers).
  - "Built on" is a slow marquee (pauses on hover); landing buttons roll their label on hover; cards lift; arrows
    nudge; nav and footer links grow an underline; the hero pill gets one light sweep.
- New: "Drag the wick" simulator (client island, +2.6 KB JS on / only): live strikes and costs from the server,
  the visitor drags the most extreme SOL price; bigint money, labelled "your what-if, not a forecast".
- New: "The empty square" quadrant (static SVG) placing each option from the comparison table on two axes.
- New: left-aligned heads with side ledes for Why Solana and FAQ; closing section with a line drawing; footer with
  Product / Read / Source links on every page.
- Not taken: rotating sourced-quote cards (we have no verified quotes; CLAUDE.md rule 4).
- Perf guard: below-the-fold rows use `content-visibility: auto` (style/layout before first paint 900 → 700 ms
  under 4x CPU throttle); tile dissolve trimmed to 12 × 6. `perf/responsive.mjs` gained a narrow `data-clip-ok`
  opt-out for three deliberate decorative clips (marquee, shine, screen-reader copy); the slider is 44 px tall.

## D116: Live terms for every expiry, odds bars, vault coverage figure (Dec 6)
- Side-by-side with roster.finance (Lighthouse on its home page, same tool: mobile 32–33, LCP 17.9–19.2 s, TBT
  4.0–4.4 s, 2,427 KB JS, 131–137 requests, HTML 377 KB brotli; desktop 52–55). Ideas taken, weight not.
- Live terms panel: tabs for 1h / Sleep 8h / 24h / 7d with real terms for every tier. CSS-only tabs (native radios
  and labels: arrow keys work, no JavaScript). The table and the phone list became one responsive row markup with
  short class names (24 rows ship twice, in HTML and in the RSC payload).
- Odds shown as a bar per row (grows in on scroll where supported).
- Vault coverage: one large live figure (vault balance ÷ locked payouts, rounded down) with a bar of locked vs the
  80% cap; labelled admin-funded devnet vault.
- Known, not changed before the freeze: the inlined CSS (D104) also appears in the RSC payload, so every page ships
  it twice (~35 KB raw). Next 14.2 has no built-in fix; upgrading Next or reverting D104 is out of scope now.

## D117: Read the trader's Phoenix position; basis-adjusted strike (Dec 6)
- Why: the second rating named "Phoenix is display-only; Autopilot relies on a typed liquidation price" and "basis
  risk" as the two product gaps a perp trader would hit first.
- Source (official docs, then checked on live responses 2026-12-06):
  `GET https://perp-api.phoenix.trade/v1/trader/state/{authority}` (public, `security: []`): `snapshot.subaccounts[].positions[]` with `symbol`,
  `basePositionLots` (signed decimal string), `entryPriceUsd`; `margin.positions[symbol].liquidationPrice
  { value, decimals }` (value -1 = no boundary). Lot size from `GET /v1/view/exchange/market/SOL`
  (`baseLotsDecimals`). Live accounts found through `GET /v1/trades/SOL/fills` plus the fee payer of each fill's
  transaction; none of them is ours, and none is named in the repo.
- New route `GET /api/phoenix/position?owner=<wallet>` (address validated with `PublicKey`, 10 s cache per wallet,
  bounded). Parsing is pure and bigint-only in `scripts/lib/basis.ts`; `scripts/test_basis.ts` added to verify.
- Basis-adjusted strike: Pyth equivalent = Phoenix liquidation − (Phoenix mark − Pyth); then 0.30% toward the
  price (long: up, rounded up to the cent; short: down, rounded down), so the shield is touched first while the gap
  stays within the buffer. Offered only when inside the custom-strike range (0.5–15% from SOL, same check as the
  server); otherwise the UI says the position is not close to liquidation.
- /trade: "Read my Phoenix position" in "Your perp"; it fills side, size and entry, uses Phoenix's liquidation price
  instead of the leverage estimate, switches to the matching shield, and "Use this strike" fills the custom box.
  The page keeps the read across the table remounting. Fixed while testing: scenario C claimed a payout when the
  shield was on the other side from the liquidation (e.g. short + Drop shield); it now pays only when matched.
- Autopilot: the same reader fills side and the Pyth-equivalent liquidation level (no extra buffer: the rule has its
  own trigger distance). The rule stores that number; it does not follow later Phoenix changes (said on screen).
- Not done: settling against the Phoenix account itself (Phoenix is mainnet, Tripwire devnet), and following a
  position automatically after arming. No program change.

## D118: Upgrade authority to a 2-of-2 Squads v4 multisig (Dec 6)
- Why: the rating named "the program can still be upgraded by one key" as a trust gap. The user chose 2-of-2:
  the admin key + the author's Phantom wallet `8tQsMsjdk7tvY7PuJbkcgsZy3NdV6ZpkQ9SQXDDx1tQj`.
- Multisig `Epg3w2VMkidYi9Eoes2r3sDzJA6K5jkkDh67fkohK522`, vault `HYGGjXybGx3XPJyq3rwKxLodFWkRbCHDApDYuu2QMb1H`; threshold 2, no config authority (members and threshold cannot be changed), no
  time lock. `solana program set-upgrade-authority … --skip-new-upgrade-authority-signer-check` (a PDA cannot sign),
  signed by the old authority. Proofs and signatures in docs/PROOFS.md.
- Scope: only upgrades moved. The in-program admin role (fund, σ, pause, keeper) is still the single admin key,
  and it is still bounded by the program (cannot touch locked collateral or block trigger/claim/expire).
- Honest limit: both members are the author's, so this stops a single stolen key, not the author. Any program fix
  from now on needs a Squads proposal approved from the Phantom wallet too; none is planned (freeze).

## D119: Live-site audit fixes: picked row opens on /trade, author wallet label, one row per transaction (Dec 8)
- Why: a full audit of the live site (every route, 36 responsive views, 477 links, axe, the controls clicked in
  a browser) found three things a judge would notice.
- Home "Live terms" rows and the wick slider's "Buy it on /trade" link went to plain `/trade`, which always
  opened on the default strike: clicking "Rise $62.27" showed "Drop to $57.53". They now link to
  `/trade?series=<address>`; the trade page opens on that series' expiry, side and strike, or says the shield is
  no longer listed (its batch rolled over) and opens the default.
- The author's own Phantom (Squads member 2) bought during the demo recording and was shown as "user wallet" on
  /proof, while the site says it claims no outside users. It is now `author_wallet` in `deployments/devnet.json`
  and labelled "author's wallet (project)".
- /proof "Latest program transactions" showed one row per event, so a keeper transaction that creates 4–6 series
  looked like the same signature repeated. Rows are now grouped per transaction and action ("create_series ×4"),
  with a proof link for each position ("proof 1 · proof 2").
- Commit 1957853; `scripts/verify.sh` VERIFY OK (79 Rust tests passed, 0 failed); checked on the live site.

## D120: Cosmetic fixes from the same audit (Dec 8)
- One time format everywhere, in UTC ("Dec 8, 15:15:39 UTC", `utcTime` in `shared/format.ts`): before, /trade,
  /positions and /guard showed the browser's local time with no zone and /proof used `toLocaleString`.
- /trade vault and locked amounts with thousands separators and 2 decimals (full precision on hover).
- Position proof "Payout / paid" → "Payout / cost paid" (it read as a partial payout); series shown as Drop/Rise.
- Down/Up → Drop/Rise in every user-facing label (`sideName`); Autopilot "8h" → "Sleep 8h". Autopilot keeps no 7d
  option on purpose: it is a minimum ("shield must last at least"), so 24h already allows 7d shields.
- Wick slider: gains rounded down (costs are rounded up), so "you pay" + "what-if" add up to the payout.
- Chart distance rounded to the nearest 0.01% like the server, so it equals the strike's "% away".
- A tab title per page ("Trade · Tripwire", …); the 404 title no longer repeats the suffix.
- Commit a0c3492; VERIFY OK; checked on the live site with the browser set to Asia/Kolkata and America/New_York.

## D121: Live "outside wallets" counter; end-to-end test wallets are project wallets (Dec 8)
- Why: the author plans to ask people to try the app after submitting, and the user asked for the submission to
  claim "10+ users" before any existed. That would be fake data (CLAUDE.md rule 1) and anyone can check owners on
  chain, so the count is computed instead: distinct owners of Position accounts that are not a project wallet
  (`server/wallets.ts`, from `deployments/devnet.json`), and the positions they own. Home shows it in the live
  numbers; /proof lists every outside wallet with a link to its positions.
- Found while building it: the 11 fresh wallets created by the project's own end-to-end runs
  (docs/E2E_REPORT.md, docs/e2e/*.jsonl) were not in the deployment record, so they were shown as "user wallet"
  and the first count read 10 outside wallets. They are project wallets: now `e2e_test_wallets`, labelled
  "E2E test wallet (project)". The true count on 2026-12-08 09:11 UTC: 0 outside wallets, 209 positions.
- Rule from now on: any wallet the project creates must be added to `deployments/devnet.json` before it buys,
  or it would be counted as an outside wallet (RUNBOOK).
- Commit 8b500b8; VERIFY OK (79 Rust tests passed, 0 failed); live counter read from the deployed site.

## D122: final live-site audit fixes (2026-12-08)
- Phones: the header's Connect button (min width 6.5rem) pushed the page 5-60 px wider than 320-375 px screens.
  Below `sm` the button has no minimum width, the header gaps/padding are tighter, and under 360 px only the logo
  mark shows (the link keeps aria-label "Tripwire home"). Checked locally: no horizontal overflow on /, /trade,
  /proof, /guard, /positions at 320, 360 and 375 px.
- /proof notes and milestones said "Down" for Drop shields; the text now says "Drop" (display text only; the
  on-chain kind is still `Down`).
- Home live stats showed two read times a minute apart; it now shows one ("Read HH:MM UTC", or a range when the
  two reads differ).
- During the audit one real custom strike was created on devnet by the keeper wallet (Drop $58.50, 8h) to test the
  custom-strike flow end to end; no purchase, no change to the outside-wallets count.

## D123: first outside wallets (2026-12-08)
- The live counter (D121) went from 0 to **10 outside wallets with 23 shields** (read 2026-12-08 11:04 UTC from
  /api/activity?part=ledger; 236 positions in total). Each wallet is new, got its first SOL from the site's faucet
  (2jBUoPYa…), and first appeared between 10:23 and 10:54 UTC. None of their keys exist on the project machine.
  Chain data cannot show who holds a wallet; the author confirmed the 10 wallets belong to 10 different people the
  author sent the link to. README and the submission text quote the counter's number as a minimum ("10+", "23+").

## D124: live counts are no longer animated (2026-12-08)
- Bug seen on a phone: the home page showed **0 outside wallets / 0 shields** (and 8 / 18 on a desktop) while the
  chain read 10 / 23. Cause: the live numbers counted up from 0 with a scroll-linked CSS animation
  (`animation-timeline: view()`, range `entry 10% cover 40%`), so a cell low on the screen showed a partial value.
- Fix: the animation is removed; each count renders the real number as plain text. Checked on a local production
  build at 390 px and 1440 px, at five scroll positions each: every cell showed the API's numbers.
