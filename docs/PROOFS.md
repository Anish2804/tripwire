# Tripwire: proofs (devnet, TEST USDC, unaudited)

Every line here comes from a command that was actually run. Devnet only. **TEST USDC is a token we minted
ourselves on devnet. It is not real USDC and has no value.** Wallets marked "keeper test wallet" are ours and
are not users; so are "keeper wallet", "UI test wallet (project)", "author's wallet (project)" and
"E2E test wallet (project)" (all listed in `deployments/devnet.json`; D119, D121).

Tripwire compensates a wick-out with fixed USDC; it does not stop liquidation on your perp venue.

## 1. Tests (`npm run verify`, no keys, no network; about 75 s since Phase 4 added the app build)

Run on 2026-12-04 at commit `bfc502c` (program source unchanged since):

| Suite | Result | What it covers |
|---|---|---|
| `tests/pricing.rs` | **11 passed, 0 failed** | Φ table == scipy; 1,170 vectors identical to the Python integer reference; ln error 4.4e-6 vs `math.log`; monotone in distance and time; clamps; rounding; utilisation cap exact |
| `tests/admin.rs` | **19 passed, 0 failed** | init/fund/withdraw/market/series/pause; A14 #29 (fund), #31 (series/market seeds), #32 (all admin instructions) |
| `tests/refusals.rs` | **27 passed, 0 failed** | SPEC tests 1-20, A14 #29-31, FutureOracleTimestamp, TooLateToBuy, PayoutOutOfRange, NotOwner, full lifecycle |
| `tests/fuzz.rs` | **1 passed (300 sequences × 40 steps)** | A4: I1-I4 and the vault ledger asserted after every step, then full settlement to locked = 0 |
| **Total** | **58 tests, 0 failed** | |

Fuzz run (base seed `0x7419`, deterministic). Successful and refused operations across 300 sequences:

```
advance        ok   1460   refused      0
buy            ok   1165   refused   1771
claim          ok    117   refused   1061
expire         ok     82   refused    669
fund           ok    190   refused      0
set_paused     ok    492   refused      0
trigger        ok    295   refused   1435
withdraw_free  ok    539   refused    150
```

Mutation checks (each deliberate weakening was caught, then reverted; the deployed binary comes from unmutated
source): no ProofBeforePurchase, no pause check on buy, claim ignoring status, claim not releasing locked,
buffer 0.4% instead of 0.5%, no Full-verification check (refusal suite); withdraw_free ignoring locked
(fuzz: "I1 violated" at sequence 2); no admin check on set_paused, no upgrade-authority check on init_vault
(admin suite).

## 2. Program on devnet

| | |
|---|---|
| Program id | **`TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif`** |
| Deploy signature | `2PyEWRjDHzfi5Yo8NGiMbsRU2p73ksHmdnVxAgrPgwfTyu4cRgV1og97JHas44kGAesQj2zbs6rCsCeNjprHDmon` |
| Upgrade authority | `HYGGjXybGx3XPJyq3rwKxLodFWkRbCHDApDYuu2QMb1H`: vault of the 2-of-2 Squads v4 multisig `Epg3w2VMkidYi9Eoes2r3sDzJA6K5jkkDh67fkohK522` since 2026-12-06 (D118, see "Upgrade authority moved to a multisig" below). Before that: `26veNMBPeh54dvbAgNajRfsMSv1ifQtZbp2oVDqCdqT8` (admin), which signed every deploy and upgrade listed here |
| ProgramData | `8CiDXGveTJPwWxhAYwdXgbtNxcr3uqG9Y3eNPF2WhVwc`, 427,328 bytes, slot 529460562 |
| Binary sha256 | `0ceed161055a5e077359a05d604107c8dc0c72d1981c5523394f0edf28d29eb7`, identical for the local build and `solana program dump` of the deployed program |

Explorer: https://solscan.io/account/TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif?cluster=devnet

**Upgrade 1 (2026-12-04 ~18:44 UTC, approved by the user)**: Rule + Authority accounts reserved for L1 and the buy
path moved into `buy::execute_buy` (same checks in the same order; all 60 Rust tests pass on it).
- `solana program extend … 10240` (the new binary, 430,568 bytes, did not fit the 427,328-byte ProgramData; the
  loader's minimum extension is 10,240 bytes).
- `solana program deploy --buffer ~/keys/upgrade-buffer.json --upgrade-authority admin`: signature
  `oeQrrHGw9TTYFRjgXVKgMS2Y8unXAn4TzSghj3wWiggrysZcvvQ7KJkz3EjGLSKhxvjrMWtGKAWr8XkkE8nRMxR`, slot 529477988.
- Binary sha256 `2f868b9ec93d877d72598b54e4432d6ee28a69e0657f1431930bf71258749e34`: identical for the local build and
  the first 430,568 bytes of `solana program dump` (the rest of the extended ProgramData is zero). Buffer closed,
  rent refunded to admin.
- Post-upgrade check: `/api/tx/buy` simulation of buy_shield against the live program succeeded (36,629 CU).
Earlier signatures in this file were produced by the previous binary (sha256 `0ceed161…9eb7`).

## 3. Seed (`scripts/seed_devnet.ts`)

| Step | Signature |
|---|---|
| Create TEST USDC mint `TESTpCnDEY4EvNj9XfvPeKpn2iWNgywrQPwmAM4UeiF` (6 decimals, authority = admin) | `2QMoLQWv4ECQGXQi7KpWmTxBATCfYAZJdoscivUUZnQe7yJvvHyVoSaFwpG9TgAXtLH2WPKPRvcYkZdou4tuWBdJ` |
| init_vault (keeper = `13Bfg1SxnWabzcVaoVSm6AQ3RGuoaUbFTTshtBuUThYG`) | `36YbPQLq95EJQQ6XDhSYpt4D4cCF7m9dNuPB3iS8xg71Erwo8F1Q2reJMv4Whd4uJPkdTpB9spMvLYL1xZ9Y47B6` |
| fund_vault 50,000 TEST USDC | `kfSrKiGFJUvsY6ax6di5Gfqyw75eLPprSeqfj8ZXYJR6d25t8PenMCdxRW1msYom4UuDGKZdR8Md6tUs7YEfoXX` |
| upsert_market SOL/USD (sigma 8000 bps fixed default, max conf 100 bps) | `b9o9WiCdUJLnaesgGpmwpQkhrEJsSsxxqBf1p543UR6KGkpKPJKxwmhQUHd6wwm77AFhVbzuS5XdAmNwb2kvXCw` |
| upsert_market (re-run, same values) | `53EV1F6dMA1byFgYtGXNN3Loh71XozxdJRTR1PuwuT6DT9gVLJbWzkR96EyrKAm2YxqThqAJT6DmoeqGcp7TTyiq` |

TEST USDC minted: admin 100,000 · faucet 1,000,000 · farm (keeper test wallet) 1,000.
Vault state `kgRrjx4HBfZ1rU8pLoGZVfma7Yj9VnWDEMq69K6Tipg`: vault_token `CR7M2Eo2mL7MWc9Lq1aqENwzqMCMesstAvnKsfAYDL4o`,
fee_token `J2PcVqMaD7hszEMmvNspNv5RNRZGXvWJQBkECtJP2VLL`, fee 30 bps, max utilisation 8000 bps,
buy max age 60 s, grace 3600 s.

**Strike ladder** (SPEC "PRODUCT RULES"), created by the keeper wallet. Strikes are rounded to the cent around
the live Pyth spot from the devnet push feed. The first run read $64.358211; the resumed run (series 4-23)
read $64.348817. Per-series signatures are in `deployments/devnet.json`. The first run hit public-RPC 429s
after 4 series; `--resume-from 0` adopted those 4 instead of duplicating them.

| Label | id | Kind | Strike | expiry_ts | Series |
|---|---|---|---|---|---|
| 1h Down 0.6% | 0 | Down | $63.97 | 1796409360 | `GMs317arE8QxRpm8FHXT5NNWuYMGzqTzw66U4Xncp8pj` |
| 1h Up 0.6% | 1 | Up | $64.74 | 1796409360 | `AmonwwmGTVrCxBtWYwNLnps3egRknDEsAAa47X656TCV` |
| 1h Down 1.0% | 2 | Down | $63.71 | 1796409360 | `6jyfFTTkumrNBSz9vbheQhJTnGYADFm7sqaf9zrZt7NX` |
| 1h Up 1.0% | 3 | Up | $65.00 | 1796409360 | `8X28dzBTRwdV7qw2bh5z4pXb7aAJpevqNwVrzTRRc4K6` |
| 8h Down 1.0% | 4 | Down | $63.71 | 1796434604 | `9ANMg8e4YV4GZaxEhxJ33qmgdF6bSKpWfduXhM1npJmm` |
| 8h Up 1.0% | 5 | Up | $64.99 | 1796434604 | `DmfungcmEVoSSh4oeYRffySrDhHUkUVUKtWVmRzbUnpC` |
| 8h Down 3.0% | 6 | Down | $62.42 | 1796434604 | `KzJ8zsSh8XnHPXdysmkU2LF6SA2WBgUGdrqiuPWYVbD` |
| 8h Up 3.0% | 7 | Up | $66.28 | 1796434604 | `CCYyJGpfFynvL3RxzVUPADyWbAGdVsxjcREydbaqme4V` |
| 8h Down 5.0% | 8 | Down | $61.13 | 1796434604 | `4yzDQaYUFC5TrG3BxPEqTefpHeMaeJqnLfBr12EyDfWg` |
| 8h Up 5.0% | 9 | Up | $67.57 | 1796434604 | `67SizeQtwGdrzxpY9Z7z1D4CDFukiWECUzTCpkGbhArb` |
| 24h Down 3.0% | 10 | Down | $62.42 | 1796492204 | `BW3wcmy6qidmdHCadcnDR9qYN8ipkLugggkxGpegJhna` |
| 24h Up 3.0% | 11 | Up | $66.28 | 1796492204 | `4nS37SckCmTJY2f62Let1RLrE8yKXxdiBw4jzcRbezrR` |
| 24h Down 5.0% | 12 | Down | $61.13 | 1796492204 | `4ZmBNrHyckDVETThPCoKDNRDKaPk4tBUixQZHJMSDZqG` |
| 24h Up 5.0% | 13 | Up | $67.57 | 1796492204 | `9JYvhXZuDaBVFGkae4ecpN1HM9dXfVPqKcPC9gtTykN2` |
| 24h Down 9.0% | 14 | Down | $58.56 | 1796492204 | `BKbjzCzbC3gMibohHEk5ipMuBKXaE2qdQJNggcvwjNg4` |
| 24h Up 9.0% | 15 | Up | $70.14 | 1796492204 | `7LcwvMzZjVCV8tMHXBiddB88DSBvvMxGumeo49utr1s3` |
| 24h Down 12.0% | 16 | Down | $56.63 | 1796492204 | `GbmP5mGnrTQ6k38haQ5dhXXn99vvrMdhFmKzsMDKckYS` |
| 24h Up 12.0% | 17 | Up | $72.07 | 1796492204 | `6fCuG8Qdqf16J4iEahTJCLvD4KFCr4EiPJK1pb5ErW8D` |
| 7d Down 5.0% | 18 | Down | $61.13 | 1797010604 | `2fxdC81sVWd8TaC8ZxENY9mNfbJRYk2NPpGk9TpsUmGN` |
| 7d Up 5.0% | 19 | Up | $67.57 | 1797010604 | `4E9L88txNoU6EFrFvssKDLAQJYR6zAw4mQoWJWeJkTqo` |
| 7d Down 9.0% | 20 | Down | $58.56 | 1797010604 | `4bEVRcYYv2vEkvV7a9eriq9uoXFuZQh2yG6NuWZn6Utr` |
| 7d Up 9.0% | 21 | Up | $70.14 | 1797010604 | `HW5z8HBxsS1TYv3w2iiEUffFoNPqhFUv4xacebKDDZT6` |
| 7d Down 12.0% | 22 | Down | $56.63 | 1797010604 | `DDBbTYNjj7Uo7w9KsSfUgeJvxhEtqKRvsoaxwjLSRDHW` |
| 7d Up 12.0% | 23 | Up | $72.07 | 1797010604 | `EzdsWfe1rfUvXk9BMkuGcmisDURRCpvY9MpDQkbdUmwd` |

## 4. First real buy_shield against the live Pyth feed

Buyer: farm wallet `G4qXWxF5HSaAo5JErGnzkB4v6xbLF2KWixtB8zK3CuvG`, **keeper test wallet, not a user**.

| | |
|---|---|
| **Signature** | **`5FrFLNHDqGHDxxpTeFPFKeTdnkvwparwbAjkV5qDkEZrXt9rQbzXf2N6HDcfrTL5ER3BCG3WZ9nBN48UBE32AxiJ`** |
| Explorer | https://solscan.io/tx/5FrFLNHDqGHDxxpTeFPFKeTdnkvwparwbAjkV5qDkEZrXt9rQbzXf2N6HDcfrTL5ER3BCG3WZ9nBN48UBE32AxiJ?cluster=devnet |
| Series | 24h Down 5.0%, strike $61.13 (`4ZmBNrHyckDVETThPCoKDNRDKaPk4tBUixQZHJMSDZqG`) |
| Oracle account | Pyth devnet push feed `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` (owner = Pyth receiver, Full) |
| Oracle reading (from the on-chain ShieldBought event) | spot $64.091251, publish_time 1796405876 |
| purchase_ts | 1796405885 (oracle age 9 s at purchase) |
| Position | `5MHh7HaPxiKit8F93zdRSJ6KzXqDCC3N8NEQFr17nhde`, status Active |
| Payout / premium / fee | 1.000000 / **0.258864** / 0.000777 TEST USDC |
| p (1e6) | 258864 (25.89%) |
| Compute units | 30,850 |

**Independent check:** `scripts/gen_phi_table.py` (Python integer reference) with the same inputs (spot $64.091251,
strike $61.13, tau 86,319 s, sigma 8000 bps, empty vault) gives **p = 258864, premium = 258864, fee = 777**, identical
to the on-chain result. The exact continuous model gives p = 0.258378, so the on-chain price is 0.19% above it
(vault-favouring by design).

Balances after the buy: vault_token 50,000.258864 TEST USDC (= 50,000 + premium), fee_token 0.000777 (= fee).
Vault state read back from chain: locked_usdc 1000000 (= payout), active_count 1, grace 3600 s, paused false;
market SOL/USD series_count 24, sigma 8000, max conf 100, feed id ef0d8b6f…80b56d.

## 5. Keeper and touch farm (Phase 4, running since 2026-12-04 17:56 UTC)
Started detached: `setsid nohup npx tsx keeper/index.ts >> keeper/logs/keeper.jsonl`. Heartbeat:
`keeper/state/heartbeat.json` and `GET http://127.0.0.1:8787/health`.

First full lifecycle on devnet, all by the keeper and the farm ("keeper test wallet" G4qXWxF5…), checked with
`npx tsx scripts/show_tx.ts <sig>` (all err=null):

| Step | Signature | Decoded event |
|---|---|---|
| farm buy, 1h Down 0.6% ($63.52), 1 TEST USDC | `33D57ZycWMa76wbjpPL5F8LcaJ1GeuXcQXthXdpNzyK43qpEwGtETUmKHr8X7JhfNe22KRMzpd3rArd22bBWHYYF` | ShieldBought premium 538486, fee 1616, spot 63.848445, purchase_ts 1796406894 |
| keeper trigger_position (push-feed evidence) | `2gwnBrKi4nu2LLhQ2bBBZDfbqnvt17pQnLLkTG8HUhP1zVeLkijP9AwtPHLv69LuTajxgdzNWeVoPxDz3Sr7yyms` | PositionTriggered price 6313746810e-8 (= $63.1374681 ≤ $63.52), publish_time 1796407276 in (1796406894, 1796410354] |
| farm claim_payout | `5Qjf7NtGC9UdezzxuxtNjNdgMJtZtzKPYrRozNHKRjsZDeLik4GNX5AHKsDXhc3MB1sQUU3yzQa4CBFsffhjU5mZ` | PayoutClaimed payout 1000000 |
| farm buy, 1h Up 0.6% ($64.29), 1 TEST USDC | `3LwPSMEVy7ihFTTM3CLg3ijsMxKhapcRcLhyTPfzBJDdBaNpXjUx9oqtjnqGwgnr9H8EQxwu5VDohbbx4iS9gSsr` | ShieldBought premium 389395, fee 1169 (still Active) |

Position A2prt6oxerVG4ZnxVETBq25m2J3oEx8hZnAigfVAKLBG: detected 18:01:19.530Z, trigger landed 18:01:20 (block time),
claimed 18:01:32.

## 6. App routes (Next.js production build, `next start`, LIVE against devnet)
- GET /api/health → 200, mode LIVE, breaker LIVE, keeper ok (heartbeat 0 s old via keeper_http).
- GET /api/markets → 200, mode LIVE: 4 tiers (1h 4, 8h 6, 24h 8, 7d 6 series), spot, vault, indicative quotes.
- GET /api/quote?series=9fHy7rrB…&payout=250000000 → 200, p 1.00% (floor), premium 2.500000, fee 0.007500.
  payout=1.5 → 400; unknown series → 404.
- POST /api/faucet: admin wallet → 409 AlreadyFunded; vault PDA → 400 NotAWallet; fresh wallet
  9f4qDyPt8Eo5nWmzdkmBHd2rrhqoFjQL6iUqkwrpLgaj → 200, signature
  `oMQa8HAHKaAunorEF4t9ZzqVCKESFCw3RWGeMwejbXm5WLgSa3mtMo953G9FoP72T727SGz46CPg2ejmZ1MBHkz`; chain afterwards:
  0.02 SOL and 1000 TEST USDC; repeat → 429.
- POST /api/hermes/update: active Up position → push feed NotTouched, Hermes HTTP 429 (status unavailable);
  claimed position → 409 PositionNotActive; bad address → 400.
- SNAPSHOT fallback: a second server with `RPC_URL=http://127.0.0.1:9` served /api/markets with mode SNAPSHOT
  (as_of 2026-12-04T18:01:13.277Z), every series buyable=false, and /api/health 503.

## 7. One refused transaction, landed on devnet with its log (SPEC "TESTS AND PROOF")
`npx tsx scripts/refused_tx.ts S8b8ZPSvkTsd3JwyQ3YoHT5MBSUqgZWrJ3Z3nBFmX6R` (keeper test wallet, preflight skipped):
buy_shield on the 1h Down $63.52 series while Pyth spot was $63.335001.
Signature `39XggPCVnTzXTNQqkYcBnai8zhtFMZzWLHhaHuo8eLFCsmqpfWVSk6FpSVeCx1rKPxXAg16uV9UmfsBxFE9hejME`,
err `{"InstructionError":[1,{"Custom":6007}]}`:
```
Program log: AnchorError thrown in programs/tripwire/src/lib.rs:190. Error Code: WrongSideOfStrike. Error Number: 6007. Error Message: Spot is on the wrong side of the strike.
Program TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif consumed 22280 of 119850 compute units
Program TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif failed: custom program error: 0x1777
```

## 8. GATE 3: a real trigger and claim through the app (Phase 5, 2026-12-04, keeper OFF)
Driver: `npx tsx scripts/gate3_ui.ts ~/keys/ui-test.json 150` against the production build (`next start`).
It calls exactly what the buttons call: /api/quote → /api/tx/buy → sign (VersionedTransaction.sign, as
wallet.signTransaction does) → /api/tx/send; Trigger = `POST /api/hermes/update {position}`; Claim =
/api/tx/claim → sign → /api/tx/send. Wallet: "UI test wallet (project)" 9f4qDyPt…LgaJ. The keeper process was
stopped from 18:22:48 to 18:54:32 UTC, so every trigger below came from the app route (relayed by the keeper
WALLET, not the keeper process). Not exercised: the Phantom/Solflare extension UI itself.

| Step | Signature | Result (decoded with scripts/show_tx.ts, all err=null) |
|---|---|---|
| Buy 8h Down $62.64, payout 5 | `4cxp2XRxEz5MoC6HfNP3MWaxzCEXUhzWFoSZvM6Fr7pAUzNgDV73vS2m1cmxgm7WhDvasi4rBekznEeAwZe6MgTW` | position 5ZyKti3pZYw5xxFq3DPXpe6wn7hE294x77Jge9gxKBo8 |
| Buy 1h Down $62.64, payout 5 | `2p6xpEH6w7u7VyW4CrxMz3W2EDFdVyj6vZokXJJ4eWzH4LeVVU5etN8xMPbV7F4Pxi4B3h1M9VxCMCP1EqAs7Aoe` | position 7UPReMQT9rh6xdc9NoCvtwuRKbigsZTCb9JNYwbCkbWW |
| Buy 1h Up $63.65, payout 5 | `22BWvSBh8ZR1yVVpejbCR4UVKPD9kbyhAsBEqK2pocgzVtWHPeTbWt3xLMVhnJ424aX6essCUJSSQwNMhthd27vA` | position CP54FSwA… (not touched) |
| Buy 8h Up $63.91 | (none) | refused at simulation: SlippageExceeded, shown in plain English |
| Trigger button (8h Down) | `27K4adZuRyxre8G7JDZvDiXG7qQQFAi8NSjLZ1XjpqZPNwQBGJWUjsbGWLryxaNCdZHSZHECt8rPzV3MFcY961ow` | PositionTriggered price 6248209261e-8 ($62.48209261 ≤ $62.64), publish_time 1796410429 in (1796408576, 1796436991] |
| Claim button (8h Down) | `67iBobmYCF94qsPuXr9GghQM11dFvc5osPqWxXtQeFgPnFiwGkcJoRo6hiJUkwGhpXqYecxsLSgUAq8EEHixQDd8` | PayoutClaimed 5000000 |
| Trigger button (1h Down) | `5BVhMfM2AYsogM576Y9RXFNivC4z1PtdGMSHaQdyJZ3kP4po4SBfn6XnVtsJ6aLngLBZxN9kK4aPRDbLPAFZJtmu` | PositionTriggered price 6231944000e-8 ($62.31944), publish_time 1796410463 in (1796408574, 1796411791] |
| Claim (1h Down), `scripts/ui_claim.ts` | `3ye2QYRXDn2jSYzFm8Zb5sUHQ91Qsq21wKKskRFQxNeKyCjLa1mxgGUREWTbLaRWj4Ri7jffncaR536vkeqoX7J3` | PayoutClaimed 5000000; wallet TEST USDC 997.304576 → 1002.304576 |

Both triggers ran on the upgraded program (slots 529480211 and 529480296 > upgrade slot 529477988).
Proof explorer `/api/positions/5ZyKti3p…` afterwards: status Claimed, window inside ✓, touch ✓, confidence ✓,
buy/claim signed by "UI test wallet (project)", trigger fee-paid by "keeper wallet".
The second trigger attempt 0.02 s after the first got HTTP 429 TooFast (10 s per-IP cooldown) and succeeded 21 s later.

## 9. L1 AUTOPILOT on devnet (Phase 6, 2026-12-04)
**Upgrade 2**: `solana program deploy --buffer … --upgrade-authority admin` (the CLI extended ProgramData itself):
signature `4cUyD5anudxEvt9q57ksvff8DjF1jkwvXHdWc5GPUxrP1kUZNgvjwWyCCJv6XFRwDd7YtgGdVYV8uKAQ45YvYWDs`, slot 529496391.
Binary 489,056 bytes, sha256 `86272b8f6b6bc81e1b65ab885aef16d1402fb864c1de4f18f0c9773bc7b086bd`, identical for the local
build and `solana program dump`. Buffer closed. Authority PDA ["authority"] = `3Sdz6bFpc9TuohccJTFCEmWjQE9BTGYvF1U4TxS4ToUS`.

Demo rule (owner: "UI test wallet (project)" 9f4q…, NOT a user; agent: keeper wallet 13Bf…). Inputs typed by us
(MANUAL): long perp, liquidation $60.00, danger distance 6% (fires at spot <= $63.60), min horizon 8 h, payout
5 TEST USDC, max total cost 5 TEST USDC, rule lifetime 24 h. SOL was $61.42, so the rule was already in its danger zone.
/guard estimate just before arming: 24h Down $60.55 (series ABpwbQ58…), about 3.654887 TEST USDC.

| Step | Signature | Decoded (scripts/show_tx.ts, err=null) |
|---|---|---|
| Arm (`scripts/ui_arm.ts`: /api/tx/rule → sign → /api/tx/send) | `RbiqUvTGfhpDQ8iTfopjdYQ9xS7jdHgya7XfzsPqXjvX5EawrYJSifcSLpjzdP1MWWYqGbYBpSKK4g64jjCqMu5` | RuleArmed (rule 4Fs256gA…, max_total_cost 5000000) + ApproveChecked 5.000000 to the Authority PDA |
| auto_buy by the keeper (26 s later, first rule refresh) | `4X9w5LEUjsRH9aUdg6UPL4NjCZYRKjZVNxqv4GghJtAndrRQYfeFDCaDV8wt13UFvG8GjiHAnBtAciUoKhZSbUZT` | ShieldBought owner 9f4q… (the rule owner), series ABpwbQ58… strike $60.55, premium 3670520, fee 11012, spot $61.39692; AutoBought total_cost 3681532 |
| Revoke (`scripts/revoke_direct.ts`: same tx as the browser button, sent to api.devnet.solana.com) | `2XuGun1UViQUokcWiSBX3ReyabT9dR3KFBZVtmoMNRHAqvNhYV7WJc8AKqcAR3dXULW5t3d6iBu9Bir6FB6ecgU6` | RuleDisarmed; SPL delegate removed |

Checks read from chain afterwards: owner TEST USDC 1002.304576 → 998.623044 (−3.681532 = the cost exactly);
delegated amount 5.000000 → 1.318468 after the buy, then none after Revoke; rule state Fired → Revoked; position
C3ccd8fS… Active, owner "UI test wallet (project)"; the agent (keeper wallet) has no TEST USDC token account (I5).
(It was later triggered and claimed: see "Autopilot shield paid out" below.)
The Phantom/Solflare click path for Arm/Revoke is not exercised (headless signing, as in Gate 3).

## 10. First expire_position on devnet (keeper, 2026-12-04 19:53:32 UTC)
`3cnyP2txwHWSD1guihnoE3qXedJdH2962V8YZvbZGQHgnQJC5Btn5c9qj4BTSuL3hRXC66Aa82f94rNWCfTFrpxg` (slot 529495061, err=null):
PositionExpired position 4K8GLiek… (farm 1h Up, "keeper test wallet"), released 1000000 of locked collateral.
Sent by the keeper's expire loop once expiry + grace (1 h) had passed with no touch.

## 11. Retroactive-proof attack refused on devnet (SPEC test 6, Phase 7)
`npx tsx scripts/attack_proof_before_purchase.ts`: the farm ("keeper test wallet") bought a 1-TEST-USDC far Down
shield (position Gzt3oZzQ…, buy `57rjnoDdUbZjb6mmhEGq6SPQeeBXEgfL44pPHmHa8h8JRt17aawknKZ3W2h62cUgdEwH7DHLzdqoaMUH7DudFXSy`,
purchase_ts 1796415663), then sent trigger_position with the push-feed update published at 1796415654 (before
the purchase), preflight skipped so the failure lands:
`4o7e8aTycNWKJzMYQoT5XKDsENbyEuAYSCWb5j2yu88ge4imSichfJ3rhXkEUth7DgfRECg38oWFsrAze5DWnqeG`, err Custom 6012:
`Program log: AnchorError thrown in programs/tripwire/src/oracle.rs:82. Error Code: ProofBeforePurchase. Error Number: 6012. Error Message: Price update was published before the purchase.`
13,063 compute units. The full proof table with compute units for every step: docs/PROOF_TABLE.md
(`npx tsx scripts/capture_proofs.ts`, read-only).

## Not yet proven on devnet
- The Phantom/Solflare extension click path is not exercised by any automated run (Gate 3 signs headlessly).
- No position has been triggered on chain with Hermes evidence yet. Posting an older Hermes update IS proven
  (next section); the app never searches Hermes history for a wick.
  *Superseded (note added 2026-12-07):* a Hermes-evidenced trigger landed on 2026-12-06 (D106, README "Pyth
  integration"), and since D112 the keeper pass samples signed Hermes prices every 4 s for shields near their strike.

## Older Hermes update posted to devnet (2026-12-05, new Hermes key)
`RPC_URL=https://api.devnet.solana.com npx tsx scripts/verify_hermes_post.ts 1800`, real output:
```
1. Hermes: requested publish_time 1796444077 (1800s ago) -> got 1796444077, price 5707236129 e-8, conf 3303661
2. Posted in 2 transactions; last: https://solscan.io/tx/36kqQRWJhpkgDMgtt2m5Rcf9TPnCPsMwUC5v7EPgfjseF53qgvSUJiJPjM4iH253yzEYP6cpEZzQRDrmBtmUKuP2?cluster=devnet
3. Account 7MHgaHDh8NgAgRhTsFac4NJGR3qiQZ583i6N5ERC73Yz: owner = Pyth receiver: true, Full: true, feed matches: true, publish_time 1796444077 (1800s before this run; push feed now at 1796445621)
4. Simulated trigger_position on Gzt3oZzQtNQY1skrVsDP2UVogfhCYqa1NZhAoKST5yzd (publish_time inside its window: true): refused: NotTouched
5. Closed 2 account(s) in 1 tx; price account closed: true
```
`NotTouched` is checked after `oracle::read_in_window` (receiver owner, Full, feed id, confidence,
purchase_ts < publish_time <= expiry_ts), so the 30-minute-old account passed every evidence check.
Hermes `/v2/updates/price/<t>` also returned the exact requested publish_time for 3,600 s, 86,400 s,
604,800 s and 691,200 s back (fetched only, not posted).
- Sigma is the fixed fallback (Benchmarks 404). Phoenix: only a display-only mainnet mark is read (D90); no Phoenix
  position is read, so perp inputs stay MANUAL. (At the time of this run. Since D117, 2026-12-06, a wallet's
  Phoenix SOL position is read, see below.)

## Autopilot shield paid out: arm → auto_buy → trigger → claim (2026-12-04/05)
The shield bought by the Autopilot agent in section 9 (position `C3ccd8fSW2yQi2DSEWY1Bv6eKC5FtuW2mj9YUivK3HRp`,
24h Down, strike $60.55, payout 5 TEST USDC, owner "UI test wallet (project)") was touched and paid:

| Step | Signature | Decoded (scripts/show_tx.ts, err=null) |
|---|---|---|
| Trigger (keeper watcher, 2026-12-04 20:29:35 UTC, slot 529504065) | `pAqNmvJvH16JJRbFiDQWfosWMhoAFLC4XcZadSmtG7uV6JCWAdsKsJZ3EXNzHQNhZSFq1L1F68c3q5uH2xnqLQx` | PositionTriggered price 6048500000e-8 ($60.485 ≤ $60.55), publish_time 1796416171 inside purchase_ts 1796414672 … expiry_ts 1796496871 |
| Claim (`APP_URL=https://tripwire-devnet.vercel.app npx tsx scripts/ui_claim.ts`, the app Claim route, 2026-12-05 09:52:42 UTC, slot 529704569) | `pr9G41e2VMT9KGeBHL8W3Y1os5S9XdUuFPa7YQ5jdKzLjDqZTSMm3or8m32aK4bUMVtM67UpoYKp4QeG2xX7S3c` | PayoutClaimed 5000000 |

Checks afterwards: owner TEST USDC 998.623044 → 1003.623044 (+5.000000 exactly); proof explorer
`/api/positions/C3ccd8fS…` status Claimed, window inside ✓, touch ✓, confidence ✓; buy and trigger fee-paid by
"keeper wallet", claim signed by "UI test wallet (project)". The position stayed Triggered (unclaimed) from
2026-12-04 20:29 to 2026-12-05 09:52 UTC, because only the owner can claim. Owner and agent are project wallets,
not users.

## Upgrade 3 (2026-12-06, D110, asked for by the user: "solve all these issues")
- Changes: `buy_shield` and `auto_buy` accept only the SOL/USD push-feed account `7UVimffx…pjLiE`
  (`WrongPriceAccount`); strike buffer 0.5% + 0.02% per second of price age past 30 s; `upsert_market` refuses a
  new feed id on an existing market (`FeedIdImmutable`) and a lower `max_conf_bps` while `active_count > 0`
  (`ConfidenceTightenedWithOpenPositions`). No account layout changed. 77 Rust tests pass on it (4 new).
- `solana program deploy --buffer ~/keys/upgrade-buffer-3.json --upgrade-authority admin` (0.5 SOL lent by the keeper
  wallet for the buffer rent, returned after): signature
  `5p5vxMW7HQPxJC4zdHV6y2yDSnPWted9hR6Az6mMDJUZa2xCmsBrmVHHzpg2xL6YvmuExKiuCYLRY8DJnvYD6DS1`, slot 530153539. The CLI
  extended ProgramData to 492,200 bytes. Buffer closed.
- Binary sha256 `94de701c0f633e1c2c42db81890badbcf4910fb607ae73d1e9b031cc3fd5041a`, identical for the local build and
  `solana program dump` of the deployed program.
- Post-upgrade simulations against devnet (nothing sent): buy_shield with the push feed ok (30,990 CU); buy_shield
  with a non-receiver account refused by Anchor's owner check (`AccountOwnedByWrongProgram`; the named
  `WrongPriceAccount` case, a genuine price account at another address, is covered by the LiteSVM tests);
  upsert_market with another feed id refused `FeedIdImmutable`; max_conf_bps 100 -> 99 with 5 active shields refused
  `ConfidenceTightenedWithOpenPositions`; unchanged values ok (9,011 CU).

## Upgrade 4 (2026-12-06, D112, asked for by the user: "whatever u can solve, solve that")
- Adds `withdraw_fees` (admin; fee_token only, `InsufficientFees`) and `set_keeper` (admin). No account layout
  changed. 79 Rust tests pass on it (2 new).
- `solana program deploy --buffer ~/keys/upgrade-buffer-4.json --upgrade-authority admin` (0.6 SOL lent by the keeper
  wallet, 0.56 returned): signature
  `2ANDD84mjhmr5heK1MTrZkPyt8e2qQSHdGKG3BNH3kxDGgaNTJeopionazj1iZQeSTxcnWrDof3yvY4fhnh97ZuD`, slot 530175979.
  ProgramData extended to 504,888 bytes by the CLI. Buffer closed.
- Binary sha256 `b005c4ef582da7bb0b348e4bc9bd3ea8de2aaabf62c9ddd0a5d9cbfcb6d86c0d`, identical for the local build and
  `solana program dump`.
- Post-upgrade on devnet: `withdraw_fees` of 0.01 TEST USDC by the admin, sent:
  `3T5nKbwGtZnTD2E7yqWPxv3V1vqoi8R6e8AfGCryX5goHQBWEhmnprikyDmsz9TfkvXQNEYMymKCRF2G1nGKbpiH` (fee_token $0.310409 ->
  $0.300409; vault_token unchanged at $50,003.454077). Simulated: withdraw_fees by a non-admin refused `NotAdmin`,
  more than collected refused `InsufficientFees`; set_keeper by a non-admin refused `NotAdmin`; set_keeper to the
  current keeper ok (4,679 CU; not sent, the keeper key is unchanged).

## Upgrade authority moved to a 2-of-2 Squads multisig (D118, 2026-12-06)

`scripts/squads_upgrade_authority.ts` (Squads v4 `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`, SDK `@sqds/multisig` 2.1.4;
devnet creation fee read from the Squads ProgramConfig: 0 lamports).

| | |
|---|---|
| Multisig | `Epg3w2VMkidYi9Eoes2r3sDzJA6K5jkkDh67fkohK522` |
| Vault (index 0) = new upgrade authority | `HYGGjXybGx3XPJyq3rwKxLodFWkRbCHDApDYuu2QMb1H` |
| Members | `26veNMBPeh54dvbAgNajRfsMSv1ifQtZbp2oVDqCdqT8` (admin key), `8tQsMsjdk7tvY7PuJbkcgsZy3NdV6ZpkQ9SQXDDx1tQj` (author's Phantom); both held by the project author |
| Threshold / config authority / time lock | 2 / none / 0 |
| Create | https://solscan.io/tx/2S2HVceHFVasZTRL4Zp45CEB9fozakQWNb5g81H5Y1Ss1WymJ7o1GTKo1e8ZM3FyZwabpCcjWGcQn1XrD6hjLkzw?cluster=devnet |
| Transfer (BPF upgradeable loader SetAuthority, status Ok) | https://solscan.io/tx/5kPMQuhVBWjmhwSPexxGQZStPpTvEVHL22MUGSJ1gxEH91hfQ9w9v3iXHdrRzpQhagCf6AewqUHGwwA1yniQ6Ay4?cluster=devnet |

```
$ npx tsx scripts/squads_upgrade_authority.ts transfer --yes
on chain: threshold 2, members 26veNMBPeh54dvbAgNajRfsMSv1ifQtZbp2oVDqCdqT8, 8tQsMsjdk7tvY7PuJbkcgsZy3NdV6ZpkQ9SQXDDx1tQj, config authority 11111111111111111111111111111111, time lock 0
program authority now: HYGGjXybGx3XPJyq3rwKxLodFWkRbCHDApDYuu2QMb1H
$ solana program show TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif --url devnet | grep Authority
Authority: HYGGjXybGx3XPJyq3rwKxLodFWkRbCHDApDYuu2QMb1H
```
The program binary was not changed by this step (no upgrade).
