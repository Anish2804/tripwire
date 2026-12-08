# Tripwire: 2-minute demo video plan

> **Recorded (2026-12-08).** The final cuts differ from this early plan: [demo video (3:34)](https://drive.google.com/file/d/1xfjMDROtHjneqQOc7jdFLupRDAGiuQaG/view),
> recorded from the live site only, and [technical walkthrough (4:19)](https://drive.google.com/file/d/1Umw2VkR-3vz7sV2IyVaT6QF93bYXOnS4/view),
> narrated over a 14-slide deck. Both recorded on Loom and edited (silences trimmed, stutters cut, captions).

Record on devnet with the keeper running, at 1440 × 900 (or 1280 × 720), browser zoom 100%, light theme. Every
number spoken must be on screen at that moment; read it off the screen and don't type it into the script in advance.

## Pre-recording checklist (15 minutes before)

- [ ] `curl -s https://tripwire-devnet.vercel.app/api/health` → `"ok":true`, keeper `active_on_chain`.
- [ ] Wallet (Phantom or Solflare) set to **Devnet**, holding at least 0.05 devnet SOL and 100 TEST USDC
      (`/proof` → Get test funds). Approve one throwaway action first so no first-run wallet popup appears on camera.
- [ ] Tabs open, in this order:
  1. `https://tripwire-devnet.vercel.app/`
  2. `/trade`
  3. `/proof` scrolled to the proof table (the "refused attack" row visible)
  4. `/positions/C3ccd8fSW2yQi2DSEWY1Bv6eKC5FtuW2mj9YUivK3HRp` (the shield that paid out)
  5. `/guard`
  6. `/proof#whats-real`
- [ ] Optional live trigger: 30–45 minutes before recording, buy the closest 1h strike. If SOL touches it before
      you record, show the Trigger button on `/positions` live and caption it "Live, relayed by keeper wallet".
      Otherwise use tab 4 ("recorded earlier").
- [ ] Notifications off, bookmarks bar hidden, wallet extension pinned.
- [ ] If a buy is refused because the price moved, keep recording: `/trade` fetches a new quote by itself. Press Buy again.

## Labels to use (exact words)

| On screen | Say / caption |
|---|---|
| Position `C3ccd8f…3HRp` (bought by Autopilot Dec 4, triggered Dec 4, claimed Dec 5) | "Recorded earlier, project test wallet" |
| Farm rows `G4qXWxF5…` | "keeper test wallet" (never "users") |
| Trigger button result | "relayed by keeper wallet" |
| `9f4qDyPt…` | "UI test wallet (project)" |
| Any TEST USDC amount | "test USDC" (no real value) |

Never say: "prevents liquidation", "guaranteed", "users" (for our own wallets), "mainnet", or any number not on
screen.

## Shot list and voice-over (about 260 words)

| Time | Screen and action | Caption | Voice-over |
|---|---|---|---|
| 0:00–0:12 | Tab 1 `/`: headline, then scroll to the live "Tonight's shields" table | DEVNET · TEST USDC, no real value | "A short wick can liquidate a leveraged long even when SOL comes straight back. Tripwire pays a fixed amount of USDC if SOL touches your level. It compensates the wick. It does not stop liquidation." |
| 0:12–0:42 | Tab 2 `/trade`: Drop → Sleep 8h → a strike → payout 100 → read the ticket → **Buy shield** → wallet approve → stepper reaches Confirmed → click the Solscan link | One Solana transaction | "I pick Drop, Sleep eight hours, and a strike near where my perp would be liquidated. The program prices it on chain from the Pyth feed. I pay this premium now. If SOL touches this strike before expiry, I claim one hundred. My maximum loss is the premium. Review, sign, send, confirmed: one Solana transaction." |
| 0:42–1:00 | Tab 3 `/proof`: point at the "refused attack: trigger_position" row and its `ProofBeforePurchase` log line | Refused on devnet | "The classic attack: wait for a wick, then buy protection and prove the old price. Every position stores its purchase time, and the program refuses any price published before it. Here is that attack, refused on devnet." |
| 1:00–1:27 | Tab 4 proof explorer: the timeline (publish time inside the window, green), then the Transactions list (buy, trigger, claim) | Recorded earlier, project test wallet | "This shield paid out. It was recorded earlier with our project test wallet. The timeline shows the Pyth price was published after the purchase and before expiry, and it touched the strike. Anyone can submit that proof, even with our keeper off. The claim reads no oracle at all." |
| 1:27–1:46 | Tab 5 `/guard`: Long, type a liquidation price, show "Estimated cost if triggered now", point at the red Revoke panel | Liquidation price typed by you (MANUAL) | "Autopilot buys one shield for you near the liquidation price you type in. It's a single capped approval that only the program can spend. Revoke goes straight from your wallet to Solana, and it works even if our servers are offline." |
| 1:46–2:00 | Tab 6 What's real / What's not | Devnet · unaudited | "What's real: the program, the Pyth feed, the permissionless trigger, seventy-nine Rust tests, and every signature you just saw. What's not: test USDC, an admin-funded vault, and fixed volatility. Unaudited. This is Tripwire." |

Word count of the voice-over column: 242 (about 2 minutes at 130 words a minute, leaving room for pauses).

## After recording

- Check each spoken number against the frame it was said over.
- Upload unlisted; put the link in `docs/SUBMISSION_DRAFT.md` (the placeholder `[VIDEO LINK]`).

## Second video: technical walkthrough (2-3 minutes)

Every top-5 Stocklana winner (Solana Foundation judging, same criteria as this hackathon) linked TWO videos: a pitch
and a technical walkthrough. Record this one as a screen recording of the repo and devnet; no slides needed.

| Time | Screen | Say |
|---|---|---|
| 0:00-0:25 | `programs/tripwire/src/lib.rs`, the instruction list | "One Anchor program, fifteen instructions. Buy, trigger, claim, expire, Autopilot, and admin. Money is u64/u128 with checked math, no floats." |
| 0:25-0:55 | `buy.rs`: strike buffer and price-account pin; `oracle.rs` | "A buy reads only the Pyth push-feed account, Full-verified, under 60 seconds old, with a buffer that widens as the price ages. That closes the stale-price arbitrage." |
| 0:55-1:20 | `trigger_position`: `publish_time > purchase_ts` | "A trigger proof must be published after purchase and before expiry. Anyone can submit it: the keeper is a convenience, not a trust assumption. Claim reads no oracle." |
| 1:20-1:45 | Terminal: `npm run verify` result, then `tests/fuzz.rs` | "Seventy-nine Rust tests run against the compiled program in LiteSVM, including 300 random sequences that check solvency after every step." |
| 1:45-2:15 | `scripts/lib/tick.ts`, then `/api/health` in the browser | "The keeper is a scheduled serverless pass: it rolls the strike ladder, triggers touches from the push feed, scans signed Hermes prices between passes to catch short wicks, and runs Autopilot." |
| 2:15-2:40 | `docs/PROOFS.md`: deployed sha256 equals the build | "Every program upgrade is listed with its signature and a sha256 that matches the code in this repo." |
