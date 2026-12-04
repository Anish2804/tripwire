# Tripwire: 2-minute demo script

Timing follows SPEC "DELIVERABLES". Record on devnet with the keeper running. Every number shown must be read
live from the screen, never typed into the narration in advance.

**0:00–0:15 Problem + tagline** (on screen: `/trade` header, SOL/USD price, DEVNET · TEST USDC pill)
> "A ten-second wick can liquidate a leveraged long even if price comes straight back. Tripwire is fixed-payout
> touch protection on Solana. It compensates a wick-out with fixed USDC. It does not stop liquidation on your
> perp venue."

**0:15–0:40 Faucet, then buy a Down shield, and read the ticket** (`/proof` faucet → `/trade`)
- Connect Phantom (devnet) and click "Get test funds": 0.02 devnet SOL and 1,000 TEST USDC.
- On /trade: Down, Sleep 8h, pick a strike from the ladder, payout 100.
- Read the ticket aloud as shown: "Protect against SOL touching $X before T. I pay Y now. If touched, I can claim
  100. If never touched, I lose Y. This does not stop liquidation."
- Click Buy, approve in the wallet, then open the Solscan link.
> "One transaction. The program prices it on chain from the live Pyth SOL/USD feed."

**0:40–1:00 The proof-before-purchase attack is refused (test 6)** (terminal, then `/proof` proof table)
- Terminal: `cargo test -p tripwire-tests --test refusals t06` → `ok`.
- /proof, row "refused attack: trigger_position": result `ProofBeforePurchase`, with the log line shown.
> "The classic attack: wait for a wick, then buy cheap protection and prove the old wick. Every position stores
> its purchase time, and a price published before it is refused. Here is that attack refused on devnet."

**1:00–1:30 A real trigger, then a claim with no oracle account** (`/proof` → proof explorer of a farm position)
- Open the farm row "trigger_position (touch farm)".
> "Recorded earlier today, by our keeper test wallet, from the real Pyth feed."
- Proof explorer: price, confidence, publish time inside the purchase-to-expiry window, all marked ✓.
- Point at the claim row: "Oracle accts 0".
> "Anyone can trigger, even with our keeper off. The claim reads no oracle at all: once triggered, the payout is
> fixed. One limit: in this build a wick is provable only if a Pyth push update, about every 31 seconds, lands
> inside it."

**1:30–1:50 Scenario table, Autopilot arm and revoke** (`/trade` scenario table → `/guard`)
- Scenario table with the MANUAL badge.
> "Perp inputs are typed by you. Scenario C: liquidation before the strike means the shield pays nothing."
- /guard: long, liquidation price, show "Estimated cost if triggered now", then click Arm (one wallet approval).
- Click the red Revoke button.
> "Autopilot buys one shield for you near your liquidation price. The approval is capped and the shield is
> always yours. Revoke goes straight from your wallet to Solana. It works even if our servers are offline."

**1:50–2:00 /proof and what's real / what's not** (`/proof` bottom)
> "The program, Pyth feed, permissionless trigger, tests and devnet signatures are real. TEST USDC, the admin-funded
> vault, fixed volatility and our test wallets are not. Unaudited. Tripwire."

Do not say: "prevents liquidation", "guaranteed", "users" (for farm or test-wallet activity), or any number that
is not on screen.
