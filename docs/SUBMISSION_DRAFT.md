# Submission draft: Tripwire

Track: Perps and Prediction Markets. Every fact below is backed by a file, a test or a devnet signature in this
repo.

**Links:** live app https://tripwire-devnet.vercel.app · repo https://github.com/Anish2804/tripwire · demo video (3:34) https://drive.google.com/file/d/1xfjMDROtHjneqQOc7jdFLupRDAGiuQaG/view · technical video (4:19) https://drive.google.com/file/d/1Umw2VkR-3vz7sV2IyVaT6QF93bYXOnS4/view · program on Solscan https://solscan.io/account/TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif?cluster=devnet

## Name and tagline

**Tripwire.** Wick protection for SOL perp traders: a fixed USDC payout if SOL/USD touches your level.

## Problem

A leveraged perp position can be liquidated by a short wick, even when the price recovers a minute later. A
stop-loss fills at the bottom of the wick, and nothing pays out when the wick happens.

## What it does

Tripwire sells one-touch protection on SOL/USD. A trader picks a direction (Drop hedges a long, Rise hedges a
short), an expiry (1 hour, 8 hours, 24 hours, 7 days), a strike from a ladder, and a payout of 1 to 1,000 TEST USDC (devnet).
They pay a premium now. If a verified Pyth SOL/USD price published after the purchase and before expiry touches
the strike, anyone can submit that proof, and the trader claims the fixed payout. Maximum loss is the premium.
It compensates a wick-out with fixed USDC; it does not stop liquidation on the perp venue.

Autopilot (optional): the trader types their perp's liquidation price (or reads it from their Phoenix SOL position) and signs one rule plus a capped SPL
approval. When SOL nears that price, the keeper buys one shield for them, paid from the approval and owned by
them. Revoke is one transaction from the wallet and works without our servers.

## How it works on Solana

- An Anchor program (15 instructions) prices each shield on chain with integer math (u128, 1e6 fixed point):
  driftless one-touch probability `2·Φ(−x)`, a utilisation multiplier, and an 80% vault cap. It locks the full
  payout in the vault.
- Buys and triggers read a Full-verified Pyth `PriceUpdateV2` account. The program checks the owner, feed id,
  confidence and publish time.
- Every position stores its purchase time, so the "wait for a wick, then buy and prove it" attack is refused
  (`ProofBeforePurchase`, refused on devnet, in the proof table).
- `trigger_position` is permissionless until expiry + 1 hour. `claim_payout` reads no oracle account.
- A buy is one transaction: 5,000 lamports network fee and about 41,000 compute units, measured on devnet.

## What's real (verifiable)

- Program `TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif` on devnet. The proof table has 13 real signatures, from
  create_series through buy, a refused attack, trigger, claim, expire, Autopilot arm, auto_buy and revoke.
- 79 Rust tests (LiteSVM, against the compiled program), including the refusal tests and 300 random fuzz
  sequences with the invariants checked after every step, plus 13 TypeScript test scripts.
  `npm run verify` needs no keys, funds or RPC.
- Pricing matches a Python/scipy reference on all 1,213 vectors, in Rust and TypeScript.
- Fresh-wallet end-to-end runs through the live app: 6 of 7 runs completed faucet → buy → trigger → claim on
  2026-12-05 (docs/E2E_REPORT.md).
- A live app with a proof explorer for every position: the oracle evidence, the window check and the signatures.

## What's not real

TEST USDC on devnet (no value); the vault is admin-funded; volatility is a fixed 80% default set by the admin (not measured; one admin key; program upgrades need a 2-of-2 Squads multisig whose two keys are both held by the author); triggers in the proof
table come from our keeper test wallet and project test wallet, not independent users; not audited. It pays on a
Pyth SOL/USD touch, not on a venue's liquidation event (basis risk; for Phoenix positions the app converts
Phoenix's own liquidation price into a Pyth strike with a 0.3% buffer, which reduces the gap but cannot remove it). Protection bought close to the level is
expensive.

## Built during the hackathon

Everything in the repo was built from scratch between Dec 2 and Dec 8, 2026: the program, tests, keeper, app and
docs. The mandate idea behind Autopilot follows the builder's earlier EVM project, MandateGuard; no code was reused.
One developer. MIT licensed.

---

## Short version (≤ 500 characters)

Tripwire: wick protection for SOL perp traders. Pick a SOL/USD level and expiry, pay a premium, and if a verified
Pyth price touches the level before expiry, claim a fixed USDC payout. Max loss = premium. An Anchor program prices
it with integer math, checks Pyth on chain, refuses proofs published before purchase, and lets anyone trigger.
Claims read no oracle. 79 Rust tests + fuzz, live devnet app. Compensates a wick-out; does not stop liquidation.

## Tweet (one line)

Tripwire: a fixed USDC payout if SOL wicks to your level. Priced and settled by a Solana program against Pyth,
live on devnet. Compensates the wick; doesn't stop liquidation. https://tripwire-devnet.vercel.app
