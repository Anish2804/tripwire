# Tripwire verification report (read-only pass 2)

Run 2026-12-04, 21:15–21:42 UTC, on commit `5fd25cf` (origin/main). Two servers were checked:
- **Live app:** https://tripwire-devnet.vercel.app (Vercel production).
- **Local app:** `http://127.0.0.1:3000` on LAPTOP-U4OK7D3B (WSL2), which also runs the keeper.

Pass 1, with the fixes that followed it, is in git history at `5fd25cf:docs/VERIFICATION_REPORT.md`.

No code, config or git history was changed, and nothing was deployed. Actions that were not pure reads:
- **Mutation tests:** run in a throwaway clone (`~/tw-fresh2`), restored, then the clone was deleted.
- **Keeper restart (F7):** the keeper was stopped and started.
- **SNAPSHOT test (G4):** a temporary port-3001 server with a dead RPC, then killed.
- **Faucet (G1):** refused calls only.
- **Relay (G3):** a simulated call that was refused; nothing was sent.

This file is the only one written. Statuses: PASS · FAIL · PARTIAL · ABSENT · UNVERIFIED.

## A. Environment and build
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| A1 | Tool versions, scipy | solana-cli 4.1.2; anchor-cli 1.2.2; rustc 1.99.1; cargo 1.99.1; node v22.22.1; Python 3.14.4; `.venv/bin/python -c "import scipy"` → 1.18.1 | PASS |
| A2 | anchor build, warnings | the fresh-clone `anchor build` → `Finished release in 2m 55s`; verify prints `^warning` lines and there were none | PASS |
| A3 | verify on a fresh clone, no .env/keys | `git clone` from GitHub → `.env`, `keys`, `target`, `.venv`, `node_modules` absent; `npm ci` 67 s; `npm run verify` → `Rust tests: 73 passed, 0 failed`, `VERIFY OK in 1010s` (1079 s total). Warm run (pass 1): 102 s. SPEC asks for ~2 minutes; the cold time is Rust compilation (TS step starts at t+453 s, Rust tests at t+527 s) | PARTIAL (green; cold 1010 s) |
| A4 | app build | fresh clone: app tsc + `next build` → `✓ Compiled successfully`; the same commit also built on Vercel (deployment 4jmbcp5va, Ready) | PASS |
| A5 | .gitignore | `git check-ignore`: .env, .env.local, keys/x.json, foo-keypair.json, a.keypair.json, target, .venv, node_modules are all ignored; `git ls-files` lists no key files | PASS |

## B. On-chain program
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| B1 | 10 core instructions | lib.rs:31 init_vault, :59 fund_vault, :80 withdraw_free, :110 upsert_market, :139 create_series, :168 set_paused, :175 buy_shield, :204 trigger_position, :239 claim_payout, :268 expire_position. None missing; the only extras are the 3 L1 instructions | PASS |
| B2 | L1 | :287 create_or_update_rule, :341 revoke_rule, :352 auto_buy | PASS (PRESENT) |
| B3 | Accounts and seeds | state.rs:5-14 seeds vault, vault_token, fee_token, market, series, position, rule, authority; Position purchase_ts:111, status:112, trigger_price:113, trigger_publish_ts:114; Rule:121; Authority is a data-less PDA (AutoBuy `seeds=[AUTHORITY_SEED]`) | PASS |
| B4 | Named errors | 38 variants; all 34 SPEC/A13 names checked by grep; none missing | PASS |
| B5 | buy rules | buy.rs:39 Paused; series PDA seeds + `series.market == market`; :41 TooLateToBuy (≥600 s); :42 PayoutOutOfRange; `Account<PriceUpdateV2>` (receiver owner); oracle.rs:49 Full; :51 WrongFeed; :55 confidence ≤ max_conf_bps (100 = 1%); :68-70 FutureOracleTimestamp; :72-74 StaleOracle with `buy_max_age_secs` (60, lib.rs:44); state.rs:21 compile-time `assert!(DEFAULT_BUY_MAX_AGE_SECS <= MAX_BUY_MAX_AGE_SECS)` (no setter exists); buy.rs:50/55 WrongSideOfStrike, :52/57 TooCloseToStrike (0.5%); :73 SlippageExceeded; math.rs:118 empty vault; :121-124 utilisation ≤ max_util (8000) | PASS |
| B6 | trigger rules | lib.rs:209 Active; :211 GraceElapsed; read_in_window → oracle.rs:49/51/55 Full, feed, confidence, :82 ProofBeforePurchase, :83 ProofAfterExpiry; lib.rs:217 NotTouched. read_in_window has no age-against-now check | PASS |
| B7 | claim: no oracle, ignores pause | ClaimPayout = owner, vault_state, position (has_one owner), usdc_mint, vault_token, owner_token, token_program; lib.rs:241 is its only check (Triggered). Devnet claims 5Qjf7NtG… and 67iBobmY… contain no push-feed account (E4) | PASS |
| B8 | expire | no signer in ExpirePosition; :271 Active, :274 GraceNotElapsed (`now >= expiry + grace`); locked −= payout, active_count −= 1 | PASS |
| B9 | withdraw and pause | lib.rs:89 `amount <= vault_token.amount − locked` else InsufficientFreeLiquidity; `paused` is read only at buy.rs:39 | PASS |
| B10 | no floats, checked math, round up | `grep f32\|f64 programs/` → none; Cargo.toml:13 `overflow-checks = true`; math.rs:139 premium `div_ceil`, :147 fee `div_ceil`, :125 utilisation `div_ceil` | PASS |
| B11 | events | 13 `emit!` (lib.rs 12 + buy.rs 1), one per instruction; tests every_state_change_emits_an_event and l1_state_changes_emit_events pass | PASS |
| B12 | status machine | trigger needs Active (:209), claim needs Triggered (:241), expire needs Active (:271); t09 double trigger, t10_t11 claim-before-trigger and double claim pass | PASS |
| B13 | auto_buy and revoke | lib.rs:358 UnauthorizedAgent, :359 RuleRevoked, :360 RuleFired, :361 RuleExpired, :362 MarketMismatch, :364 KindMismatch, read_fresh, :373/:377 NotInDangerZone, :374/:378 StrikeOutsideBound, :381 HorizonTooShort, :382 NoDelegation (delegate == authority && delegated ≥ max_total_cost), execute_buy(max_cost = max_total_cost, owner = rule.owner), fired = true. On devnet the arm tx RbiqUvTG… = `createIdempotent, Tripwire, spl-token:approveChecked`; the revoke tx 2XuGun1U… = `Tripwire, spl-token:revoke` | PASS |

## C. Pricing
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| C1 | 41-entry table | math.rs `PHI_TABLE: [u64; 41]` = [1000000, 920344, … 63]; gen_phi_table.py:33 `round(2 * norm.cdf(-i / 10) * ONE) for i in range(41)` | PASS |
| C2 | atanh, isqrt, interpolation, clamp, utilisation | math.rs ln_dist_1e12 (y + y³/3 + y⁵/5), isqrt :57, interpolation, `clamp(P_MIN=10_000, P_MAX=950_000)` :112, knee 5000 → +5000 bps over 3000 bps (1.5x at 80%) :126-129, hard revert :121-124 | PASS |
| C3 | limits | MIN_PREMIUM 10_000 (:14), cap 9_500 bps (:140), fee_bps 30 on chain | PASS |
| C4 | sample quotes vs scipy | scripts/lib/math.ts (bit-identical to the program: 1,213 vectors + a live buy) vs `2·norm.cdf(−x)`, sigma 8000. **24h 9%:** 2.4482% vs 2.4306%, +0.723%. **8h 9%:** 1.0000% (floor; raw 0.0096%). **1h 0.6%:** 48.1450% vs 48.1386%, +0.013%. **1000 USDC 24h 3%:** 46.7417% vs 46.6979%, +0.094%, premium 467.417 + fee 1.402251. All favour the vault | PASS |
| C5 | pricing.rs | 12 tests incl. touch_vectors_match_python_reference (>1,000 rows), monotonic_in_distance_and_time, monotonic_in_sigma, clamps_and_far_strikes, premium_rounding_floor_and_cap | PASS |

## D. Tests (fresh clone: 73 passed, 0 failed)
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| D1 | refusals 1–16 | refusals 27 passed: t01_stale_oracle_refused, t02_wide_confidence_refused_on_buy_and_trigger, t03_slippage_refused_and_onchain_quote_matches_math, t04_utilisation_cap_refused, t04b_empty_vault_refused, t05_buffer_and_wrong_side_refused, t06_proof_published_before_purchase_refused, t07_proof_published_after_expiry_refused, t08_trigger_without_crossing_refused, t09_double_trigger_refused, t10_t11_claim_before_trigger_and_double_claim_refused, t12_admin_withdraw_below_locked_refused, t13_expire_before_grace_refused, t14_wrong_feed_refused, t15_fake_price_account_refused, t16_trigger_after_grace_refused | PASS |
| D2 | allowed 17–20 | t17_claim_reads_zero_oracle_accounts, t18_late_proof_after_expiry_inside_grace, t19_expire_releases_locked_collateral, t20_pause_blocks_buy_only: ok | PASS |
| D3 | extra 29–32 | t29_wrong_mint_refused_on_buy, t30_wrong_claim_destination_refused, t31_pda_substitution_refused; 32 is covered by admin.rs non-admin tests (fund, withdraw, upsert, create_series stranger, set_paused, init_vault non-authority) | PASS |
| D4 | autopilot + I5 | 13 passed (a1–a8 + 5); harness.rs:249 and :253 I5 | PASS |
| D5 | fuzz | 1 passed, 16.06 s; 300 sequences × 40 steps; buy, trigger, claim, expire, fund, withdraw, pause, arm, revoke, auto_buy; `assert_invariants()` after every step (fuzz.rs:91) checks I1 :239, I2 :279, I3 :274, I4 :247, I5 :249/:253 | PASS |
| D6 | mutation | throwaway clone, `--no-fail-fast`. ProofBeforePurchase removed → `t06_proof_published_before_purchase_refused ... FAILED`. 0.5% buffer removed → `t05_buffer_and_wrong_side_refused ... FAILED` (+ autopilot stale_oracle_and_buy_rules_still_apply). Utilisation cap removed → `t04_utilisation_cap_refused ... FAILED` (+ pricing utilisation_cap_is_exact, utilisation_and_premium_vectors_match_python). Restored (sha 86272b8f…), copy deleted | PASS |
| D7 | nothing ignored | `grep -rnE '#\[ignore\|\.skip\(\|it\.only\|// *assert'` → none; every suite reports `0 ignored` | PASS |

## E. Devnet deployment and proofs
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| E1 | program id, deploy | Anchor.toml:12,24, lib.rs:22, README, and live /proof all show `TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif`; `solana program show` → Authority 26veNMBP…, slot 529496391, 489,056 bytes; `solana program dump` sha256 = local build = `86272b8f…` | PASS |
| E2 | vault | admin 26veNMBP…, mint TESTpCnD…, locked 11.000000, active_count 6, paused false, balance 49,999.082609, fees 0.057260, utilisation 0.02% (cap 80%), grace 3600, buy age 60 | PASS |
| E3 | markets and series | SOL/USD, sigma 8000, conf 100 bps, feed ef0d8b6f…b56d. 180 series: 152 live, 28 expired. No duplicate (kind, strike, expiry). The keeper refreshed the 1h and 24h tiers at 21:24–21:25 (spot drift). The API shows only the newest batch per tier. Expired series accounts are never closed | PARTIAL (ladder current; accounts stay) |
| E4 | every listed signature | 13 unique (proofs, milestones, README). getSignatureStatuses: 11 finalized ok, 2 finalized with the intended error. getTransaction logs: 3zbBBLxD CreateSeries keeper 12,572 · 5FrFLNHD BuyShield farm 30,700 · 4o7e8aTy TriggerPosition farm 13,063 ProofBeforePurchase · 2gwnBrKi TriggerPosition keeper 13,192 · 5Qjf7NtG ClaimPayout farm 14,138 · 27K4adZu TriggerPosition keeper 13,192 · 67iBobmY ClaimPayout UI test 14,138 · 3cnyP2tx ExpirePosition keeper 9,553 · RbiqUvTG CreateOrUpdateRule UI test 10,765 · 4X9w5LEU AutoBuy keeper 43,090 · 2XuGun1U RevokeRule UI test 4,361 · 33D57Zyc BuyShield farm 32,023 · 39XggPCV BuyShield farm 22,280 WrongSideOfStrike. All match their labels | PASS |
| E5 | failed attack | 4o7e8aTy… err Custom 6012, log `Error Code: ProofBeforePurchase` | PASS |
| E6 | trigger and oracle-free claim | triggers 2gwnBrKi…, 27K4adZu…; claims 5Qjf7NtG…, 67iBobmY… with no push-feed account. Also during this pass: keeper trigger CqbHH8ae… (position 8R1bwbSE…, purchase_ts 1796417760 < publish 1796419498, $61.172416 ≤ strike $61.22) and claim 3frCtzHr… | PASS |
| E7 | wallet labels | fee payer per tx matches the label: keeper wallet 13Bfg1Sx; keeper test wallet G4qXWxF5 (farm); UI test wallet (project) 9f4qDyPt. /proof shows "keeper test wallet" 8× and "UI test wallet (project)" 5× | PASS |
| E8 | TEST USDC | `TESTpCnDEY4EvNj9XfvPeKpn2iWNgywrQPwmAM4UeiF`, 6 decimals, mint authority admin 26veNMBP…, no freeze, supply 1,101,000; API `"currency":"TEST USDC"`, UI "DEVNET · TEST USDC" pill | PASS |

## F. Keeper and operations
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| F1 | keeper running | one node process on LAPTOP-U4OK7D3B (WSL2), pid 1147357, started 21:24:50. `GET :8787/health` → updated 21:28:02, last_tx farm_buy_shield 4HBXJ5G6…, last_error null, every loop under 60 s old except the ladder (21:25:15, 5-min cadence). Local `/api/health` → keeper ok, age 0. Hosted `/api/health` cannot see it (see G2). Log tail: only info lines since the restart | PASS (on a laptop) |
| F2 | loops | log: sigma `"source":"fallback","fallback_bps":8000,"detail":"benchmarks HTTP 404"`; ladder `refreshing 24h tier … spot drifted 170 bps` + create_series 3B9rztKW…; watcher `touch detected` 8R1bwbSE… → trigger_position CqbHH8ae…; claim_payout 3frCtzHr…; farm `keeper test wallet bought` 4HBXJ5G6…; expire (pass 1) 2UatzJth…; autopilot rules refreshed 21:27:54 (0 armed); auto_buy (pass 1) 4X9w5LEU… | PASS |
| F3 | Hermes | trigger.ts:19 `https://pyth.dourolabs.app/hermes` + :45 `/v2/updates/price/…`; key only from `process.env.PYTH_API_KEY` (hermes/update/route.ts:42); the keeper has 0 Hermes references (watcher uses the push-feed websocket); route.ts:19 at most 1 call per 60 s, :52 5-min back-off on 429. Requests per minute while running: 0 (only on POST /api/hermes/update). The Hermes path still returns `hermes HTTP 429: rate limit exceeded` (G3 output), so it has never posted | PARTIAL |
| F4 | touch farm | first farm buy 5FrFLNHD… at 17:38:05 UTC. Farm (G4qX) positions: 20 = 10 Claimed (each triggered then claimed), 6 Active, 4 Expired. Balance 0.486548 SOL / 1,002.237087 TEST USDC | PASS |
| F5 | balances, runway | SOL / TEST USDC: admin 1.2273 / 50,000; keeper 1.9047 / 0; farm 0.4865 / 1,002.24; faucet 0.9585 / 998,000; UI test 0.0173 / 998.62. Keeper spend from pass 1 is about 0.065 SOL/h, so about 29 h runway (ESTIMATE). The faucet's 0.9585 SOL covers about 47 grants of 0.02 SOL | PASS (estimate) |
| F6 | buys possible | breaker LIVE, utilisation 0.02%, `/api/quote … "buyable": true` on the live and local servers | PASS |
| F7 | restart | stop 21:22:40 (0 processes), start 21:24:44, observed to 21:27:44: 1 process. No error lines. 0 repeated signatures among the 400 log lines checked. On chain, 0 duplicate (kind, strike, expiry) series across 180. Actions after the restart were new work: drift-driven ladder refresh, one real trigger, one claim, two farm buys | PASS |

## G. API routes
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| G1 | faucet | live and local, POST wallet 71StaAuH… twice → `{"error":"AlreadyFunded",…}` HTTP 409 both times. Grant, from pass 1 fixes: hWb1oLvK… (0.02 SOL + 1,000 TEST USDC); TooFast and WalletCooldown were shown live in pass 1 fixes. On Vercel the cooldowns are per instance (README) | PASS |
| G2 | markets, quote, agent/quotes, health | live: /api/markets LIVE, spot $61.295, oracle age 28 s, HTTP 200; /api/quote buyable, p 40.67%, HTTP 200; **/api/agent/quotes HTTP 404 (not built, not in SPEC)**; **/api/health HTTP 503, `ok:false`, `keeper: not_visible_from_this_server`, and its "latest keeper transaction" is B9FUaLb5…, the admin→keeper SOL transfer: the keeper received but did not sign it, so it is not evidence of keeper activity (bug: filter to keeper-signed transactions)**. Local /api/health was 503 during the restart (stale, 108 s) and 200 `ok:true` afterwards | PARTIAL |
| G3 | relay with keeper stopped | keeper processes = 0; POST /api/hermes/update on the live and local servers → `status not_touched … NotTouched` (simulated, nothing sent; attempts: push_feed, then hermes 429). A successful relay trigger with the keeper off: 27K4adZu… (Gate 3). UI string `Triggered (relayed by keeper wallet)…` positions/page.tsx:33 | PASS |
| G4 | SNAPSHOT label | temporary server with `RPC_URL=http://127.0.0.1:9` → /api/markets `SNAPSHOT`, as_of 18:01:13, "Devnet could not be reached; showing a saved snapshot. Buying is disabled." | PASS |
| G5 | no secrets | live: 16 client chunks (5 pages) and 4 API responses scanned for PYTH_API_KEY and the first 16 bytes of 4 keypairs → 0 hits; 0 `NEXT_PUBLIC` uses | PASS |

## H. Frontend
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| H1 | pages | trade, positions, positions/[pda], proof, guard page.tsx; all return HTTP 200 live | PASS |
| H2 | /trade elements | code has all of them (SNAPSHOT 6, DEVNET 4, TEST USDC 11, 1h/8h/24h/7d, MANUAL 3, the disclosure, Scenario 4, utilisation bar). The live 390 px render shows the header, LIVE and "Buying open" badges, pill, Down/Up, presets, ladder, payout, ticket, disclosure, MANUAL perp panel. **The wallet-signed Buy click was not exercised (needs a browser with Phantom/Solflare on devnet)** | PARTIAL |
| H3 | no float money | `parseFloat\|toFixed\|Math.random` in app/src → 0; `Number(` only for sorts, timestamps, the util bar, horizon hours (guard:177) and the faucet lamports constant | PASS |
| H4 | errors mapped | 38 program errors, unmapped `[]` | PASS |
| H5 | /positions | server/positions.ts:15 `listPositions` (getProgramAccounts); Claim via /api/tx/claim (67iBobmY…), Trigger via relay (27K4adZu…); Solscan devnet links | PASS |
| H6 | /proof | live /proof: program id, "Proof table (real devnet transactions)", ProofBeforePurchase log, labels, I5, What's real / What's not, `Total (Rust) 73 passed, 0 failed` (= A3; recorded 20:16:12Z) | PASS |
| H7 | wallets | WalletProviders.tsx:14 `[new PhantomWalletAdapter(), new SolflareWalletAdapter()]` | PASS |
| H8 | no fake data | grep mock/fake/dummy/lorem/hard-coded balance or signature arrays → none; no Math.random | PASS |
| H9 | states, 390 px | Loading states (5), empty-wallet prompts, errors via errors.ts. Headless Chromium 390×844 on the LIVE site: /trade, /positions, /guard, /proof scrollWidth 390, no page errors | PASS |

## I. Security review
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| I1 | constraints | init_vault: upgrade-authority check via program_data. Admin instructions: `has_one = admin`; admin_token mint and owner checked. create_series: admin or keeper. Buy and auto_buy: payer token mint and owner, vault/fee by `address =`, position `init` PDA. Trigger and expire: no signer (permissionless by design), all accounts seeded, `Account<PriceUpdateV2>`. Claim: `has_one = owner`, owner_token mint and owner. Rule: seeded by owner; revoke `has_one = owner`; authority seeded. No unconstrained account | PASS |
| I2 | oracle | receiver owner (Account), Full (oracle.rs:49), feed (:51), price > 0 (:52), confidence (:55), future timestamp (:68-70) | PASS |
| I3 | delegate | only auto_buy passes authority seeds to execute_buy; destinations `address = vault_state.vault_token/fee_token`; amount ≤ max_total_cost (SlippageExceeded) and the SPL delegated amount | PASS |
| I4 | CPI, overflow, rent | state updates follow the token CPI (no re-entry into Tripwire through SPL Token); checked math plus overflow-checks. No close instructions, so Series, Position and Rule rent is never reclaimed (Series 0.00052015, Position 0.00066435 SOL) | PASS (rent limitation documented) |
| I5 | admin powers | init_vault (once), fund_vault, withdraw_free (free only, t12), upsert_market (sigma 3000–20000 bps, conf ≤ 200 bps), create_series, set_paused (buys only). There is no instruction to edit a Position or Series | PASS |
| I6 | invariants in tests | harness.rs:239 I1, :279 I2, :274 I3, :247 I4, :249/:253 I5; fuzz.rs:91 after every step | PASS |

## J. Scope
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| J1 | out of scope | grep for LLM, DB or AMM code → none; no LLM or DB dependencies; the only mint is TEST USDC | PASS |
| J2 | stretch | Phoenix basis, BTC/USD and /replay are all ABSENT; README "Phoenix: not done" | PASS (ABSENT, honest) |
| J3 | Phoenix | keeper/phoenix.ts probe (mainnet spread >100%, devnet no bids) → `perp_inputs: "MANUAL"`; UI MANUAL badge | PASS |

## K. Docs
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| K1 | README sections | tagline + 17 `##` sections (Problem … Open-source components), live URL (line 9), filled VERIFY TIMING block (warm 102 s, cold 931 s; today's second cold run was 1010 s) | PASS |
| K2 | FEASIBILITY, DECISIONS | FEASIBILITY: push feed PASS, Benchmarks 404 → fixed sigma, 60 s age. DECISIONS D4, D5/D38, D43 relay, D74–D82 (82 entries) | PASS |
| K3 | video script | docs/VIDEO_SCRIPT.md | PASS |

## Summary

**1. Status counts (71 items):**
- PASS: 66.
- PARTIAL: 5 (A3, E3, F3, G2, H2).
- FAIL: 0. UNVERIFIED: 0.
- ABSENT, recorded inside rows: /api/agent/quotes and the stretch items S1, S2 and S3.

**2. GO / NO-GO for submission today: GO,** with the fixes below before Monday 12:00.

What supports GO:
- **Public and live:** the repo is public (anonymous HTTP 200), and the app is live on Vercel and auto-deploys from `main`.
- **Tests:** 73/73 on a fresh clone; the mutations prove the tests bite.
- **On chain:** the deployed binary hash equals the build; all 13 listed signatures are finalized and match their labels.
- **Keeper:** a real keeper trigger and claim happened during this pass.
- **No leaks:** no secrets in the live bundle.

**3. Fix before the Mon 12:00 freeze, in order:**
1. **Hosted `/api/health`:** count only keeper-signed transactions (it currently shows an incoming SOL transfer) and decide whether `ok:false` should return HTTP 503 on the hosted app. A judge opening it sees "503".
2. **Keeper availability:** it runs on a laptop. Keep it awake and plugged in through judging, or move it to a server.
3. **Faucet SOL:** 0.9585 SOL ≈ 47 new wallets. Top it up before judging, or the faucet will refuse with FaucetEmpty.
4. **RPC:** the public devnet RPC rate-limits (429 in the keeper log); a dedicated devnet RPC URL would help both the keeper and Vercel.
5. **Wallet click path:** test once with Phantom or Solflare on the live site: buy, claim, arm, revoke (H2).
6. **Optional:**
   - Note in the README that the second cold verify took 1010 s.
   - Claim the UI test wallet's one Triggered position (harmless).
   - Add the secrets to Preview deployments if previews will be shared.

**Ten most serious problems:**
1. **Hosted `/api/health`:** it shows the wrong "latest keeper tx" and returns HTTP 503.
2. **Keeper on a laptop:** it is a single point of failure.
3. **Faucet SOL:** it covers about 47 grants.
4. **Public RPC 429s.**
5. **Hermes 429:** only wicks caught by a push update (about 31 s) can be proven. This is documented.
6. **Wallet-extension clicks unverified.**
7. **Cold verify:** 931–1010 s against the SPEC's ~2 min. This is disclosed.
8. **The 1% probability floor:** far short-dated strikes cost up to about 100× the model (8h 9%: 1% vs 0.0096%). This is per SPEC, but a judge may ask.
9. **Accounts never closed:** 28 expired series, and rent is never reclaimed.
10. **Weaker faucet cooldowns on Vercel:** they are kept in memory per instance. The on-chain AlreadyFunded check remains.

**What could embarrass us in front of a judge:**
- `/api/health` returning 503 and citing an admin transfer as keeper activity.
- The faucet running dry mid-judging.
- The keeper going offline when the laptop sleeps, which would leave the ladder stale.
- A judge's cold `npm run verify` taking about 17 minutes.

**4. Submission facts:**
- **Program id:** `TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif` (devnet; slot 529496391; sha256 `86272b8f…`).
- **Repo:** https://github.com/Anish2804/tripwire (public).
- **Live app:** https://tripwire-devnet.vercel.app.
- **Tests:**
  - 73 Rust tests passed, 0 failed: pricing 12, admin 20, refusals 27, autopilot 13, fuzz 1 (300 sequences × 40 steps).
  - 3 TypeScript scripts pass (1,213 parity vectors).
- **Real signatures:** 13 in the proof set (11 succeeded, 2 intended refusals), all finalized. On chain there are also 180 series, 24 positions (12 claimed, 5 expired), farm and keeper activity, and a fresh trigger CqbHH8ae… and claim 3frCtzHr… during this pass.
- **Keeper uptime:** the current process started 2026-12-04 21:24:50 UTC (restarted for F7). The keeper has operated since about 17:36 UTC (first ladder) with restarts, so there is no continuous-uptime claim.

## Fix after pass 2: hosted /api/health (G2, problem 1)
`keeperLastSignedTx` keeps only transactions whose fee payer is the keeper wallet. Status is `active_on_chain`
(≤ 75 min) or `no_recent_keeper_tx`, and `ok` follows it. The live result after redeploy is in the commit message.
