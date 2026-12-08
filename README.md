# Tripwire

[![verify](https://github.com/Anish2804/tripwire/actions/workflows/verify.yml/badge.svg)](https://github.com/Anish2804/tripwire/actions/workflows/verify.yml)
![Solana devnet](https://img.shields.io/badge/Solana-devnet-9945FF) ![Pyth](https://img.shields.io/badge/oracle-Pyth%20pull-6A3BEC) ![Phoenix](https://img.shields.io/badge/reads-Phoenix%20perps-1F2937) ![License: MIT](https://img.shields.io/badge/license-MIT-green)

**Wick protection for SOL perp traders: a fixed USDC payout if SOL/USD touches your level.**
Compensates a wick-out with fixed USDC; does not stop liquidation on your perp venue.

**Wedge:** prediction markets, a new market design (one-touch shields) with on-chain oracle resolution, built for perp traders' liquidation risk. A new project, built from scratch during the hackathon ([what was built](#what-i-built-during-the-hackathon)).

**[Open the live app →](https://tripwire-devnet.vercel.app)** · **[Proof explorer →](https://tripwire-devnet.vercel.app/proof)** · Submission for the Solana "Perps and Prediction Markets" hackathon.

| 🎬 Demo video (3:34) | 🛠 Technical walkthrough (4:19) |
|---|---|
| [Watch on Google Drive](https://drive.google.com/file/d/1xfjMDROtHjneqQOc7jdFLupRDAGiuQaG/view) | [Watch on Google Drive](https://drive.google.com/file/d/1Umw2VkR-3vz7sV2IyVaT6QF93bYXOnS4/view) |

Devnet only · TEST USDC has no value · unaudited · MIT licensed.
Live app: **https://tripwire-devnet.vercel.app** · Program `TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif` (devnet,
[Solscan](https://solscan.io/account/TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif?cluster=devnet)) · Keeper: a scheduled pass
on Vercel (`POST /api/keeper/tick`, called every minute), no always-on machine (D109).

## In 10 seconds

A short wick can liquidate a leveraged perp even if the price recovers a minute later. Tripwire sells one-touch
protection: pick a SOL/USD level and an expiry, pay a premium now, and if a verified Pyth price touches the level
before expiry, claim a fixed USDC payout. Your maximum loss is the premium. A Solana program prices it, holds the
collateral and settles it; anyone can submit the touch proof.

## What is real, with receipts

| Claim | Evidence (Solana devnet) |
|---|---|
| A shield was bought, touched by a verified Pyth price, triggered and paid out | [buy](https://solscan.io/tx/4X9w5LEUjsRH9aUdg6UPL4NjCZYRKjZVNxqv4GghJtAndrRQYfeFDCaDV8wt13UFvG8GjiHAnBtAciUoKhZSbUZT?cluster=devnet) · [trigger](https://solscan.io/tx/pAqNmvJvH16JJRbFiDQWfosWMhoAFLC4XcZadSmtG7uV6JCWAdsKsJZ3EXNzHQNhZSFq1L1F68c3q5uH2xnqLQx?cluster=devnet) · [claim](https://solscan.io/tx/pr9G41e2VMT9KGeBHL8W3Y1os5S9XdUuFPa7YQ5jdKzLjDqZTSMm3or8m32aK4bUMVtM67UpoYKp4QeG2xX7S3c?cluster=devnet) · [live timeline](https://tripwire-devnet.vercel.app/positions/C3ccd8fSW2yQi2DSEWY1Bv6eKC5FtuW2mj9YUivK3HRp) |
| Autopilot bought that shield for its owner without custody (SPL delegate), then was revoked | [arm](https://solscan.io/tx/RbiqUvTGfhpDQ8iTfopjdYQ9xS7jdHgya7XfzsPqXjvX5EawrYJSifcSLpjzdP1MWWYqGbYBpSKK4g64jjCqMu5?cluster=devnet) · [revoke](https://solscan.io/tx/2XuGun1UViQUokcWiSBX3ReyabT9dR3KFBZVtmoMNRHAqvNhYV7WJc8AKqcAR3dXULW5t3d6iBu9Bir6FB6ecgU6?cluster=devnet) |
| "Wait for a wick, then buy and prove it" is refused (`ProofBeforePurchase`) | [refused tx](https://solscan.io/tx/4o7e8aTycNWKJzMYQoT5XKDsENbyEuAYSCWb5j2yu88ge4imSichfJ3rhXkEUth7DgfRECg38oWFsrAze5DWnqeG?cluster=devnet) |
| Fees can be withdrawn without touching collateral (upgrade 4) | [withdraw_fees](https://solscan.io/tx/3T5nKbwGtZnTD2E7yqWPxv3V1vqoi8R6e8AfGCryX5goHQBWEhmnprikyDmsz9TfkvXQNEYMymKCRF2G1nGKbpiH?cluster=devnet) |
| The deployed program is the code in this repo | sha256 of the build = `solana program dump` ([docs/PROOFS.md](docs/PROOFS.md)) |
| Reads your real Phoenix SOL perp position and turns Phoenix's liquidation price into a Pyth strike | `GET /api/phoenix/position?owner=<wallet>` on the [live app](https://tripwire-devnet.vercel.app/trade) (mainnet, read-only); parsing and the basis shift tested in `scripts/test_basis.ts` (D117) |
| One key cannot upgrade the program: upgrades need a 2-of-2 Squads v4 multisig | [authority transfer](https://solscan.io/tx/5kPMQuhVBWjmhwSPexxGQZStPpTvEVHL22MUGSJ1gxEH91hfQ9w9v3iXHdrRzpQhagCf6AewqUHGwwA1yniQ6Ay4?cluster=devnet) · both members are the author's keys (D118) |
| Tests | 79 Rust tests (LiteSVM, incl. 300 fuzz sequences) + 13 TypeScript scripts, `npm run verify` |

**Not claimed:** mainnet, real money, an audit. A live **outside wallets** counter on the home page
and on [/proof](https://tripwire-devnet.vercel.app/proof) counts, from chain, the owners of positions that are not
one of the project's wallets listed in `deployments/devnet.json` (admin, keeper, touch-farm bot, faucet, UI test
wallet, the author's wallet and the 11 end-to-end test wallets); /proof links each one. It read **0 outside
wallets** (209 positions in total) on 2026-12-08 09:11 UTC (D121) and **10 outside wallets with 23 shields** (236
positions in total) on 2026-12-08 11:04 UTC (D123): people the author sent the link to, each funded by the site's
faucet. The rest are the project's own wallets.

## Judge path (90 seconds, no wallet needed)

1. Open **https://tripwire-devnet.vercel.app/trade**. It opens on a Sleep 8h Drop shield (or the nearest expiry that can be bought) with a strike picked for you.
   Or pick any row under **Live terms** on the home page: it opens that exact shield on /trade (D119).
   Read the cost, the "If SOL touches … you can claim …" line and **What you are signing**.
2. Open **[a shield that paid out](https://tripwire-devnet.vercel.app/positions/C3ccd8fSW2yQi2DSEWY1Bv6eKC5FtuW2mj9YUivK3HRp)**.
   The timeline shows the Pyth price used, published inside the window (purchase_ts < publish_time ≤ expiry_ts),
   and the buy, trigger and claim signatures, all read live from devnet.
3. Trade perps on Phoenix? On `/trade`, open **Your perp** and press **Read my Phoenix position** with your
   wallet address: side, size, entry and Phoenix's own liquidation price fill in, with the matching Pyth strike.
4. Open **[/proof](https://tripwire-devnet.vercel.app/proof)**: the proof table, the refused "proof before
   purchase" attack, live invariants, test counts, and "What's real / what's not".

**To transact yourself (about 5 minutes):** set Phantom or Solflare to Devnet and connect on `/proof`. Press
**Get test funds** (0.02 devnet SOL and 1,000 TEST USDC). On `/trade`, press **Buy shield**. When SOL touches the
strike, press **Trigger** on `/positions` (or the keeper does it), then **Claim**. A touch needs SOL to move about
0.6–1% within the hour, so it may not happen during your visit.

| Landing | Trade (phone) | Proof explorer |
|---|---|---|
| <img src="docs/screens/home-1440-dark.jpg" width="300" alt="Landing page"> | <img src="docs/screens/trade-390-dark.jpg" width="150" alt="Trade page on a phone"> | <img src="docs/screens/position-proof-1440-dark.jpg" width="300" alt="Proof explorer for a claimed shield"> |

All 36 screenshots (390 / 768 / 1440 px, dark default and light): [docs/screens/](docs/screens/).

## Why Solana

- **The oracle is checked on chain.** `buy_shield` and `trigger_position` read a Full-verified Pyth `PriceUpdateV2`
  account and check the owner, feed id, confidence and publish time inside the program, not on a server.
- **A small shield is affordable.** A buy is one transaction: 5,000 lamports network fee and 41,258 compute
  units ([2V7EmVxnLg…](https://solscan.io/tx/2V7EmVxnLgjLZ5XgvYNX1SQyhUXn3CsVVSL7pNZkmfyUUg5xXkk8n6LEjQR7DpRms7NcUibu4zx76frs2oiSdvpd?cluster=devnet),
  2026-12-05), plus 0.00066435 SOL rent for the position account. So a 1–5 TEST USDC payout is practical.
- **The touch proof is permissionless.** Anyone can call `trigger_position` with an in-window Pyth update (the
  keeper, the app's Trigger button, or you), so payouts don't depend on the builder's server.
- **Autopilot uses a capped SPL delegation.** One transaction saves your rule and approves at most your max cost.
  Only the program's `auto_buy` can spend it, and only into the vault and fee accounts. Revoke is one transaction from your wallet.

## Problem

A leveraged perp position can be liquidated by a short wick. The trader loses the margin even if the price
recovers a minute later. Stop-losses fill at the bottom of the wick, and nothing pays out when the wick happens.

## How it works

1. Pick a direction (Down hedges a long, Up hedges a short), an expiry (1h, Sleep 8h, 24h, 7d) and a strike from
   the keeper-maintained ladder. Pick a payout from 1 to 1,000 TEST USDC.
2. `buy_shield` prices the shield on chain from the live Pyth SOL/USD price and takes premium + fee.
   The vault locks the full payout.
3. If a verified Pyth SOL/USD price published after your purchase and before expiry touches the strike, anyone
   can call `trigger_position`: the keeper, the app's Trigger button, or you. The proof is accepted until
   expiry + 1 h grace.
4. `claim_payout` pays the fixed amount. It reads no oracle account.
5. Untouched: after expiry + grace, `expire_position` releases the collateral and the vault keeps the premium.

**Autopilot (L1).** Set a rule with your perp side and liquidation price (typed by you, or read from your Phoenix SOL position). The rule and an SPL
approval capped at your max cost go in one transaction. When SOL comes within your distance (default 6%) of
liquidation, the keeper calls `auto_buy`. It buys the cheapest shield the program accepts, paid from your
approval and owned by you. Revoke (rule + SPL revoke) is built in your browser and sent straight to Solana. It
works even if our servers are offline.

## Architecture

Three parts, and only one of them holds money: a **Solana program** that prices, locks collateral and settles;
a **Next.js app** that builds transactions for your wallet and reads chain state (no database); and a **keeper
pass** that does the routine work anyone could do. Oracles come from Pyth; perp positions are read from Phoenix.

### System

```mermaid
flowchart TB
  W["Trader wallet<br/>Phantom / Solflare · signs only"]

  subgraph VERCEL["Vercel · Next.js 14 app · no database"]
    direction LR
    UI["Pages<br/>/ · /trade · /positions · /guard · /proof"]
    API["Transaction and read API<br/>quote · tx/buy · tx/claim · tx/rule · tx/send<br/>markets · positions · guard · health"]
    TICK["Keeper pass<br/>POST /api/keeper/tick<br/>+ relays hermes/update · feed/refresh"]
    PHX["Phoenix reader<br/>/api/phoenix · /api/phoenix/position"]
  end

  subgraph SOLANA["Solana devnet"]
    direction LR
    PYTH["Pyth SOL/USD<br/>PriceUpdateV2 · Full-verified"]
    PROG["Tripwire program<br/>Anchor 1.2.2 · 15 instructions"]
    SPL["TEST USDC accounts<br/>vault · fees · users"]
    SQ["Squads v4 2-of-2<br/>upgrade authority"]
  end

  subgraph EXT["Off-chain sources"]
    direction LR
    HERMES["Pyth Hermes<br/>signed updates"]
    PHXAPI["Phoenix perps API<br/>mainnet · read-only"]
    CRON["cron-job.org · 1 min<br/>GitHub Actions backup"]
  end

  W <-->|"unsigned tx · signature"| UI
  UI --> API
  API -->|"build · simulate · send<br/>read accounts"| PROG
  TICK -->|"create_series · trigger · expire · auto_buy"| PROG
  PROG -->|"checks price"| PYTH
  PROG -->|"CPI transfers"| SPL
  SQ -.->|"can upgrade"| PROG
  CRON --> TICK
  TICK -->|"post price update"| PYTH
  HERMES --> TICK
  PHXAPI --> PHX
  PHX -->|"position · liquidation price"| UI
```

The app builds and simulates every transaction; the wallet only signs, and the app submits it. Every number on
screen is read from chain state or computed from it. When devnet cannot be read, the app shows a committed
snapshot labelled SNAPSHOT and disables buying; a single failed read first falls back to the last good live read
(up to 5 minutes old) instead (D111).

### On-chain accounts

| Account | Seeds | Holds |
|---|---|---|
| `VaultState` | `["vault"]` | admin, keeper, TEST USDC mint, `locked_usdc`, utilisation cap, fee, grace, max price age, paused |
| vault token account | `["vault_token"]` | collateral, owned by the vault PDA |
| fee token account | `["fee_token"]` | fees, owned by the vault PDA (`withdraw_fees` cannot reach collateral) |
| `Market` | `["market", symbol]` | Pyth feed id (fixed since D110), σ, confidence limit |
| `Series` | `["series", market, series_id]` | Down/Up, strike, expiry |
| `Position` | `["position", series, owner, nonce]` | payout, premium, purchase time, status, trigger price and publish time |
| `Rule` | `["rule", owner]` | Autopilot: side, liquidation price, trigger distance, payout, max total cost, expiry |
| Authority | `["authority"]` | PDA the user approves as SPL delegate (capped); the program signs with it only inside `auto_buy`, into the vault and fee accounts |

A position moves `Active → Triggered → Claimed`, or `Active → Expired`. Nothing else can change it.

### Lifecycle of a shield

```mermaid
sequenceDiagram
  autonumber
  actor T as Trader wallet
  participant A as App API
  participant P as Tripwire program
  participant O as Pyth PriceUpdateV2
  participant K as Keeper or anyone

  T->>A: pick strike and expiry
  A->>P: build and simulate buy_shield
  A-->>T: unsigned tx and "what you are signing"
  T->>P: signed buy_shield
  P->>O: price is Full-verified, right feed, fresh
  P->>P: premium from integer model, lock payout, utilisation cap
  Note over P: Position = Active
  O-->>K: SOL touches the strike
  K->>P: trigger_position with an in-window update
  P->>O: purchase_ts < publish_time ≤ expiry_ts, touched
  Note over P: Position = Triggered
  T->>P: claim_payout (owner only)
  P-->>T: fixed TEST USDC payout
  Note over P: Position = Claimed
  K->>P: expire_position after expiry + grace if never touched
```

A touch proof published before the purchase is refused on chain (`ProofBeforePurchase`,
[refused transaction](https://solscan.io/tx/4o7e8aTycNWKJzMYQoT5XKDsENbyEuAYSCWb5j2yu88ge4imSichfJ3rhXkEUth7DgfRECg38oWFsrAze5DWnqeG?cluster=devnet)).

### Autopilot and Phoenix

```mermaid
flowchart LR
  PX["Phoenix position<br/>side · size · entry · liquidation"] -->|"shift by Phoenix − Pyth gap"| L["Liquidation level<br/>in Pyth terms"]
  L --> R["create_or_update_rule<br/>+ SPL approve, capped at max cost<br/>(one transaction)"]
  R --> K{"Keeper pass:<br/>SOL within trigger distance?"}
  K -->|"yes"| AB["auto_buy<br/>program checks rule, cap and strike bounds"]
  K -->|"no"| K
  AB --> S["Shield owned by the user"]
  R -.->|"revoke_rule (one tx)"| X["Delegate removed"]
```

On /trade the same Phoenix read fills the perp inputs and suggests a strike: Phoenix's liquidation price minus the
current gap, moved 0.3% toward the price (`scripts/lib/basis.ts`, D117).

### Keeper pass (no always-on machine)

`POST /api/keeper/tick`, behind a secret, runs once a minute from cron-job.org, with a GitHub Actions schedule
as backup (D109). The backup is set to every 10 minutes, but GitHub delays and drops scheduled runs: between
2026-12-06 14:53 and 2026-12-07 02:43 UTC it actually ran 3 times. Every duty is permissionless or bounded by the program, so a stopped keeper
delays work but cannot block trigger, claim or expire. One pass, in order:

1. **Feed:** if the devnet Pyth push feed is older than 30 s, post the latest Full-verified Hermes update.
2. **Ladder:** create the next batch of strikes for each expiry tier (1h, Sleep 8h, 24h, 7d).
3. **Trigger:** trigger any active position the push-feed price has touched.
4. **Wick scan:** check signed Hermes prices between passes for positions near their strike.
5. **Expire:** release collateral of untouched positions after expiry + grace.
6. **Autopilot:** `auto_buy` for armed rules whose liquidation level SOL has come close to.
7. **Touch farm:** the keeper's own test wallet buys and claims short shields (labelled; never a user).

### Who controls what

| Power | Held by | Bounded by |
|---|---|---|
| Upgrade the program | Squads v4 2-of-2 multisig vault `HYGGjX…Mb1H` (both keys the author's) | two signatures ([transfer](https://solscan.io/tx/5kPMQuhVBWjmhwSPexxGQZStPpTvEVHL22MUGSJ1gxEH91hfQ9w9v3iXHdrRzpQhagCf6AewqUHGwwA1yniQ6Ay4?cluster=devnet)) |
| Fund vault, set σ, pause buys, set keeper, withdraw fees or free funds | admin key | cannot touch locked collateral; pause never blocks trigger, claim or expire; σ within [30%, 200%] |
| Create series, trigger, expire, `auto_buy` | keeper key (trigger and expire: anyone) | trigger needs an in-window Pyth proof; `auto_buy` only within the user's rule and approval |
| Claim a payout | position owner only | only after a valid trigger |

### Code map

| Path | What |
|---|---|
| `programs/tripwire/src/lib.rs` | the 15 instructions and their account checks |
| `programs/tripwire/src/math.rs` · `buy.rs` | u128 fixed-point pricing; buy path shared by `buy_shield` and `auto_buy` |
| `programs/tripwire/src/oracle.rs` | Pyth checks: receiver owner, Full verification, feed id, confidence, time window |
| `tests/` | 79 LiteSVM tests against the compiled program, incl. 300 fuzz sequences |
| `scripts/lib/` | TypeScript shared by app, keeper and tests: math parity, ladder, tick, autopilot, basis, RPC failover |
| `app/src/app/` | pages and API routes |
| `app/src/server/` | transaction building, chain reads and caching, Pyth feed refresh, Phoenix reader |
| `scripts/verify.sh` | `npm run verify`: IDL check, 13 TS test scripts, app build, Rust tests |

## Pricing (integers only, u128, 1e6 fixed point)

Driftless one-touch probability `p = 2·Φ(−x)` with `x = ln(S/K) / (σ·√τ)`:
- `ln` uses the symmetric atanh series (ADDENDUM A11).
- Φ is a 41-entry table generated by scipy, interpolated linearly with p rounded up.
- `p` is clamped to 1%–95%.

Premium:
- `premium = ceil(p · payout · utilisation multiplier)`, with a minimum of 0.01 and a cap of 95% of the payout.
- The multiplier is 1.0× up to 50% vault utilisation, then rises to 1.5× at 80%. Buys are refused above 80%.
- `fee = ceil(premium · 0.30%)`.

The Rust table and 1,213 reference vectors match the Python/scipy reference exactly. The TypeScript quote, used by
the app and keeper, matches all 1,213 vectors and a real devnet buy exactly.

σ is the fixed 80% default (a disclosed trust assumption); /trade says so ("fixed default"). Pyth Benchmarks
returned HTTP 404, so a realised-volatility job was built for the long-running keeper process (D101: one sample a
minute, 5-minute log returns, gaps skipped, 6–24 h of data, clamped to [30%, 200%], decimal.js, `scripts/test_vol.ts`).
It never collected the 6 h it needs before the keeper moved to a scheduled pass on Vercel (D109), which keeps no
samples between runs, so no measured σ has been written on chain.

### Custom strikes (D102)

On /trade, "Need a different strike?" creates a series at the strike you type: whole cents, on the protected side
of SOL with the program's 0.5% buffer, at most 15% away, on the tier's current expiry with at least 15 minutes left.
The keeper wallet signs `create_series` (no program change: the program accepts the admin or the keeper) and pays
about 0.00052 SOL of rent; you then buy it like any listed strike. A custom series expires 1 s before its ladder
batch, so the keeper's ladder and the health check ignore it. Limits: 20 custom series an hour for everyone, read
from chain, plus 5 per IP an hour. Tested on devnet: series F6SLy32H… created by tx 3bwjTcqv…, listed as custom,
quoted, a repeat request returned the same series, and bad input was refused in plain English.

## Security and attacks

| Attack | Defence | Test |
|---|---|---|
| Retroactive proof (wait for a wick, then buy and prove it) | per-position `purchase_ts`; proof must be published after it | `t06_proof_published_before_purchase_refused`; **refused on devnet** (proof table) |
| Stale-information buy | buys read only the push-feed account, which only moves forward (no picking an older price); price ≤ 60 s old; 0.5% strike buffer, +0.02% per second past 30 s (1.1% at 60 s) (D110) | `t01`, `t05`, `future_oracle_timestamp_refused`, `p1_buy_reads_only_the_push_feed`, `p1_buffer_widens_with_price_age`, `p1_auto_buy_reads_only_the_push_feed` |
| Fake or wrong price account | receiver-program owner, Full verification, feed id | `t14_wrong_feed_refused`, `t15_fake_price_account_refused` |
| Keeper down | permissionless trigger until expiry + grace; app Trigger route | `t18`, Gate 3 on devnet with the keeper stopped |
| Admin abuse | withdraw only above locked; pause blocks buys only; a market's feed id cannot change and its confidence limit cannot tighten while shields are open (D110) | `t12`, `t20`, admin tests, `p2_feed_id_is_immutable_and_confidence_cannot_tighten_with_open_positions`; **refused on devnet in simulation** |
| Double claim / double trigger | status machine | `t09`, `t10_t11` |
| Insolvency | 80% utilisation cap; invariants I1–I4 after every step | `t04`, fuzz |
| Delegate misuse (Autopilot) | only `auto_buy` signs with the Authority PDA; pays only vault/fee accounts; owner forced to rule owner | `a1`–`a8`, I5 |
| PDA substitution, wrong mint, wrong claim destination | seeds, mint and owner constraints | `t29`, `t30`, `t31`, `create_series_refuses_pda_substitution` |

Residual stale-information edge (A23, D110): at 80% vol, a 30 s old price can be about 0.08% off (1σ), so the 0.5%
buffer is about 6σ; at the 60 s limit the buffer is 1.1% against about 0.11% (1σ), about 10σ. Until D110 (Dec 6) a
buyer could pass any Full-verified update up to 60 s old and pick the most favourable one; that is now refused. This
is a model estimate, not a guarantee, and jumps can exceed it.

Invariants: I1 vault balance ≥ locked · I2 locked = Σ payout of Active + Triggered · I3 a position pays at most
once · I4 total TEST USDC conserved · I5 the Autopilot agent never moves USDC and never owns a position.
I1, I2 and I5 are also checked live against devnet on `/proof`.

## Pyth integration

- Feed: SOL/USD `0xef0d8b6f…80b56d`. Devnet push-feed account `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE`
  (PriceUpdateV2, Full verification).
- `buy_shield` and `auto_buy` read only the push-feed account (`WrongPriceAccount` for any other, D110): age ≤ 60 s,
  confidence ≤ 1% of price, publish time not in the future, and a strike buffer of 0.5% that widens by 0.02% per
  second for a price older than 30 s.
- Pyth's own devnet pusher sometimes stalls for minutes, which would block every buy (`StaleOracle`). The keeper
  then refreshes the same account itself: `update_price_feed` on the Pyth push oracle (shard 0) is permissionless,
  so it posts the latest Full-verified Hermes update when the feed is more than 30 s old, at most once per 30 s,
  with a 5-minute back-off after a Hermes 429. First run 2026-12-05: 209 s old to fresh in 2 transactions. This
  deviates from the brief's "call Hermes only at touch time" (A17), by decision of the author. With the keeper
  off, the app does the same refresh itself (same limits; keeper wallet pays): the buy route refreshes a feed older
  than 30 s before it simulates, and `/trade` calls `POST /api/feed/refresh` when it shows STALE_ORACLE. Tested
  2026-12-05 with the keeper stopped on a local production build: a buy request with the feed 69 s old refreshed it in
  2 transactions and simulated successfully (5.7 s), and loading `/trade` with the feed 63 s old brought it back to
  LIVE (3 s old). Autopilot and new 1h ladders still need the keeper pass (D109).
- `trigger_position` accepts any Full-verified SOL/USD PriceUpdateV2 owned by the receiver program. It must be
  published in `(purchase_ts, expiry_ts]`, touch the strike and have confidence ≤ 1%. It has no age-versus-now
  check: the window is the rule.
- Triggers in this build use the push-feed account while its current update lies inside the position's window.
  The Trigger route then falls back to the latest Hermes update.
- Posting an OLDER Hermes update works on devnet (2026-12-05, `scripts/verify_hermes_post.ts`): an update published
  1,800 s earlier was posted with Full verification in 2 transactions
  ([36kqQRWJhp…](https://solscan.io/tx/36kqQRWJhpkgDMgtt2m5Rcf9TPnCPsMwUC5v7EPgfjseF53qgvSUJiJPjM4iH253yzEYP6cpEZzQRDrmBtmUKuP2?cluster=devnet)).
  A simulated `trigger_position` on an Active position whose window contained that time passed the owner,
  verification, feed, confidence and window checks and was refused only with `NotTouched` (SOL had not crossed
  that strike). The accounts were then closed. Hermes also returned exact updates from 1 hour, 1 day, 7 days and
  8 days earlier (fetched, not posted).
- **A Hermes-evidenced trigger landed on devnet (2026-12-06, D106, `scripts/hermes_trigger_proof.ts`).** A test
  wallet bought a $59.22 Rise shield through the live app; the keeper's watcher was told to skip that wallet. When
  the push feed showed SOL at $59.2495 (publish_time 1796543911), the signed Hermes update for that second was
  posted with the Pyth receiver and `trigger_position` accepted it:
  [ZU92epaZ…](https://solscan.io/tx/ZU92epaZ38QDVQzATBGF2mjeJepxHUmLiFRaPos7su187sDVB75sJjYenMmukWAtknWpn3MS35Xn4HZp5SEsgHg?cluster=devnet) (PostUpdate, TriggerPosition 13,190 CU, accounts closed).
  The owner then claimed 5 TEST USDC through the app:
  [2ZBdq4Tz…](https://solscan.io/tx/2ZBdq4TzNE9jMhcPfqD4c57S5XUNJhV4YcSwMHeMDFR1u5Qb6SjAzzoyz56iSmoozqgeYTBnmYFZQLLDFFQnHHxe?cluster=devnet). The first attempt failed with ComputationalBudgetExceeded
  (the trigger instruction had no compute units declared to the Pyth SDK); fixed in `scripts/lib/trigger.ts`, which
  the app's Trigger-button Hermes fallback also uses.
- **What this means:** the Trigger button checks the push feed, then only the latest Hermes update at click time;
  it does not search older Hermes prices. Since D112 the keeper pass also samples signed Hermes prices every 4 s
  (at most 64 s back) for shields within 1.5% of their strike and triggers with a sample that touched (see
  Limitations). A touch shorter than that grid can be missed by both. The program itself accepts an older
  in-window update from anyone until expiry + grace, so such a wick can still be proven by posting the update from
  that second; the app does not do this for you.

## Autopilot (L1, shipped)

`create_or_update_rule`, `revoke_rule` and `auto_buy`. `auto_buy` runs these checks in order:
1. the signer is the rule's agent;
2. the rule is not revoked, not fired and not expired;
3. the market and kind match the rule;
4. the oracle price is fresh;
5. danger zone: for a long, spot ≤ liquidation · (1 + d);
6. strike bound: for a long, strike ≥ liquidation;
7. the series lasts at least the rule's minimum horizon;
8. the SPL delegation is present;
9. every `buy_shield` rule, the cost cap and utilisation.

It fires once. The keeper wallet is the agent and pays only the position's SOL rent.

## Proof table (real devnet signatures)

<!-- PROOF TABLE START -->
Captured 2026-12-05T09:55:08.857Z by `npx tsx scripts/capture_proofs.ts` (reads each transaction from devnet). CU = compute units used by the Tripwire program.

| Step | Result | CU | Signed by | Signature | When |
|---|---|---:|---|---|---|
| create_series | ok | 12572 | keeper wallet | [3zbBBLxD7G…](https://solscan.io/tx/3zbBBLxD7GvJiQrdman7Q3b8DsGg3tMbW8ohxdZPeeyYDSBYT6nfhcYT3YaodFW7GXDUzAbgg29C7wxrV2ZEYYSY?cluster=devnet) | 2026-12-04 17:36:01 UTC |
| buy_shield | ok | 30700 | keeper test wallet | [5FrFLNHDqG…](https://solscan.io/tx/5FrFLNHDqGHDxxpTeFPFKeTdnkvwparwbAjkV5qDkEZrXt9rQbzXf2N6HDcfrTL5ER3BCG3WZ9nBN48UBE32AxiJ?cluster=devnet) | 2026-12-04 17:38:05 UTC |
| refused attack: trigger_position | refused: ProofBeforePurchase | 13063 | keeper test wallet | [4o7e8aTycN…](https://solscan.io/tx/4o7e8aTycNWKJzMYQoT5XKDsENbyEuAYSCWb5j2yu88ge4imSichfJ3rhXkEUth7DgfRECg38oWFsrAze5DWnqeG?cluster=devnet) | 2026-12-04 20:21:04 UTC |
| trigger_position (touch farm) | ok | 13192 | keeper wallet | [2gwnBrKi4n…](https://solscan.io/tx/2gwnBrKi4nu2LLhQ2bBBZDfbqnvt17pQnLLkTG8HUhP1zVeLkijP9AwtPHLv69LuTajxgdzNWeVoPxDz3Sr7yyms?cluster=devnet) | 2026-12-04 18:01:20 UTC |
| claim_payout (touch farm) | ok | 14138 | keeper test wallet | [5Qjf7NtGC9…](https://solscan.io/tx/5Qjf7NtGC9UdezzxuxtNjNdgMJtZtzKPYrRozNHKRjsZDeLik4GNX5AHKsDXhc3MB1sQUU3yzQa4CBFsffhjU5mZ?cluster=devnet) | 2026-12-04 18:01:32 UTC |
| trigger_position (app Trigger route, keeper off) | ok | 13192 | keeper wallet | [27K4adZuRy…](https://solscan.io/tx/27K4adZuRyxre8G7JDZvDiXG7qQQFAi8NSjLZ1XjpqZPNwQBGJWUjsbGWLryxaNCdZHSZHECt8rPzV3MFcY961ow?cluster=devnet) | 2026-12-04 18:54:06 UTC |
| claim_payout (app Claim button flow) | ok | 14138 | UI test wallet (project) | [67iBobmYCF…](https://solscan.io/tx/67iBobmYCF94qsPuXr9GghQM11dFvc5osPqWxXtQeFgPnFiwGkcJoRo6hiJUkwGhpXqYecxsLSgUAq8EEHixQDd8?cluster=devnet) | 2026-12-04 18:54:23 UTC |
| expire_position | ok | 9553 | keeper wallet | [3cnyP2txwH…](https://solscan.io/tx/3cnyP2txwHWSD1guihnoE3qXedJdH2962V8YZvbZGQHgnQJC5Btn5c9qj4BTSuL3hRXC66Aa82f94rNWCfTFrpxg?cluster=devnet) | 2026-12-04 19:53:32 UTC |
| create_or_update_rule + ApproveChecked | ok | 10765 | UI test wallet (project) | [RbiqUvTGfh…](https://solscan.io/tx/RbiqUvTGfhpDQ8iTfopjdYQ9xS7jdHgya7XfzsPqXjvX5EawrYJSifcSLpjzdP1MWWYqGbYBpSKK4g64jjCqMu5?cluster=devnet) | 2026-12-04 20:04:08 UTC |
| auto_buy | ok | 43090 | keeper wallet | [4X9w5LEUjs…](https://solscan.io/tx/4X9w5LEUjsRH9aUdg6UPL4NjCZYRKjZVNxqv4GghJtAndrRQYfeFDCaDV8wt13UFvG8GjiHAnBtAciUoKhZSbUZT?cluster=devnet) | 2026-12-04 20:04:32 UTC |
| revoke_rule + SPL Revoke | ok | 4361 | UI test wallet (project) | [2XuGun1UVi…](https://solscan.io/tx/2XuGun1UViQUokcWiSBX3ReyabT9dR3KFBZVtmoMNRHAqvNhYV7WJc8AKqcAR3dXULW5t3d6iBu9Bir6FB6ecgU6?cluster=devnet) | 2026-12-04 20:06:10 UTC |
| trigger_position (Autopilot shield) | ok | 13192 | keeper wallet | [pAqNmvJvH1…](https://solscan.io/tx/pAqNmvJvH16JJRbFiDQWfosWMhoAFLC4XcZadSmtG7uV6JCWAdsKsJZ3EXNzHQNhZSFq1L1F68c3q5uH2xnqLQx?cluster=devnet) | 2026-12-04 20:29:35 UTC |
| claim_payout (Autopilot shield) | ok | 14138 | UI test wallet (project) | [pr9G41e2VM…](https://solscan.io/tx/pr9G41e2VMT9KGeBHL8W3Y1os5S9XdUuFPa7YQ5jdKzLjDqZTSMm3or8m32aK4bUMVtM67UpoYKp4QeG2xX7S3c?cluster=devnet) | 2026-12-05 09:52:42 UTC |

Pyth accounts touched by each of the 3 claims: 0, 0, 0. Refused attack log: `Program log: AnchorError thrown in programs/tripwire/src/oracle.rs:82. Error Code: ProofBeforePurchase. Error Number: 6012. Error Message: Price update was published before the purchase.`
<!-- PROOF TABLE END -->

Rows before 18:44 UTC ran on the first deployed binary, before two upgrades that added the shared buy path and
then Autopilot. All rows above predate upgrades 3 (2026-12-06, D110: buy price pinning, age buffer, feed-id lock) and 4 (D112:
withdraw_fees, set_keeper);
[docs/PROOFS.md](docs/PROOFS.md) lists each upgrade with its sha256. Farm rows are the project's own
bot ("keeper test wallet"), not users. "UI test wallet (project)" is a
project-controlled wallet that signed through the app's own routes, the way a browser wallet would. Full details:
[docs/PROOFS.md](docs/PROOFS.md). A per-position proof explorer is at `/positions/<position address>`.

## Verify

```
git clone https://github.com/Anish2804/tripwire && cd tripwire
npm ci
npm run verify
```

It needs no keys, no funds and no RPC. It runs:
- the Anchor build, and a check that the committed IDL matches it;
- the TypeScript typecheck and thirteen TypeScript test scripts: math parity (1,213 vectors), ladder grouping,
  Autopilot logic and fire cap, feed-refresh rules, health keeper-duty rules, Phoenix mark parsing, money formatting
  (costs round up), volatility, custom strikes, faucet limits, the keeper pass (incl. the wick-scan grid) and RPC
  failover, and Phoenix position parsing with the basis-adjusted strike;
- the app typecheck and Next.js production build;
- all Rust tests in LiteSVM against the real compiled program.

It needs the toolchain in A21: solana 4.1.2, anchor 1.2.2, rust 1.99.1, node 22. Optionally, a `.venv` with scipy
lets `scripts/gen_phi_table.py --check` re-derive the pricing reference. Without it, that step is skipped and
says so.

The script hides two known-harmless messages from dependencies: Node's `punycode` deprecation warning (DEP0040)
and `bigint: Failed to load bindings, pure JS will be used` (bigint-buffer's optional native addon). All other
warnings and every error still print, and a failing build or test still fails the run.

<!-- VERIFY TIMING START -->
Measured runs of `npm run verify` on the author's laptop (WSL2):

| Run | Time | Where the time goes |
|---|---:|---|
| Warm (build cache present), 2026-12-04 20:55 UTC | **102 s** | Next.js build 48 s, Rust tests 43 s (fuzz 17 s) |
| Warm, 2026-12-05, commit `383cc61` | **51 s** | Rust tests from t+35 s |
| Fresh `git clone` from GitHub, no `target/`, no `.venv`, 2026-12-04 | **931 s** (+40 s `npm ci`) | first Anchor build 410 s, first Rust test compile 400 s |
| Fresh `git clone` from GitHub, no `target/`, no `.venv`, 2026-12-05, commit `383cc61` | **614 s** (11 min 8 s with `npm ci`) | builds and TypeScript/app steps 368 s, Rust test compile and run 246 s |

The SPEC's "about 2 minutes" holds only for warm runs. A fresh clone spends most of its time compiling the program
and LiteSVM once. `VERIFY_SKIP_APP=1 npm run verify` skips the Next.js build.
<!-- VERIFY TIMING END -->

Test counts from the last run (`scripts/record_tests.sh`, also shown on `/proof`):

| Suite | Passed |
|---|---:|
| pricing (vs Python/scipy reference) | 12 |
| admin, setup, happy paths, events, feed-id and confidence locks (D110), withdraw_fees and set_keeper (D112) | 23 |
| refusals (SPEC 1–20, 29–31, each refused with its named error), the full lifecycle, buy price pinning and age buffer (D110) | 29 |
| SPEC 32 (non-admin calls an admin instruction) is covered in the admin suite above: `init_vault`, `fund_vault`, `withdraw_free`, `upsert_market`, `set_paused`, `withdraw_fees` and `set_keeper` are each refused for a non-admin signer | (in admin 23) |
| autopilot (SPEC's 8 + 6 more) | 14 |
| fuzz: 300 random sequences × 40 steps, I1–I5 after every step | 1 |
| **Rust total** | **79**, 0 failed |
| TypeScript: the 13 scripts listed above (the 6 recorded on `/proof`: math parity incl. the first devnet buy, ladder grouping, Autopilot logic, feed-refresh rules, health keeper-duty rules, Phoenix mark parsing) | 13 scripts pass |

## Labels used in the app

- **Verified:** read from chain or from a Full-verified Pyth update (prices, positions, vault, signatures).
- **Estimated:** model output (quotes and touch odds, the Autopilot "estimated cost if triggered now", the
  scenario table's perp P&L).
- **Manual:** typed by you (perp entry, leverage, liquidation price). Badged MANUAL.
- **From Phoenix:** read from your Phoenix SOL perp position (mainnet, read-only, public API). Badged FROM PHOENIX.
- **Times** are shown in UTC everywhere ("Dec 8, 15:15:39 UTC"), the same for every visitor and as on Solscan (D120).
- **Wallets:** "keeper wallet" (the keeper and Autopilot agent), "keeper test wallet" (the touch-farm bot),
  "UI test wallet (project)", "author's wallet (project)" and "E2E test wallet (project)" are all ours. Any other
  owner is shown as "user wallet" and counted as an outside wallet (D121).
- **Drop / Rise:** a Drop shield (on chain `Down`) pays if SOL falls to the strike and hedges a long; a Rise
  shield (`Up`) pays if SOL rises to it and hedges a short.

## What's real

- Anchor program on Solana devnet (15 instructions). The proof table lists the ones exercised on devnet;
  `withdraw_free` and `set_paused` are covered by tests only.
- Live Pyth SOL/USD feed, checked on chain at buy and trigger.
- Permissionless trigger, used by the keeper and by the app route with the keeper stopped.
- Tests and fuzz above, run against the compiled program.
- Real devnet signatures in the proof table, including one refused attack.

## What's not real

- TEST USDC is a devnet token, and the admin funds the vault.
- σ is a fixed 80% default set by the admin, not a market or measured volatility (Pyth Benchmarks returned 404):
  a trust assumption, see below.
- Positions are PDAs, not transferable tokens. There are no LP shares.
- Phoenix is read, never written. /trade shows the Phoenix SOL perp mark (mainnet, read-only, from
  `GET https://perp-api.phoenix.trade/v1/market/SOL/mark-price`, first read 2026-12-05) and its basis against
  the Pyth price (SPEC A8 S1). Since D117, "Read my Phoenix position" on /trade and in Autopilot reads a wallet's
  SOL position from `GET https://perp-api.phoenix.trade/v1/trader/state/{wallet}` (side, size, entry and
  Phoenix's own liquidation price) and prefills the perp inputs. Tripwire still pays on Pyth, and Phoenix is
  mainnet while Tripwire is devnet: the shield is bought with TEST USDC against the same SOL price, not settled
  against your Phoenix account. Tested against live positions of Phoenix traders found through the public fills
  endpoint; no position of our own.
- Trigger examples come from keeper test wallets and the project's UI test wallet, not independent users.
- Wick detection is sampled, not continuous: the keeper pass reads the push feed (updated about every 31 s) and,
  for shields near their strike, signed Hermes prices every 4 s; the Trigger button uses the push feed and the
  latest Hermes update. A shorter touch can be missed by the app (anyone can still prove it on chain). A
  Hermes-evidenced trigger landed on devnet on 2026-12-06, run on purpose from a script (see Pyth integration).
- Not audited. No guarantee of any outcome.

## Basis risk: Pyth touch vs your venue's liquidation

Tripwire pays when the Pyth SOL/USD price touches your strike. Your perp venue liquidates on its own mark price.
The two are close but not equal, so:
- Pyth touches, your venue does not liquidate: you are paid anyway.
- Your venue liquidates, Pyth never touches: you are not paid.

Set the strike a little before your liquidation price, on the safe side, to cover that gap. For Phoenix
traders the app does this for you (D117): it reads Phoenix's own liquidation price for your SOL position, converts
it to Pyth at today's gap (Phoenix mark − Pyth) and moves it 0.3% toward the price, rounded to the safe cent
(`scripts/lib/basis.ts`, tested in `scripts/test_basis.ts`). "Use this strike" fills the custom-strike box when that
level is 0.5–15% from SOL; Autopilot uses the converted level without the extra buffer (it has its own trigger
distance). This reduces basis risk, it does not remove it: if the gap is wider than the buffer at the moment of a
wick, Phoenix can liquidate without a payout. Tripwire never changes your perp position. It compensates a
wick-out with fixed USDC; it does not stop liquidation on your perp venue.

## Trust assumptions

- Upgrades need 2 of 2 signatures (D118, 2026-12-06). The program's upgrade authority is the vault
  `HYGGjXybGx3XPJyq3rwKxLodFWkRbCHDApDYuu2QMb1H` of a Squads v4 multisig (`Epg3w2VMkidYi9Eoes2r3sDzJA6K5jkkDh67fkohK522`, threshold 2, no config authority, no time lock). Members: the admin
  key and a Phantom wallet; **both are held by the project author**, so this guards against one stolen key, not
  against the author. Transfer: [Solscan](https://solscan.io/tx/5kPMQuhVBWjmhwSPexxGQZStPpTvEVHL22MUGSJ1gxEH91hfQ9w9v3iXHdrRzpQhagCf6AewqUHGwwA1yniQ6Ay4?cluster=devnet). Every upgrade before it is
  listed with its sha256 in [docs/PROOFS.md](docs/PROOFS.md).
- One admin key (in-program role, separate from upgrades): it funds the vault, sets σ within [30%, 200%]
  (currently the fixed 80% default), pauses buys and sets the keeper.
- What the admin cannot do, enforced by the program and covered by tests: withdraw collateral locked for open
  shields (`withdraw_free` only moves free funds) or block trigger, claim or expire (pause stops buys only; since
  D110 the feed id of a market is fixed and its confidence limit cannot be tightened while shields are open).
- The vault is funded by the admin, not by LPs (LP shares are out of scope).
- Not audited. Before any mainnet use this would need an audit, multisig members held by different people
  (today both are the author's) and an independently funded vault; none of these is done.
- Pyth is the oracle. A touch is a Pyth SOL/USD touch, not your venue's liquidation (basis risk).
- Devnet TEST USDC.
- One SPL delegate per token account: arming Autopilot replaces any other delegate on your TEST USDC account.
- The keeper is a convenience, not a requirement: trigger and expire are permissionless and claim is
  owner-only. Autopilot does need its named agent (the keeper wallet), which acts in the keeper pass.
- The keeper pass depends on an outside scheduler (cron-job.org, free) and GitHub Actions as a backup. Live since
  2026-12-06: with no keeper process running, the scheduled pass rolled the 1h ladder at 15:33 UTC in one transaction
  ([3bVTTuM1ZB…](https://solscan.io/tx/3bVTTuM1ZBhyQ6MfJHiRBbAZrfLtBS71RANPocDxU7pppASyKFVx2YjveyTYeFhHp7cWMA3KrWyzTkUmM7Zdckfh?cluster=devnet)). If both
  stop calling it, the keeper stops; anyone with the secret can also call it by hand.
- The keeper pass stops making Autopilot buys after 6 in an hour (D112). Each Autopilot buy makes the keeper wallet
  pay the new position's rent, so this bounds what throwaway rules could cost it. Rules over the cap are retried on
  the next pass, so a rule can fire a little later than its danger price in that case.
- The app's server reads devnet through a dedicated RPC (Helius). If it answers 401/403/429/5xx or cannot be
  reached, the same request goes to the public devnet RPC and Helius is skipped for 60 s (D112); `/api/health`
  shows how many times that happened (`rpc.failovers_to_public_devnet`).

## Limitations

- Devnet only, SOL/USD only, admin-funded vault, σ a fixed 80% default.
- The keeper pass reads the push feed about once a minute, not every 2 s (the devnet push feed itself updates
  about every 31 s). Between passes, for shields whose strike is within 1.5% of spot, it also samples signed Hermes
  prices every 4 s since the previous pass and triggers with any sample that touched, posting that signed update
  (D112). A wick shorter than 4 s between samples can still be missed by the keeper; the Trigger button and anyone
  else can still prove it until expiry + 1 h. This uses about 16 Hermes requests a minute while such shields are
  open; the Hermes key's quota is [UNVERIFIED], and the scan pauses for 10 minutes after any Hermes error.
- When Pyth's own devnet pusher stalls, the once-a-minute keeper pass lets the SOL/USD price age past the 60 s buy
  limit for up to about a minute (seen 2026-12-06: 64-73 s, then refreshed). During that time /api/health returns
  503 (STALE_ORACLE); pressing Buy or opening /trade refreshes the price first, so buying still works. The old
  long-running keeper checked every 10 s and kept it under 55 s.
- On `/proof`, the "latest program transactions" list took about 75 s to build on a cold server over the public
  devnet RPC (2026-12-05). Since 2026-12-06 the app and keeper use a dedicated devnet RPC (Helius), and a fresh
  build of that list took 4.4 s on the live site; Vercel's CDN also serves the last complete list while it
  refreshes (D107). If the RPC still rate-limits, the list shows the newest transactions it could read and says
  how many older ones are missing.
- The app is on Vercel (https://tripwire-devnet.vercel.app), and so is the keeper, as a scheduled pass (D109).
  A pass keeps no heartbeat, so the hosted `/api/health` judges the keeper from devnet. It reports
  `active_on_chain` only when all three hold: the keeper wallet signed a transaction in the last 75 minutes, the
  1h ladder has not lapsed (a running keeper rolls it before expiry; 5-minute tolerance), and the SOL/USD feed is
  no older than 90 s (the keeper refreshes it after 30 s). Otherwise it reports `not_keeping_up` and lists the
  problems. `ok` is true only when that holds and buying is open (breaker LIVE); otherwise HTTP 503.
- Faucet limits are read from chain (D103), so every Vercel instance enforces them: one drip per wallet per hour,
  5 a minute, 10 an hour and 20 a day for everyone (the day cap keeps it funded until judging ends), and no drip to a wallet that already holds 0.02 SOL and 1,000 TEST
  USDC. Only the extra per-IP minute limit is in memory.
- Until 2026-12-06 the app and keeper used Solana's public devnet RPC (`api.devnet.solana.com`), which rate-limits
  by IP. On 2026-12-05, during six parallel test runs, the live app got `429 Connection rate limits exceeded` on two
  buy builds and on position reads for about 3 minutes, and on 2026-12-06 a 429 made the keeper skip one strike of
  a 1h ladder batch. Both now use a dedicated Helius devnet RPC (free tier, key kept in server env vars only);
  balance reads moved from the browser to the server (`/api/funds`, D107). The wallet adapter and the browser-only
  Revoke still use the public devnet RPC. If any RPC call is refused, the app says so in plain English ("Nothing was sent. Wait a few
  seconds and try again"), and pages retry on their own. Demo-stall results: [docs/STALL_TESTS.md](docs/STALL_TESTS.md).
- Accounts are never closed. Each Series keeps 0.00052015 SOL of rent (paid by the keeper) and each Position
  0.00066435 SOL (paid by the buyer, or by the agent for Autopilot), read from devnet accounts. Expired series stay
  on chain; the app and API show only the newest live batch per expiry.
- `buy_max_age_secs` is fixed at 60 s: no instruction changes it. A18's ≤ 120 s clamp is checked at compile time.
- The Phantom/Solflare click path has not been exercised by an automated run. The same transactions were signed
  headlessly through the app's routes.
- Layout: every page was checked at 390, 768 and 1440 px in light and dark (36 views, `perf/responsive.mjs`, no
  wallet connected): no sideways overflow, buttons and inputs at least 44 px. axe (WCAG 2.1 AA): 0 violations on 7
  views in both themes. Measurements: [docs/PERF_REPORT.md](docs/PERF_REPORT.md).

## Run it

```
npm ci
cp .env.example .env        # RPC_URL, keypair paths, optional PYTH_API_KEY (server-side only)
npm run keeper              # long-running keeper (local option; needs the keeper/farm keypairs)
# hosted option instead (D109): set KEEPER_TICK_SECRET and call POST /api/keeper/tick with header x-keeper-secret
npm run app:build && (cd app && npx next start -p 3000)
```

## What I built during the hackathon

Everything in this repository was built from scratch between Dec 2 and Dec 8, 2026: the program, tests, keeper,
app and docs. The mandate idea (an agent that can spend only within a user-set rule) follows my earlier EVM
project MandateGuard. No code was reused.

## Open-source components

Licenses as declared by the installed packages and crates:

| Component | Version | License |
|---|---|---|
| anchor-lang, anchor-spl (Rust) | 1.2.2 | Apache-2.0 |
| pyth-solana-receiver-sdk (Rust) | 2.0.0 | Apache-2.0 |
| LiteSVM (Rust, tests) | 0.18.3 | Apache-2.0 |
| @solana/web3.js | 1.99.0 | MIT |
| @solana/spl-token | 0.4.15 | Apache-2.0 |
| @coral-xyz/anchor (TS client) | 0.29.0 | MIT OR Apache-2.0 |
| @pythnetwork/hermes-client | 3.1.0 | Apache-2.0 |
| @pythnetwork/pyth-solana-receiver | 0.17.0 | Apache-2.0 |
| Solana wallet adapter (react, react-ui, phantom, solflare) | 0.15.40 / 0.9.40 / 0.9.30 / 0.6.34 | Apache-2.0 |
| Next.js | 14.2.35 | MIT |
| React | 18.3.1 | MIT |
| Tailwind CSS | 3.4.19 | MIT |
| scipy (pricing reference generation only) | 1.18.1 | BSD |
| Playwright, Lighthouse (measurement only) | 1.65.2, 13.7.0 | Apache-2.0 |
| axe-core, @axe-core/playwright (accessibility checks only) | 4.14.1 | MPL-2.0 |

Tripwire itself: [MIT](LICENSE).

More: [decision log](docs/DECISIONS.md) · [demo-stall tests](docs/STALL_TESTS.md) ·
[fresh-wallet end-to-end runs](docs/E2E_REPORT.md) · [UI notes](docs/UI_NOTES.md) · [performance report](docs/PERF_REPORT.md) ·
[proofs](docs/PROOFS.md) · [feasibility](docs/FEASIBILITY.md) · [video plan](docs/VIDEO_SCRIPT.md) · [runbook](docs/RUNBOOK.md)

CI: [`.github/workflows/verify.yml`](.github/workflows/verify.yml) runs `npm run verify` on every push, on a clean
GitHub runner with no secrets (first run 2026-12-05: passed in 15 min 39 s, cold caches).
