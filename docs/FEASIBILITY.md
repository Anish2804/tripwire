# Phase 0 Feasibility (2026-12-04)

Every item below comes from a command that was actually run. Scripts are in `scripts/phase0/`.
Status legend: **PASS** = verified by running it · **FAIL** = verified not to work · **[UNVERIFIED]** = not yet tested.

## Summary

| # | Item | Status |
|---|------|--------|
| 1 | Toolchain (solana/anchor/rust/node/python/scipy) | **PASS** (scipy installed into `.venv`) |
| 2 | Workspace + crate versions compatible | **PASS** |
| 3a | `Account<PriceUpdateV2>` enforces receiver-program owner automatically | **PASS** |
| 3b | Fresh buy check (age + `VerificationLevel::Full`) | **PASS** (LiteSVM + devnet) |
| 3c | Historical window check (unchecked read + manual Full + window) | **PASS** (LiteSVM + devnet) |
| 4a | SOL/USD feed id | **PASS** `ef0d8b6f…80b56d` |
| 4b | Devnet SOL/USD push feed account read by a deployed program | **PASS** (GATE 1 core) |
| 4c | Fetch live update from Hermes | **PASS (2026-12-05, new key)**: HTTP 200, parsed SOL/USD price + 844-byte VAA. The old key was 429 at every attempt through 2026-12-04 18:05 UTC |
| 4d | Fetch 5-min-old update from Hermes | **PASS (2026-12-05)**: exact publish_time returned for 1,800 s, 3,600 s, 1 day, 7 days and 8 days back |
| 4e | Post live / old Hermes update to devnet and read it | **PASS (2026-12-05)**: a 1,800 s-old update posted with Full verification (2 tx) and read back; trigger_position simulation passed every evidence check (refused only NotTouched). See docs/PROOFS.md. Not yet used for a real trigger |
| 5 | LiteSVM loads forged PriceUpdateV2 owned by receiver | **PASS** (7/7 tests; the smoke crate was removed in Phase 2 and its cases are covered by tests/refusals.rs, D25) |
| 6a | Hermes CORS (browser-side) | **FAIL for browser use**: no `access-control-allow-origin`, and an API key is required (401 without it) → server route only (matches A6/A17) |
| 6b | Pyth Benchmarks TradingView candles | **FAIL** (404) → fixed sigma default (A20 confirmed) |
| 6c | Devnet SOL for rent | **PASS**: rent is cheap; the airdrop is rate-limited, so the wallets were funded from the CLI wallet |
| 6d | `@pythnetwork/solana-utils` on Node 22 (A22) | **PASS with workaround** |
| 6e | Phoenix | **FAIL → UNAVAILABLE** (Phase 4 time-box, 2026-12-04 17:51 UTC): SDK 2.0.3 is spot-only; mainnet SOL/USDC book bid 60.03 / ask 133.822, devnet no bids. Perp inputs are MANUAL (D39) **Update 2026-12-05 (second time-box, ~15 min; ~19 of 30 min used in total):** the official docs (docs.phoenix.trade/api/exchange/get-mark-price) list `GET https://perp-api.phoenix.trade/v1/market/{symbol}/mark-price`, no auth in the spec; probe returned `{"symbol":"SOL","markPrice":{"price":56.86,...}}` HTTP 200 in 0.63 s (mainnet; no devnet API found). Used for a display-only basis line on /trade (D90). Positions still not read → perp inputs stay MANUAL. |

## 1. Toolchain

```
solana-cli 4.1.2 (src:182084b8; feat:c763ae0a, client:Agave)
anchor-cli 1.2.2      avm 1.2.1
rustc 1.99.1 (58cf8f9c3 2026-10-13)   cargo 1.99.1
cargo-build-sbf 4.1.0, platform-tools v1.54
node v22.22.1   npm 9.2.0   yarn 1.22.22
Python 3.14.4   (.venv) scipy 1.18.1  numpy 2.5.5
```
Fixes made:
- scipy was missing: created `.venv` and ran `pip install scipy` (A21: scipy lives only in .venv).
- `.env` keypair paths pointed to `/home/26veNM…/keys/` (the admin pubkey had replaced the username).
  Corrected to `/home/anishkumar2804/keys/`. Only the path prefix changed.
- `anchor build` failed: `Unknown release: 5.0.0`. Anchor infers the Solana CLI version from
  `solana-program` in Cargo.lock, and `pythnet-sdk 3.0.0` pulls in `solana-program 5.0.0`. Fixed with
  `[toolchain] solana_version = "4.1.2"` in Anchor.toml.
- litesvm 0.18.3 has MSRV 1.97.1. The anchor scaffold pins 1.89.0, so `rust-toolchain.toml` is now 1.99.1 (installed).
  The `tests` crate declares rust-version 1.97.1; the programs keep 1.89.0 for platform-tools.

Wallets (devnet): admin `26veNM…dqT8`, keeper `13Bfg1…hYG`, farm `G4qXWx…CvG`,
faucet `2jBUoP…3A6E`: **all 0 SOL**. CLI default `H5E8f1…oo2` held 6.615 SOL and paid for Phase 0.

## 2. Workspace

Resolved (Cargo.lock): `anchor-lang 1.2.2`, `anchor-spl 1.2.2`, `pyth-solana-receiver-sdk 2.0.0`
(requires `anchor-lang ^1.0.2`), `pythnet-sdk 3.0.0`, `litesvm 0.18.3`. `anchor build` succeeds for both
programs. Layout follows REPO LAYOUT. Root `tests/` is a workspace crate (`tripwire-tests`) whose test files
are `[[test]]` targets, so `tests/pricing.rs` etc. live at the root. Program id (unused so far):
`TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif`.

`programs/pyth_smoke` is a **Phase 0 throwaway** program (id `3a1Mrm3y4Tz1ff6mXzg235cdDjnFTZdz6XmwYvVD4Bfo`)
with its own keypair, so the real Tripwire id stays unused. Delete it after item 4e passes.

## 3. PriceUpdateV2 API (read from installed source)

`pyth-solana-receiver-sdk-2.0.0/src/price_update.rs`:
- `#[account] pub struct PriceUpdateV2 { write_authority, verification_level: VerificationLevel, price_message: PriceFeedMessage, posted_slot }`, `LEN = 134`.
- `VerificationLevel::{Partial{num_signatures:u8}, Full}` derives `PartialEq`.
- `get_price_unchecked(&feed_id) -> Result<Price, GetPriceError>`: checks the feed id only.
- `get_price_no_older_than(&clock, max_age, &feed_id)`: Full + feed id + `publish_time + max_age >= now`.
  It does **not** reject a future `publish_time`, so A12 (`FutureOracleTimestamp`) must be our own check.
- Receiver id `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ` (the default build; feature `pro-compatible` switches it
  to `rec2HH…`, and we do not enable that feature).

**Owner enforcement:** `#[account]` generates `impl Owner { fn owner() -> crate::ID }` inside the SDK crate,
and `anchor-lang-1.2.2/src/accounts/account.rs:334` `Account::try_from` returns `AccountOwnedByWrongProgram` if
`info.owner != T::owner()`. So `Account<'info, PriceUpdateV2>` enforces the receiver owner and the discriminator
automatically. Verified in LiteSVM (error 3007, Left=random owner, Right=`rec5EKMG…`).

**Exact calls:**
```rust
// buy (fresh): age + Full + feed
let p = ctx.accounts.price_update.get_price_no_older_than(&Clock::get()?, max_age_secs, &FEED_ID)?;
// + our own: p.publish_time <= now + 5 (A12), conf, price > 0

// trigger (historical window): NO age check
let pu = &ctx.accounts.price_update;
require!(pu.verification_level == VerificationLevel::Full, NotFullyVerified);
let p = pu.get_price_unchecked(&FEED_ID)?;            // WrongFeed on mismatch
require!(p.publish_time > position.purchase_ts, ProofBeforePurchase);
require!(p.publish_time <= series.expiry_ts, ProofAfterExpiry);
```
Layout gotcha: `Full` serialises to 1 byte and `Partial` to 2, so a Full account's data is 133 bytes inside a
134-byte account (devnet showed `len: 134`). Forged fixtures must be zero-padded to `LEN`.

## 4. Feed id, devnet feed, Hermes

Feed id: `ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d` ("SOLANA / US DOLLAR", SOLUSD).
Returned by `GET /v2/price_feeds` on both `pyth.dourolabs.app/hermes` and `hermes.pyth.network`, and it is the id
used in the SDK's own doc comments and tests.

Devnet push feed (shard 0), derived with `getPriceFeedAccountForProgram(0, feed, pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT)`:
**`7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE`**. owner `rec5EKMG…`, len 134, `verificationLevel: full`.

**GATE 1 core (deployed program reads a live Full-verified SOL/USD PriceUpdateV2 on devnet): PASS**
```
fresh_read OK sig=5TBtiHNv7E7uJiaC5ToxVQJUGhcnxqhDTUixR38ZN8eGJGMtNXvwScy6uwjjsjJ4uxRZNDduJ24jJ4TCptjdXnUX
   FRESH_OK price=6418861440 conf=3114407 expo=-8 publish_time=1796401957
window_read OK sig=19KvhKQcUe22FwLVTFsRLo2K19QvGBS7LDSKkEn5y8kqvm1G9XdWnk4QThZNWvycsQZXzqx7n7fEzUGvWNmJWHA
   WINDOW_OK price=6418861440 conf=3114407 expo=-8 publish_time=1796401957 now=1796401962
window_read (after_ts == publish_time) FAILED: ProofBeforeWindow (6001)   <- expected refusal
```
Push cadence measured over 180 s: publish_time gaps `31,31,32,31,31,31` s, max observed age 33 s.
→ SPEC's 10 s buy age is impossible against the push feed; A18's 60 s default is correct.

**Hermes (4c–4e): BLOCKED.** Endpoint `https://pyth.dourolabs.app/hermes` (A17) with the Bearer key:
`/v2/price_feeds` returned 200 (twice), then every `/v2/updates/price/latest` and `/v2/updates/price/<ts>` call
returned `429 rate limit exceeded` (no Retry-After), including retries after 60/120/240/480 s (about 15 min total).
`hermes.pyth.network` behaves the same: 401 without a key, 429 with it. The quota looks key-wide and may already
have been used up earlier. Not yet known: whether an older update posts (the SDK doc says
`addPostPriceUpdates` is for updates "from the present or from the past"; **not tested**) and how far back it works.
Retry at 16:43:46 UTC: still `429 rate limit exceeded`. Control test with a fake key: `403 Not entitled: feed ef0d8b6f… (invalid API key)`.
So our key is valid and recognised, and the limit is a quota on this key, not on this machine's IP. `/v2/price_feeds` needs no entitlement (200 even with a fake key).
Ready to run: `node scripts/phase0/post_and_read.cjs <hermes.json> live|old` (posts through `addPostPriceUpdates`,
then `window_read` in the same batch, then closes the accounts and reports the SOL cost).

## 5. LiteSVM smoke test: PASS

`cargo test -p tripwire-tests --test smoke_pyth`: **7 passed, 0 failed**. The forged accounts are test fixtures.
- fresh Full update read (`FRESH_OK`, 2488 CU) · wrong owner → `AccountOwnedByWrongProgram` (3007)
- 11 s old with max_age 10 → `PriceTooOld` (16000) · Partial → `InsufficientVerificationLevel` / `NotFullyVerified`
- wrong feed → `MismatchedFeedId` · 3000 s old, inside the window → `WINDOW_OK` (no age check);
  `publish_time == after` refused, `> until` refused, `== until` accepted.

## 6. Other DAY-1 VERIFY items

- **Hermes CORS:** a request with `Origin: https://example.vercel.app` got no `access-control-allow-origin`
  header (401), and the key is required anyway. Browser-direct fetching is not possible without exposing the
  key → `POST /api/hermes/update` server proxy (A6/A17).
- **Benchmarks:** `/v1/shims/tradingview/history` and `/symbols` → 404 (with or without key). `/v1/updates/price/<ts>`
  → 401 without key, 429 with key. Sigma = fixed 8000 bps default (A20).
- **Devnet SOL:** `solana airdrop 1` → "airdrop request failed… rate limit". Real rent (`solana rent`):
  66 B → 0.00049955 SOL, 134 B → 0.00067465, 140 B → 0.0006901; 88 KB program → 0.2267 SOL.
  75 series/day ≈ 0.04 SOL/day, about 3.5× cheaper than SPEC's 0.0014 estimate. The project wallets still need funding
  (web faucet or a transfer from the CLI wallet).
- **A22 (`@pythnetwork/solana-utils` on Node 22):** ESM `import` fails (`jito-ts/dist/sdk/block-engine/types`
  without a `.js` extension). CJS `require` then failed in jito-ts's nested `@solana/web3.js@1.77.4`
  (`rpc-websockets ./dist/lib/client not exported`). **Fix:** npm override
  `"jito-ts": {"@solana/web3.js": "$@solana/web3.js"}` → CJS `require` OK (receiver 0.17.0, web3.js 1.99.0,
  @coral-xyz/anchor 0.29.0). ESM import still fails → keeper scripts must be CommonJS (`.cjs` / tsc→commonjs).
  solana-utils 0.8.0 declares `engines.node ^24` (warning only).
- **Phoenix:** mark price read 2026-12-05 (see row 6e); positions not read.

## Wallet funding (2026-12-04, transfers from the CLI wallet `H5E8…oo2`)
| wallet | SOL | signature |
|---|---|---|
| admin `26veNM…dqT8` | 2 | `5Q7nwdDV4NdCmuGkwzXAPaDwwFPYyCPqhFUNwoXEpv5KUcasx1dtJWkcV9aAhwN7iRCTdtaXt8usGzvtzkdjKPE` |
| keeper `13Bfg1…hYG` | 1.5 | `657ojoxs9uhjuL6ACRGad9h7bdQwGagsSRsuMVEM4Dj9nZs2opfuwZ5rZ33WTYVnXY5k9CFVVLXZ9QmTcUnPVs4q` |
| farm `G4qXWx…CvG` | 0.5 | `57ND8JVPU7HyzFWbDkEyQJrxQN7c1NKzy2XbYaBUXnSxLjBLKsawewEF7wTi8JXbg5J7M9PzU69ZxgsSBF3Wdod` |
| faucet `2jBUoP…3A6E` | 1 | `5K5KyZry7QVgd769VRrgoaZ51v5S243Fgkrr8bG813EJs9wQh2gZyChEJ3pTNLhMhLsH2aCRT1UvXVgDoSLy3uN1` |

CLI wallet left with 1.3877 SOL.

## Devnet resources (update)
- pyth_smoke was closed after Phase 2: 0.226736475 SOL reclaimed. Section 4e stays untested (A9 fallback chosen).

## Devnet resources (Phase 0 state, historical)
- `pyth_smoke` program `3a1Mrm3y4Tz1ff6mXzg235cdDjnFTZdz6XmwYvVD4Bfo` (0.227 SOL rent). Kept open for test 4e.
  Close with `solana program close 3a1Mrm3y4Tz1ff6mXzg235cdDjnFTZdz6XmwYvVD4Bfo --bypass-warning -u devnet`
  afterwards.
