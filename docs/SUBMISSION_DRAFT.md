# Submission: Tripwire

Track: Perps and Prediction Markets. This is the text submitted on hackathons.solana.com (2026-12-08). Every fact
is backed by a file, a test, a devnet signature or a live chain read in this repo. Numbers that grow (shields
bought, outside wallets) are stated as minimums or point to the live count, so they stay true during judging.

**Project name:** Tripwire

## Short description (280/280)

A wick can take your perp. Tripwire pays you back: pick a SOL level and expiry, pay once, and if a verified Pyth price touches it, claim a fixed USDC payout. Priced, collateralised and settled by a Solana program. Live on devnet. Compensates a wick-out; does not stop liquidation.

## Full description (Markdown, 4529/5000)

## A wick can take your perp. Tripwire pays you back.

**One-touch wick protection for SOL perp traders.** Pick a SOL/USD level and an expiry, pay a premium once. If a verified Pyth price touches that level before expiry, you claim a **fixed USDC payout**. Your worst case is known before you sign: the premium.

> Compensates a wick-out with fixed USDC; does not stop liquidation on your perp venue.

**▶ [Try it live](https://tripwire-devnet.vercel.app)** · [Proof explorer](https://tripwire-devnet.vercel.app/proof) · [Demo (3:34)](https://drive.google.com/file/d/1xfjMDROtHjneqQOc7jdFLupRDAGiuQaG/view) · [Technical walkthrough (4:19)](https://drive.google.com/file/d/1Umw2VkR-3vz7sV2IyVaT6QF93bYXOnS4/view) · [GitHub (MIT)](https://github.com/Anish2804/tripwire) · [Program on Solscan](https://solscan.io/account/TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif?cluster=devnet)

### At a glance
| | |
|---|---|
| Shields bought on devnet | **200+**, 90+ touched and paid out, the rest expired (live count on the site) |
| Rust tests against the compiled program | **79 passed, 0 failed** + 300 fuzz sequences |
| Pricing parity vs Python/scipy reference | **1,213 / 1,213** vectors, Rust and TypeScript |
| Cost of a buy | **1 transaction**, ~41,000 CU, 5,000-lamport fee |
| Outside wallets (not ours) | **10+** wallets bought **23+** shields on Dec 8 (live count from chain, each linked on /proof) |

*The other shields were bought by the project's own wallets (test wallets and a touch-farm bot), labelled on /proof.*

### The problem
A leveraged position only has to touch its liquidation level once. The price can be back a minute later; the position is not. A stop-loss sells at the bottom of the wick, and nobody watches the chart at 3 a.m. Nothing today pays you *because* the wick happened.

### The product
A new market design for the Perps & Prediction Markets track: **a prediction market on a single event, "SOL touches X before T", resolved on chain by an oracle**, built around a perp trader's real risk.
- **Drop** shields hedge a long, **Rise** shields hedge a short; 1h, 8h, 24h or 7d; 1 to 1,000 TEST USDC payout.
- **Autopilot:** read your Phoenix SOL position (or type your liquidation price), sign one rule plus a capped SPL approval, and the keeper buys a shield for you when SOL gets close. Non-custodial: the shield is always yours, and revoke is one transaction that works without our servers.
- **Proof explorer:** every position shows its oracle evidence, the time-window check and every signature.

### Why it has to be on Solana
- **The rules live in the program, not on our server.** An Anchor program (15 instructions) prices each shield with integer math (u128, no floats), locks the full payout in the vault before you sign, and caps the vault at 80% use.
- **The oracle is checked on chain.** Buys and triggers read a Full-verified Pyth `PriceUpdateV2` account (owner, feed id, confidence, publish time).
- **The classic attack is refused by design.** "Wait for a wick, then buy and prove it" fails with `ProofBeforePurchase`; we sent that attack to devnet, and the refusal is on /proof.
- **Nobody has to trust us to get paid.** Triggering is permissionless until expiry + 1 h, and claiming reads no oracle account, so an outage cannot block a payout.
- **Cheap enough for small protection:** one transaction, about 41,000 compute units, 5,000-lamport fee.

### Execution
- 79 Rust tests in LiteSVM against the real compiled program, including every refusal path and a fuzz test (300 random sequences × 40 steps) that checks solvency invariants after every step. GitHub CI runs them on every push and is green on the submitted commit.
- `npm run verify` reproduces everything with no keys, funds or RPC. The deployed program matches the repo build (hash check in PROOFS.md).
- Keeper with no always-on server: a once-a-minute scheduled pass, with a 4-second wick scan near strikes. If it stops, anyone can still trigger.
- 4 solvency checks read live from chain on the site, all holding.

### Honest limits
Devnet with TEST USDC (no value); admin-funded vault; volatility is a fixed 80% default, not measured; upgrades need a 2-of-2 Squads multisig, but both keys are the author's; not audited. Pays on a Pyth touch, not on your venue's liquidation (basis risk; for Phoenix, the strike is converted with a 0.3% buffer, which narrows the gap but cannot close it).

### Built during the hackathon
From scratch, Dec 2–8, 2026, by one developer: program, tests, keeper, app and docs. MIT licensed.

---

## Tweet (one line)

Tripwire: a fixed USDC payout if SOL wicks to your level. Priced and settled by a Solana program against Pyth,
live on devnet. Compensates the wick; doesn't stop liquidation. https://tripwire-devnet.vercel.app

## User numbers

The live counter (home page and /proof, D121) read 0 outside wallets on 2026-12-08 09:11 UTC and **10 outside
wallets with 23 shields** on 2026-12-08 11:04 UTC (D123). The 10 wallets first appeared between 10:23 and 10:54 UTC,
each funded by the site's faucet; the author confirmed they belong to 10 different people (friends sent the link).
Only the counter's live number is quoted, as a minimum ("10+"), since it can grow during judging.
