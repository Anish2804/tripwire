# Runbook: Dec 8–15, 2026 (judging window)

Devnet only. Everything here uses public keys from `deployments/devnet.json`. Key files stay outside the repo; their
paths are in `.env` (never commit or paste them).

**Deadlines:** submit target Tue 8 Dec 18:00 IST. Hard close Tue 8 Dec 4:00 pm ET = Wed 9 Dec 02:30 IST. Feature
freeze: Mon 7 Dec 12:00.

## What runs where

| Part | Where | Needed for |
|---|---|---|
| App + API | Vercel, auto-deploys `main` → https://tripwire-devnet.vercel.app | everything a judge sees |
| Keeper | one Node process (`npm run keeper`) on the builder's WSL laptop | new 1h ladders, feed refresh when stale, touch watcher, farm, expiries, Autopilot, measured σ (D101) |
| Program | devnet `TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif` | — (no redeploys) |

Without the keeper the app still buys (it refreshes a stale price itself), triggers (relay route) and claims. What
stops: new 1h series (the 1h ladder lapses within an hour), Autopilot, automatic triggers and expiries.
**If the laptop sleeps or WSL shuts down, the keeper stops.** Keep Windows awake (power settings: never sleep on
AC power) and keep the WSL terminal open.

## Daily check (about 5 minutes)

1. `curl -s https://tripwire-devnet.vercel.app/api/health` → expect HTTP 200 and `"ok":true`,
   `"keeper":{"status":"active_on_chain"…}`. On a 503, the `problems` list says why.
2. Keeper heartbeat on the laptop: `curl -s localhost:8787/health`. `updated_at` should be under 10 s old;
   `last_error` should not repeat every loop.
3. Balances: run `solana balance <address> --url devnet` for the keeper and faucet, and
   `spl-token balance TESTpCnDEY4EvNj9XfvPeKpn2iWNgywrQPwmAM4UeiF --owner <address> --url devnet` for TEST USDC.
4. Vault and ladder: `curl -s https://tripwire-devnet.vercel.app/api/markets`. Check `vault.locked` against
   `vault.balance`, `breaker.state` (`LIVE`), and that every tier (1h, 8h, 24h, 7d) has series with a future
   `expiry_ts`.
5. Open `/trade` on a phone: LIVE DATA badge, a strike selected, a cost shown.

## Thresholds and actions

Burn rates were measured on 2026-12-05 from balances on chain (`getSignaturesForAddress` + `postBalances`):

| Item | Now (2026-12-05 18:30 UTC) | Burn | Act when | Action |
|---|---|---|---|---|
| Keeper SOL `13Bfg1Sx…UThYG` | 6.55 SOL | 0.27 SOL/day (last 3 h) | < 2 SOL | top up 3 SOL |
| Faucet SOL `2jBUoPYa…73A6E` | 4.71 SOL | 0.43 SOL/day (last 14 h, heavy testing); each drip 0.02 SOL | < 1 SOL | top up 3 SOL |
| Faucet TEST USDC | 986,000 | 1,000 per drip | < 50,000 | mint 500,000 |
| Farm SOL `G4qXWxF5…K3CuvG` | 1.46 SOL | 0.03 SOL/day | < 0.3 SOL | top up 1 SOL |
| Vault utilisation | 0.06% (32 of 49,984 TEST USDC locked) | — | > 50% (premiums start rising) | `fund_vault` (admin), or wait for expiries |
| Push feed age | ~20–30 s | — | `STALE_ORACLE` for more than 2 min with the keeper up | check keeper logs (`feed` module); the app also refreshes on its own |
| 1h ladder | rolled by the keeper about hourly | — | `/trade` shows "No live 1h series" for more than 10 min | restart the keeper |

**Top up SOL** (from a funded devnet wallet you control; the admin wallet holds 1.23 SOL):
```
solana transfer <recipient> 3 --url devnet --keypair <path to a funded keypair> --allow-unfunded-recipient
```
If you need more devnet SOL: `solana airdrop 2 <address> --url devnet` (rate-limited) or the web faucet at
faucet.solana.com [UNVERIFIED: current limits].

**Mint TEST USDC to the faucet** (the mint authority is the admin keypair, `scripts/seed_devnet.ts`):
```
spl-token mint TESTpCnDEY4EvNj9XfvPeKpn2iWNgywrQPwmAM4UeiF 500000 --mint-authority <admin keypair path> \
  --recipient-owner 2jBUoPYaqbcqZM9CJFFXtBBMxJQnv3JD18f5Zon73A6E --url devnet
```

**Keeper settings and state** (`.env`, gitignored):
- `ADMIN_KEYPAIR_PATH` set → the σ job writes measured volatility on chain with `upsert_market` (at most hourly,
  only on a change of 1 point or more). Unset → it only measures; `curl -s localhost:8787/health` shows `sigma`.
- `keeper/state/price_samples.jsonl` holds the last 25 h of price samples (one a minute) so a restart does not reset
  the 6 h warm-up. Deleting it restarts the warm-up.
- `WATCHER_SKIP_OWNERS` (normally unset) makes the push-feed watcher leave those wallets alone; only
  `scripts/hermes_trigger_proof.ts` uses it (D106). Restart without it afterwards.

**Restart the keeper** (from `~/tripwire`; it re-reads chain state on start, so a restart is safe at any time):
```
ps -eo pid,args | grep "[k]eeper/index.ts"        # find it; kill <pid> if it is stuck
nohup npm run keeper >> keeper/logs/keeper.out 2>&1 &
curl -s localhost:8787/health                     # heartbeat within ~10 s
```

## Failure → what to do

| Symptom | Likely cause | Do |
|---|---|---|
| `/api/health` 503, `not_keeping_up` | keeper stopped, or the laptop slept | restart the keeper; wake the laptop |
| `/trade` SNAPSHOT DATA | the devnet RPC is unreachable from Vercel | wait; check https://status.solana.com [UNVERIFIED: covers devnet]. Buying re-enables by itself when reads work. |
| "rate-limiting requests right now" messages | RPC 429s (Helius free-tier limits, or the public RPC if `RPC_URL` was reverted) | wait; check `RPC_URL` in Vercel and `.env` is the Helius **devnet** URL (`https://devnet.helius-rpc.com/?api-key=…`; the mainnet URL is refused: genesis check). Fallback: set it back to `https://api.devnet.solana.com` and redeploy |
| Faucet: "out of devnet SOL / TEST USDC" | faucet drained | top up (above) |
| `STALE_ORACLE` that does not clear | Pyth devnet pusher stalled and our refresh failing (Hermes 429 → 5-minute back-off) | wait 5 minutes; check the keeper's `feed` log lines |
| Vercel build failed | a bad push | revert the commit on `main` (Vercel redeploys); never push untested code after the freeze |
| A judge reports a stuck buy | — | ask for the transaction signature; open it on Solscan (devnet); `/positions?owner=<their wallet>` |

## What is safe to change after Tue 8 Dec 12:00 IST

- **Safe:** frontend text and layout in `app/` (Vercel redeploys in about 90 s), keeper restarts and top-ups,
  Vercel env vars such as `RPC_URL`, docs. Run `npm run verify` before every push and check `/api/health` after
  the deploy.
- **Not safe:** anything that needs a program change or redeploy (`programs/`, the IDL, account layouts,
  instruction data), and changes to the transaction builders the submitted demo used. Don't do these during
  judging. The deployed binary's sha256 is recorded in `docs/PROOFS.md`.
- **Never:** commit `.env` or key files, or move to mainnet.

## Uptime monitoring (set up by hand)

Suggestion: a free external monitor such as UptimeRobot or Better Stack [UNVERIFIED: current free-plan limits and
intervals], with two monitors:
1. **App:** HTTP GET `https://tripwire-devnet.vercel.app/`, expect 200, every 5 minutes.
2. **Health:** HTTP GET `https://tripwire-devnet.vercel.app/api/health`, expect 200 (it returns 503 when the keeper
   is not keeping up or buying is closed), or a keyword check for `"ok":true`, every 5 minutes, with alerts to
   your email or phone.

`/api/health` reads devnet through a 30 s server cache (per server instance). Every 5 minutes is fine; don't go
below 1 minute (shared public RPC).
