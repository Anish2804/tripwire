# Tripwire verification report (read-only pass)

Run 2026-12-04, 20:20–20:44 UTC, on commit `2e4e9e1` (origin/main), host LAPTOP-U4OK7D3B (WSL2).

No code, config or git history was changed. Things this pass did that were not pure reads:
- **Mutation tests:** run only inside a throwaway clone (`~/tripwire-freshclone`), restored with `git checkout`, then the clone was deleted.
- **Keeper restart (F7):** the keeper was stopped and restarted.
- **SNAPSHOT test (G4):** a temporary second app server ran on port 3001 with a dead RPC, then was killed.
- **Faucet (G1):** two refused requests. They sent no transactions.

The only file written is this report.

Status legend: PASS · FAIL · PARTIAL · ABSENT · UNVERIFIED.

## A. Environment and build
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| A1 | Tool versions, .venv scipy | `solana --version` → 4.1.2; `anchor --version` → 1.2.2; rustc/cargo 1.99.1; node v22.22.1; Python 3.14.4; `.venv/bin/python -c "import scipy"` → 1.18.1 | PASS |
| A2 | `anchor build` succeeds, warnings | `anchor build 2>&1 \| grep -c '^warning'` → `0`; build Finished | PASS |
| A3 | `npm run verify` on a fresh clone, no .env/keys | `git clone` from GitHub into `~/tripwire-freshclone`, `npm ci` (39 s), `npm run verify` → `Rust tests: 73 passed, 0 failed`, `VERIFY OK in 931s` (971 s with clone and npm ci). The scipy step was skipped (no .venv, as designed). The warm run in the repo took 54 s. SPEC asks for about 2 minutes; the cold run is dominated by Rust compilation (anchor build at t+410 s, Rust tests at t+502 s) | PARTIAL (passes; cold time 931 s, not ~2 min) |
| A4 | `npm run build` in app/ succeeds | fresh-clone verify, app step: `✓ Compiled successfully` (tsc + next build). Not re-run in the repo, because that would overwrite `.next` under the running server | PASS |
| A5 | .gitignore coverage | `.gitignore` has `.env .env.* !.env.example target .venv node_modules *.keypair.json *-keypair.json keys/ keeper/state/ keeper/logs/`; `git check-ignore .env` → ignored; `git ls-files` has no key files | PASS |

## B. On-chain program
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| B1 | 10 core instructions | `grep 'pub fn' lib.rs`: init_vault:31, fund_vault:59, withdraw_free:80, upsert_market:110, create_series:139, set_paused:168, buy_shield:175, trigger_position:204, claim_payout:239, expire_position:268. None missing; the only extras are the 3 L1 instructions | PASS |
| B2 | L1 instructions | create_or_update_rule:287, revoke_rule:341, auto_buy:352 | PASS (PRESENT) |
| B3 | Accounts and seeds | state.rs:5-14 seeds `vault`, `vault_token`, `fee_token`, `market`, `series`, `position`, `rule`, `authority`; Position has purchase_ts:111, status:112, trigger_price:113, trigger_publish_ts:114; Rule struct:121. Authority is a data-less PDA (UncheckedAccount with `seeds=[AUTHORITY_SEED]`) | PASS |
| B4 | Named errors | errors.rs has 38 variants. All 34 named in SPEC/A13 were checked by grep and none is missing | PASS |
| B5 | buy_shield rules | buy.rs:39 Paused; :41 TooLateToBuy (≥600 s); :42 PayoutOutOfRange [1e6, 1000e6]; `Account<PriceUpdateV2>` (receiver owner + discriminator); oracle.rs:49 Full; :51 WrongFeed; :55 confidence ≤ max_conf_bps (100 = 1%); read_fresh oracle.rs:68-74 FutureOracleTimestamp + StaleOracle with vault buy_max_age_secs (lib.rs:44 = DEFAULT 60); buy.rs:50/55 WrongSideOfStrike, :52/57 TooCloseToStrike (0.5% buffer); :73 SlippageExceeded; math.rs:118 empty-vault guard, :121-124 utilisation ≤ 80%. Note: `MAX_BUY_MAX_AGE_SECS = 120` (state.rs:21) is declared but unused, because no instruction can change buy_max_age_secs; the value is always 60 | PASS |
| B6 | trigger_position rules | lib.rs:209 Active; :211 GraceElapsed (now ≤ expiry+grace); :212 `read_in_window` → Full, feed, confidence (verified_price), oracle.rs:82 ProofBeforePurchase (publish > purchase_ts), :83 ProofAfterExpiry (publish ≤ expiry); lib.rs:213-217 NotTouched. `read_in_window` has no age-against-now check | PASS |
| B7 | claim_payout has no oracle account, ignores pause | ClaimPayout struct: owner, vault_state, position (has_one owner), usdc_mint, vault_token, owner_token, token_program. No price account and no paused check. Devnet claims 5Qjf7NtG… and 67iBobmY… touched 0 Pyth accounts (capture_proofs) | PASS |
| B8 | expire_position | ExpirePosition has no signer (permissionless); lib.rs `require!(now >= expiry+grace, GraceNotElapsed)`; locked_usdc -= payout, active_count -= 1, status Expired | PASS |
| B9 | withdraw_free and pause | withdraw_free: free = vault_token.amount − locked_usdc (checked_sub), `amount <= free` else InsufficientFreeLiquidity. set_paused only flips `paused`, which only buy.rs:39 reads; trigger, claim and expire never read it (t20 test) | PASS |
| B10 | No floats, checked math, round up | `grep -rnE 'f32\|f64' programs/` → none. Only bare arithmetic: math.rs isqrt `(x + n / x) / 2` and interpolation `hi - (hi-lo)*frac/100_000` (bounded, u128); Cargo.toml `overflow-checks = true` in release. Premium `div_ceil` (math.rs:139), fee `div_ceil` (math.rs:147), utilisation `div_ceil` | PASS |
| B11 | Events on every state change | 13 `emit!`, one per instruction (lib.rs:49,75,106,129,163,170,225,263,281,325,344,411; buy.rs:104). Test `every_state_change_emits_an_event` and `l1_state_changes_emit_events` pass | PASS |
| B12 | Status machine | trigger requires Active; claim requires Triggered (NotTriggered) and sets Claimed; expire requires Active. Tests t09 double trigger, t10/t11 claim-before-trigger and double claim pass | PASS |
| B13 | auto_buy checks, revoke bundles SPL Revoke | lib.rs:358 UnauthorizedAgent, :359 RuleRevoked, :360 RuleFired, :361 RuleExpired, :362 MarketMismatch, :364 KindMismatch, read_fresh (oracle), NotInDangerZone, StrikeOutsideBound, HorizonTooShort, NoDelegation (`delegate == Some(authority) && delegated_amount >= max_total_cost`), execute_buy (`max_cost = rule.max_total_cost`, owner = rule.owner), `fired = true`. Revoke: app/src/ui/revoke.ts builds revoke_rule + SPL Revoke; devnet 2XuGun1U… | PASS |

## C. Pricing
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| C1 | 41-entry table | math.rs `PHI_TABLE: [u64; 41]` first 1000000, last 63; gen_phi_table.py:33 `round(2 * norm.cdf(-i / 10) * ONE) for i in range(41)` | PASS |
| C2 | atanh log, isqrt, interpolation, clamp, utilisation | math.rs `ln_dist_1e12` symmetric series y + y³/3 + y⁵/5 (≤30% distance); `isqrt` (Newton, tested exact floor); linear interpolation `hi - (hi-lo)*frac/100_000`; P_MIN 10_000 / P_MAX 950_000 (100–9500 bps); utilisation 1.0x to 5000 bps, then linear +5000 bps over 3000 bps (1.5x at 80%), hard revert above max_util | PASS |
| C3 | Min premium, max 95%, fee 30 bps | MIN_PREMIUM 10_000; MAX_PREMIUM_BPS 9_500; vault fee_bps 30 (on chain) | PASS |
| C4 | Sample quotes vs Python | scripts/lib/math.ts (bit-identical to the program on 1,213 vectors and a live devnet buy) vs exact scipy `2Φ(−x)`, sigma 8000, spot $100: 24h 9% p = 2.4482% vs 2.4306% (+0.72%), premium 2.448200 per 100; 8h 9% → 1.0000% floor (raw far below; floored); 1h 0.6% 48.1450% vs 48.1386% (+0.013%); 1000 USDC 24h 3% 46.7417% vs 46.6979% (+0.094%), premium 467.417 + fee 1.402251. All differences favour the vault | PASS |
| C5 | pricing.rs coverage | 12 tests: `touch_vectors_match_python_reference` (more than 1,000 rows), monotonic_in_distance_and_time, monotonic_in_sigma, clamps_and_far_strikes, premium_rounding_floor_and_cap, utilisation_cap_is_exact | PASS |

## D. Tests (the fresh-clone run: 73 passed, 0 failed)
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| D1 | Refusals 1–16 | refusals.rs, all ok: t01_stale_oracle_refused, t02_wide_confidence_refused_on_buy_and_trigger, t03_slippage_refused_and_onchain_quote_matches_math, t04_utilisation_cap_refused (+t04b_empty_vault_refused), t05_buffer_and_wrong_side_refused, t06_proof_published_before_purchase_refused, t07_proof_published_after_expiry_refused, t08_trigger_without_crossing_refused, t09_double_trigger_refused, t10_t11_claim_before_trigger_and_double_claim_refused, t12_admin_withdraw_below_locked_refused, t13_expire_before_grace_refused, t14_wrong_feed_refused, t15_fake_price_account_refused, t16_trigger_after_grace_refused. Extra: future_oracle_timestamp_refused, too_late_to_buy_and_payout_range, claim_by_non_owner_refused | PASS |
| D2 | Allowed 17–20 | t17_claim_reads_zero_oracle_accounts, t18_late_proof_after_expiry_inside_grace, t19_expire_releases_locked_collateral, t20_pause_blocks_buy_only: all ok | PASS |
| D3 | Extra 29–32 | t29_wrong_mint_refused_on_buy, t30_wrong_claim_destination_refused, t31_pda_substitution_refused. Test 32 (non-admin) is covered in admin.rs: init_vault_refused_for_non_upgrade_authority, fund_vault_refused_for_non_admin, withdraw_free_refused_for_non_admin, upsert_market_refused_for_non_admin, create_series_refused_for_stranger, set_paused_admin_only | PASS |
| D4 | Autopilot 8 + I5 | autopilot.rs 13 tests ok (a1–a8 plus 5 more); I5 asserted in harness.rs:249 `"I5 violated: agent USDC changed"` | PASS |
| D5 | Fuzz | `cargo test --test fuzz -- --nocapture` → ok, 16.16 s. 300 sequences × 40 steps (fuzz.rs:13, :306). Actions include buy, trigger, claim, expire, fund, withdraw_free, set_paused, arm, revoke, auto_buy (stats such as `trigger ok 219 refused 1149`, `withdraw_free ok 467 refused 117`). `assert_invariants()` runs after every step (fuzz.rs:91) and at the end (:196, :213, :221), covering I1 (harness:239), I2/I3, I4 (:247) and I5 (:249) | PASS |
| D6 | Mutation spot check | Throwaway clone, `cargo test --no-fail-fast`. ProofBeforePurchase removed → `t06_proof_published_before_purchase_refused ... FAILED`. 0.5% buffer removed → `t05_buffer_and_wrong_side_refused ... FAILED` (and autopilot stale_oracle_and_buy_rules_still_apply). Utilisation cap removed → `t04_utilisation_cap_refused ... FAILED` (and pricing utilisation_cap_is_exact, utilisation_and_premium_vectors_match_python). Restored (`git status` empty, sha back to 86272b8f…), clone deleted | PASS |
| D7 | No ignored or weakened tests | `grep -rnE '#\[ignore\|\.skip\(\|it\.only\|// *assert' tests/ scripts/test_*.ts app/src` → nothing; cargo shows `0 ignored` in every suite | PASS |

## E. Devnet deployment and proofs
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| E1 | Program id consistent, deployed | Anchor.toml:12,24, declare_id! lib.rs:22, README, /proof (served HTML) are all `TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif`. `solana program show` → Authority 26veNMBP…, Last Deployed In Slot 529496391, 489,056 bytes (matches the local build sha 86272b8f…) | PASS |
| E2 | Vault state | chain read: admin 26veNMBP…, keeper 13Bfg1Sx…, mint TESTpCnD…, locked 10.000000, active_count 5, paused false, balance 49,999.986628, fees 0.050969, utilisation 0.02% (max 80%), fee 30 bps, grace 3600 s, buy_max_age 60 s | PASS |
| E3 | Markets and series | SOL/USD, sigma 8000, max_conf 100, feed ef0d8b6f…b56d. 140 series: 120 live, 20 expired. Live batches cover 1h, 8h, 24h and 7d, and the newest 1h batch was created at 20:08. The API shows only the newest batch per tier, so expired series do not reach the ladder. Expired series accounts stay on chain (no close instruction) | PARTIAL (ladder current; series accounts never closed) |
| E4 | Every listed signature | `getSignatureStatuses` (searchTransactionHistory) on all 13 unique signatures in proofs.json, milestones.json and the README: 11 finalized ok, 2 finalized with the intended error (attack 4o7e8aTy…, refused buy 39XggPCV…). Instruction, signer and CU from capture_proofs (reads each transaction): create_series 12,572, buy_shield 30,700, attack 13,063, triggers 13,192, claims 14,138, expire 9,553, arm 10,765, auto_buy 43,090, revoke 4,361 | PASS |
| E5 | Real failed attack with log | 4o7e8aTy… finalized err 6012: `Error Code: ProofBeforePurchase. Error Number: 6012` (oracle.rs:82) | PASS |
| E6 | Real trigger and oracle-free claim | triggers 2gwnBrKi… and 27K4adZu…; claims 5Qjf7NtG… and 67iBobmY… with 0 Pyth accounts | PASS |
| E7 | Wallet labels | proofs.json signer labels: keeper wallet 13Bfg1Sx (create_series, triggers, expire, auto_buy); keeper test wallet G4qXWxF5 (buy, attack, farm claim); UI test wallet (project) 9f4qDyPt (app claim, arm, revoke). The README states that farm rows are the project's bot, not users | PASS |
| E8 | TEST USDC mint | `TESTpCnDEY4EvNj9XfvPeKpn2iWNgywrQPwmAM4UeiF`, 6 decimals, mint authority 26veNMBP… (admin), no freeze authority, supply 1,101,000. UI and API label it `"currency":"TEST USDC"` and "Devnet test tokens with no value." | PASS |

## F. Keeper and operations
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| F1 | Keeper running, health, log | `ps`: one keeper (`npm run keeper` → tsx → node, pid 1018449, restarted 20:39:57) on LAPTOP-U4OK7D3B (WSL2), not a server. GET /api/health → `keeper.status ok, heartbeat_age_seconds 0`, last_tx create_series 3HtrT2sJ… 20:31:25, last_error farm `429 Too Many Requests` 20:31:27. Log tail: repeated `Server responded with 429 … Retrying` from the public devnet RPC | PASS (runs on a laptop; RPC 429s) |
| F2 | Loops | keeper log: sigma `"source":"fallback","fallback_bps":8000,"detail":"benchmarks HTTP 404"`; ladder `create_series 3HtrT2sJ…`; watcher `trigger_position pAqNmvJv…` (20:29:35); expire `expire_position 2UatzJth…`; farm `farm_buy_shield ELc6JSS2…`, `claim_payout 56HgfF4s…`; autopilot `danger zone: auto_buy` → `auto_buy 4X9w5LEU…` | PASS |
| F3 | Hermes | trigger.ts:19 `HERMES_BASE = "https://pyth.dourolabs.app/hermes"` + `/v2/updates/price/…` (so …/hermes/v2). The key is read only from `process.env.PYTH_API_KEY` in the server route hermes/update/route.ts:42. The keeper has no Hermes calls (grep keeper/ → none); touch detection uses the push-feed websocket. Limits: at most 1 call per 60 s, 5-min back-off on 429 (route.ts:19,52). Hermes requests per minute while running: 0 (it is called only on POST /api/hermes/update). The Hermes post-and-trigger path has never succeeded on devnet (key returns 429), as marked [UNVERIFIED] in trigger.ts:6 | PARTIAL (code correct; Hermes path never worked) |
| F4 | Touch farm | on chain, owner G4qX (keeper test wallet): 14 positions, 7 Claimed (each triggered then claimed), 5 Active, 2 Expired. First farm buy 5FrFLNHD… 17:38:05 UTC | PASS |
| F5 | Balances and runway | SOL / TEST USDC: admin 1.7273 / 50,000; keeper 1.4236 / 0; farm (keeper test wallet) 0.4906 / 1,001.339359; faucet 0.9792 / 999,000; UI test wallet 0.0173 / 998.623044. Runway is an ESTIMATE: the keeper made 140 series in about 3.1 h at about 0.0014 SOL rent each (about 0.065 SOL/h), so about 20 h | PASS (estimate) |
| F6 | Vault and buys | 49,999.99 TEST USDC, 0.02% utilised, breaker LIVE, `/api/quote … "buyable":true` | PASS |
| F7 | Restart test | stop 20:37:52 → 0 keeper processes; start 20:39:55; 150 s later: one instance, health ok, the log shows only `starting` / `health endpoint` / `sigma source`, no transactions, so no duplicate series, trigger or claim | PASS |

## G. API routes (local server http://127.0.0.1:3000)
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| G1 | Faucet | POST {farm wallet} twice, 61 s apart → both `{"error":"AlreadyFunded","message":"This wallet already holds at least 0.02 SOL and 1,000 TEST USDC."}`. Successful grant (0.02 SOL + 1,000 TEST USDC) from an earlier run: oMQa8HAH… (PROOFS.md:159). The per-wallet 1-h cooldown (faucet.ts:32) was not exercised live | PARTIAL |
| G2 | markets, quote, agent/quotes, health | /api/markets → `"mode":"LIVE"`, breaker LIVE, disclaimer text; /api/quote → `"buyable":true`, touch_probability 58.61%; /api/health → `ok:true`, oracle age 19 s, fully_verified true; **/api/agent/quotes → HTTP 404 (route does not exist; SPEC does not name it)** | PARTIAL (agent/quotes ABSENT) |
| G3 | Trigger relay with keeper stopped, label | Gate 3: trigger 27K4adZu… sent via the app relay with the keeper off, finalized ok. UI string `Triggered (relayed by keeper wallet…)` at positions/page.tsx:33. Not re-run in this pass, because no touched untriggered position existed | PASS (earlier run) |
| G4 | SNAPSHOT label | temporary `next start -p 3001` with RPC_URL=http://127.0.0.1:9 → /api/markets `mode: SNAPSHOT`, breaker `"Devnet could not be reached; showing a saved snapshot. Buying is disabled."`; /api/quote → `SeriesNotFound` (could say "snapshot" more clearly) | PASS |
| G5 | No key in responses or bundle | PYTH_API_KEY (54 chars) searched in app/.next/static and 4 API responses → 0 hits. The only "secretKey" in the bundle is a noble-curves library string; no 64-byte arrays; 0 NEXT_PUBLIC uses | PASS |

## H. Frontend
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| H1 | Pages | app/src/app/{trade, positions, positions/[pda], proof, guard}/page.tsx | PASS |
| H2 | /trade elements | grep in trade page/ui: SNAPSHOT, DEVNET, TEST USDC, 1h/8h/24h/7d, MANUAL, "does not stop liquidation", Scenario table, breaker, sigma, utilisation bar (trade/page.tsx:87). Visual rendering not checked in a browser | PASS (code); rendering UNVERIFIED |
| H3 | No float money | grep parseFloat/Number(/toFixed: no parseFloat or toFixed. `Number(` only in sort comparators, timestamps, the utilisation bar width (display), and the faucet lamports constant 20,000,000. Money uses bigint | PASS |
| H4 | All errors mapped | script: 38 program errors, unmapped `[]` in shared/errors.ts | PASS |
| H5 | /positions from chain, real tx, Solscan | server/positions.ts:15 `listPositions(conn, …, owner)` (getProgramAccounts); Trigger → relay route, Claim → /api/tx/claim; Solscan links present | PASS |
| H6 | /proof content | the served /proof has the program id, "What's real", and `Total (Rust) 73 passed, 0 failed` (matches A3). **The running server was built at 20:19:34, before the proof-table section was added, so the live /proof does not yet show the signature table**; the code (committed) has it | PARTIAL (needs rebuild) |
| H7 | Phantom and Solflare | ui/WalletProviders.tsx:14 `[new PhantomWalletAdapter(), new SolflareWalletAdapter()]` | PASS |
| H8 | No fake data | no `Math.random` in app/src; numbers come from chain state, the committed snapshot (labelled SNAPSHOT), or recorded test results | PASS |
| H9 | Empty, loading and error states; 390 px | "Loading…" (positions:112), empty-wallet prompts on trade, positions and guard, error messages via errors.ts; 18 responsive class uses. Not checked at 390 px in a browser | UNVERIFIED |

## I. Security review
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| I1 | Constraints per instruction | init_vault: upgrade authority via program_data; admin instructions use `has_one = admin`; create_series: admin or keeper; buy: buyer signer, buyer_token mint and owner, vault/fee by address, position init PDA; trigger: no signer (permissionless by design), all PDAs seeded, `Account<PriceUpdateV2>`; claim: has_one owner, owner_token mint and owner; expire: seeded, no signer (by design); rule: init_if_needed, seeded by owner; revoke: has_one owner; auto_buy: agent == rule.agent, owner_token.owner == rule.owner, authority seeded. No account is left unconstrained. Note: UpsertMarket `init_if_needed` seeded by symbol, admin-only | PASS |
| I2 | Oracle checks | receiver owner + discriminator (Anchor Account), Full (oracle.rs:49), feed (:51), price > 0 (:52), confidence (:55), future timestamp (:68-70) | PASS |
| I3 | Authority PDA delegate | only auto_buy signs with the authority seeds (`execute_buy` with authority_seeds); destinations are fixed to `address = vault_state.vault_token` / `fee_token`; the amount is capped by `max_cost = rule.max_total_cost` and the SPL delegated amount | PASS |
| I4 | CPI order, overflow, rent | claim transfers with the vault PDA signer, then updates state; the token CPI cannot re-enter Tripwire. checked_* everywhere plus `overflow-checks = true`. No account is ever closed: Series, Position and Rule rent stays locked (Position rent paid by the buyer or agent) | PASS (rent never reclaimed; limitation) |
| I5 | Admin powers | admin can: init_vault (once), fund_vault, withdraw_free (≤ balance − locked), upsert_market (sigma 100–max, conf ≤ 200 bps, feed), create_series, set_paused (buys only). There is no instruction that edits a Position or Series after creation and no path to locked collateral (t12) | PASS |
| I6 | Invariants asserted | harness.rs:236 `assert_invariants` (I1 :239, I2/I3 position tracking, I4 :247, I5 :249), called after every fuzz step (fuzz.rs:91) | PASS |

## J. Scope
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| J1 | Nothing out of scope | grep for LLM, DB clients, token mints and AMM code finds nothing; the only mint is TEST USDC for devnet; no perp DEX, LP or fungible positions | PASS |
| J2 | Stretch items | S1 Phoenix basis ABSENT; S2 BTC/USD ABSENT; S3 /replay ABSENT. README:208 "Phoenix: not done" | PASS (all ABSENT, labelled honestly) |
| J3 | Phoenix | keeper/phoenix.ts: a probe on 2026-12-04 17:51 found no usable mark (mainnet spread >100%, devnet no bids); `perp_inputs: "MANUAL"`; the scenario table shows MANUAL | PASS |

## K. Docs
| ID | Requirement | Evidence | Status |
|---|---|---|---|
| K1 | README sections | headings: tagline, Problem, How it works, Architecture (diagram), Pricing, Security and attacks, Pyth integration, Autopilot, Proof table, Verify, Labels, What's real, What's not real, Trust assumptions, Limitations, Run it, What I built during the hackathon, Open-source components. **The `<!-- VERIFY TIMING -->` block is empty** | PARTIAL |
| K2 | FEASIBILITY and DECISIONS current | FEASIBILITY:16 push feed PASS, :22 Benchmarks 404 → fixed sigma, :111 60 s buy age. DECISIONS D4 (push feed, 60 s), D5/D38 (sigma 8000), D43 (trigger relay), D74–D77 (Phase 7) | PASS |
| K3 | Video script | docs/VIDEO_SCRIPT.md (0:00–2:00, per DELIVERABLES) | PASS |

## Summary

**1. Status counts (71 items):**
- PASS: 63. Some carry notes:
  - F1: the keeper runs on a laptop and the RPC returns 429s.
  - H2: checked in code; rendering not checked in a browser.
  - I4: account rent is never reclaimed.
  - G3: the evidence is from an earlier run.
  - F5: the runway is an estimate.
- PARTIAL: 7 (A3, E3, F3, G1, G2, H6, K1).
- UNVERIFIED: 1 (H9).
- FAIL: 0.
- ABSENT, recorded inside rows rather than as rows: `/api/agent/quotes` (not a SPEC route) and the stretch items S1, S2 and S3.

**2. GO / NO-GO today:** GO for the code and the on-chain proof.

What supports GO:
- 73/73 tests pass on a fresh clone with 0 warnings.
- The mutations prove the tests bite.
- All 13 devnet signatures are finalized and match their labels.
- The attack was refused on devnet with ProofBeforePurchase.
- Both claims touched no oracle account.

What blocks submission as it stands (NO-GO until fixed):
- There is no public app URL.
- The running /proof page is stale.
- Phase 7 is not closed: the final verify and build, the README timing block and the final commit are still missing.

**3. Fix before the Mon 12:00 freeze, in order:**
1. Deploy the app publicly (Vercel or similar) with server-side env only. Today judges can only run it locally. Ask before using any external service.
2. Rebuild and restart the app so /proof shows the signature table. Then run the final `npm run verify`, fill the README VERIFY TIMING block with the real cold (931 s) and warm (54 s) times, commit and push.
3. Move the keeper off the laptop, or keep the laptop awake for the judging window. Use a non-public devnet RPC if possible: the public RPC returns 429s every few seconds.
4. State plainly in the README and video that a wick is provable only if a push-feed update (about 31 s cadence) lands inside it, because the Hermes historical path has never worked (429).
5. Check the wallet click path (Phantom and Solflare: buy, claim, arm, revoke) and the 390 px layout in a real browser (H9, H2).
6. Top up the keeper SOL before judging (about 20 h of runway at current spend).
7. Decide on `/api/agent/quotes`. If you promised it anywhere, it does not exist; otherwise leave it out of all text.
8. Optional:
   - Make the quote error in SNAPSHOT mode say "snapshot" instead of SeriesNotFound.
   - Remove or use the unused `MAX_BUY_MAX_AGE_SECS`.
   - Note in the README that the cold `npm run verify` takes about 15 min (SPEC target ~2 min) and the warm run about 1 min.

**Ten most serious problems:**
1. No live app URL.
2. Keeper hosted on a laptop (WSL).
3. Live /proof page stale.
4. Hermes path never verified.
5. Public RPC 429s.
6. Cold verify takes 931 s, not ~2 min, and the README timing block is empty.
7. Browser wallet and mobile layout unverified.
8. Accounts never closed (rent stays locked; 20 expired series on chain).
9. Faucet cooldown not exercised live.
10. Unused age-clamp constant.

**What could embarrass us in front of a judge:**
- Clicking a link that doesn't exist (no deployed app).
- /proof without the proof table.
- An empty "Verify timing" section.
- A judge timing `npm run verify` at about 15 min against a "~2 minutes" promise (SPEC, not README).
- The keeper going offline when the laptop sleeps.

**4. Submission facts:**
- Program id: `TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif` (devnet, last deployed slot 529496391).
- Repo: https://github.com/Anish2804/tripwire (private; make it public, or grant judges access).
- Live app URL: none (not deployed).
- Tests: 73 Rust passed, 0 failed (pricing 12, admin 20, refusals 27, autopilot 13, fuzz 1 = 300 sequences × 40 steps); 3 TypeScript test scripts pass (1,213 parity vectors).
- Real devnet signatures in the proof set: 13, all finalized. 11 succeeded and 2 were intended refusals. The keeper has sent many more: 140 create_series, plus farm buys, triggers, claims and expires.
- Keeper uptime: the current process has run since 2026-12-04 20:39:57 UTC (restarted for F7). The keeper first ran with the 17:36 UTC ladder, so it has been operating for about 3 h with restarts. That is not continuous uptime.

## Fixes applied after this report (2026-12-04, 20:50–21:10 UTC)

| Item | What was done | Evidence | Now |
|---|---|---|---|
| B5 / #10 unused 120 s clamp | compile-time `assert!(DEFAULT_BUY_MAX_AGE_SECS <= MAX_BUY_MAX_AGE_SECS)` on the same line of state.rs | `anchor build` → sha256 `86272b8f…` (unchanged = deployed binary, no redeploy) | PASS |
| G1 / #9 faucet cooldown | fresh address 71StaAuH…: call 1 funded (`hWb1oLvK…`), immediate call 2 → `TooFast` HTTP 429, call 3 after 62 s → `WalletCooldown` HTTP 429 | live API output | PASS |
| G2 / #7 `/api/agent/quotes` | not a SPEC route; grep finds no document claiming it outside this report. Not built (D81) | grep | closed (not claimed) |
| F3 / #4 Hermes | re-checked once: Hermes `/v2/updates/price/latest` with the key → HTTP 429 "rate limit exceeded". README, /proof and the video script now say a wick is provable only if a push-feed update (about 31 s) lands inside it | README "What this means" | PARTIAL (stated plainly; path still unverified) |
| I4 / E3 / #8 rent | documented with on-chain rent: Series 0.00052015 SOL, Position 0.00066435 SOL. No close instruction (needs a program upgrade; D80) | README Limitations | documented |
| A3 / K1 / #6 timing | README VERIFY TIMING block filled: warm 102 s (2026-12-04 20:55 UTC), fresh clone 931 s + 40 s npm ci, with the reason | final `npm run verify` → `Rust tests: 73 passed, 0 failed`, `VERIFY OK in 102s` | PASS (cold time disclosed) |
| H6 / #3 stale /proof | app rebuilt and restarted | served /proof contains "Proof table (real devnet transactions)", ProofBeforePurchase, the push-feed sentence | PASS |
| H9 / #5 390 px | headless Chromium 390 × 844: /trade overflowed (426 px). Fixed (`min-w-0` on grid sections; the "away" column hidden below `sm`). After: /trade, /positions, /guard, /proof all 390 px wide, no page errors; 1280 px unchanged | Playwright measurement + screenshots | PASS (layout). Wallet-extension clicks still UNVERIFIED |
| F5 / #6 keeper SOL | `solana airdrop 2` and `solana airdrop 1` to the keeper → "airdrop request failed … rate limit" (2 attempts, stopped) | CLI output | OPEN: needs a manual top-up |
| #1 public URL, #2/#5 keeper host + RPC | need the owner's accounts (hosting, RPC key) | — | OPEN: owner decision |

### Public app (2026-12-04 21:14–21:25 UTC)
https://tripwire-devnet.vercel.app (Vercel production). Checked from outside:
- **Pages:** /trade, /positions, /guard and /proof return HTTP 200.
- **/api/markets:** LIVE, spot $61.298062, oracle age 18 s.
- **/api/quote:** works.
- **/api/health:** `keeper: not_visible_from_this_server`, last keeper tx 4RNRc9w5…, `ok: false` (by design).
- **Faucet:** returns `AlreadyFunded`, which means the key loaded from the env secret.
- **Trigger relay:** an untouched position returns `NotTouched` (keeper key from the env secret; nothing sent); Hermes still 429.
- **/proof:** shows the proof table, ProofBeforePurchase and the push-feed limit.
- **Secret scan:** no PYTH_API_KEY or key bytes in 12 live client chunks or in the API responses.
- **Layout:** 390 px with no overflow on all four pages and no page errors.

#1 (no public URL) is closed. Still open: the keeper host, the RPC, the keeper SOL top-up and the wallet-extension clicks.
