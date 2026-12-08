# Fresh-wallet end-to-end runs (2026-12-05)

`scripts/judge_e2e.ts` plays a first-time judge. It makes a brand-new keypair and goes through the **live app's own
HTTP routes**, the ones the buttons call, signing where Phantom or Solflare would (`signTransaction` on the
server-built transaction):

faucet → buy (the closest buyable 1h Drop and Rise strikes, 5 TEST USDC payout each, with /trade's 2% max-cost
allowance) → wait for SOL to touch → trigger (the Trigger button's relay, `POST /api/hermes/update`) → claim
(build, sign, send) → proof explorer.

Every step is timed; over 30 s is flagged. Waiting for SOL to touch a strike is market time, not a step. The keeper
watches every position, so if it triggered first, the run records "keeper watcher" instead of the relay. Raw log:
[docs/e2e/judge_e2e.jsonl](e2e/judge_e2e.jsonl). Command:
`APP_URL=https://tripwire-devnet.vercel.app npx tsx scripts/judge_e2e.ts 120 <label>`.

The wallets these runs created are the project's own. Since 2026-12-08 they are listed in
`deployments/devnet.json` (`e2e_test_wallets`, 11 wallets including the Hermes-trigger run), labelled
"E2E test wallet (project)" in the app and never counted as outside wallets (D121).

## Summary

| Runs | Deploy | Result | Step times | Flagged |
|---|---|---|---|---|
| run1–run3 (started 17:44–17:47 UTC) | faucet and buys before D97; the touch came at 18:18, so trigger and claims ran after it | **3 of 3 PASS** | faucet 40–41 s, buys 38–42 s, trigger relay 1.6 s, claims 1.8–11.4 s | every faucet and buy over 30 s |
| fixed-run1–4 (18:02–18:21 UTC) | after D97 | **3 of 4 PASS** | faucet 2.0–2.2 s, buys 1.5–19.2 s, claims 1.8 s | fixed-run3 failed (below); one buy of fixed-run1 failed |

**Found and fixed:** in run1–run3 the faucet and every buy took about 40 s, all of it in `/api/tx/send` waiting on
a websocket confirmation from Vercel's serverless functions (local: 1.3 s). Fixed by polling over HTTP (D97). After
the fix the same steps took about 2–4 s.

**Failures after the fix, not hidden:**
- Two buy builds hit the public devnet RPC's `429 Too Many Requests` (fixed-run1 Up, fixed-run3 Down). Six runs
  plus the keeper were sharing the public RPC at the time. The error text is now plain English (D98). The lasting
  fix is a dedicated RPC URL (RUNBOOK).
- Two Rise buys were refused with `SlippageExceeded` ("the price moved and the shield now costs more than your
  maximum"). The buy route refreshes a feed older than 30 s before it simulates, so the price can move between the
  quote and the build. Nothing was sent. `/trade` now fetches a new quote by itself after this refusal (D98).
- fixed-run3 ended with no position (both buys failed as above), so it never reached trigger or claim.

**Not covered:** the browser-wallet UI itself (extension popups, the connect dialog, mobile wallet browsers) can't
be automated here. See "By hand" below. The Trigger relay landed the trigger in run3 (1.6 s). In the other five
passing runs the keeper's watcher triggered first, which is the normal path when the keeper is up.

## By hand (browser wallet steps a script can't do)

1. Desktop Chrome with Phantom (Devnet): connect → `/proof` Get test funds → `/trade` Buy → the stepper reaches
   Confirmed → Solscan link → `/positions` shows the shield.
2. The same with Solflare (Devnet).
3. With the wallet set to **mainnet**: note the warning it shows when signing (the README marks this [UNVERIFIED]).
4. Mobile: Phantom's in-app browser on a phone → `/trade` Buy (the sticky bar) and `/positions` Claim.
5. An incognito window with no wallet: the landing page, `/trade` (Connect wallet to buy), and the proof explorer.
6. `/guard`: Arm, then Revoke with the same wallet; both reach Confirmed.

## Runs

### run1: PASS

Wallet `GFEM4UbDBHkf16fPvcwEZSWYFbqr6io48ZzdJPetNL8b` (new keypair) · started 2026-12-05T17:44:22Z

| Step | Time | Signature |
|---|---|---|
| faucet (0.02 SOL + 1,000 TEST USDC) | 40.4 s **(>30 s)** | [3PUJUgtx2P…](https://solscan.io/tx/3PUJUgtx2Pf4UU9EFMwGnFgeCG3mnPFh7dPkoCbzcw1cPPBBvxyaB9r1LDEphp5UjcKkcGuE5AwJo3f7kkZG4uA8?cluster=devnet) |
| buy 1h Down $56.600000 (0.71% away) | 38.4 s **(>30 s)** | [4nxyK7sGMn…](https://solscan.io/tx/4nxyK7sGMnaDWHk2BeP7eXkgJyTQbSVmEaGCiQ7jr2Yh7tL5SQk8L92d7w53Jc3mymje1V6f4DQ23oqihwUTb69y?cluster=devnet) |
| buy 1h Up $57.510000 (0.88% away) | 42 s **(>30 s)** | [4MUb67wqy8…](https://solscan.io/tx/4MUb67wqy8tBC4Ftsui9edPNjdmzes45zTs1ZYG4wgJ4AuqEc2cgTqC4iupDZrctWa19wFR2DLq2riWbPLp2gsfQ?cluster=devnet) |
| trigger (keeper watcher, before the script pressed Trigger) | – | [4m4wTbFK2c…](https://solscan.io/tx/4m4wTbFK2cfQSrSEbwMMkKipAiSagZ9EAA1QVDiee4Bb6QPLfopT8fzMM4cx73D74vLRKNYQj3DjMy9JWAQd3pff?cluster=devnet) (fee payer: keeper wallet) |
| claim (build, sign, send) | 1.9 s | [3y34BFNVcC…](https://solscan.io/tx/3y34BFNVcCdTnwh6muCJj5c1rX2nBcubLsTgk3GQBF1MFVf9CGPKHmmKbiLaM6DaYpbRrprSLAtCMmS87Xpy1pXy?cluster=devnet) |

SOL touched the strike 1942 s after the wait began (market time, not a step). Position [`ArTqQtUT…`](https://tripwire-devnet.vercel.app/positions/ArTqQtUTjX5JjX8YtU39ogwcaanCYvGjvLLMVFcWfdLJ): window inside = True, touch holds = True.

### run2: PASS

Wallet `FmAoz6VJehJecohLgHCVUQqbnoVxnXgcu233t4oYbNaw` (new keypair) · started 2026-12-05T17:45:32Z

| Step | Time | Signature |
|---|---|---|
| faucet (0.02 SOL + 1,000 TEST USDC) | 41.2 s **(>30 s)** | [2eVdtARkT3…](https://solscan.io/tx/2eVdtARkT3t8tuQQr1k8SiNpZgDv9cRt2SEmYbfH9DgYzzUTyBvi4VeLLLr3U1Z2HY4Beeugps3FTLp5iT8yRzdu?cluster=devnet) |
| buy 1h Down $56.600000 (0.94% away) | 40.5 s **(>30 s)** | [2xZAhEvUy6…](https://solscan.io/tx/2xZAhEvUy6h9BXoExDdaTQLMAyaNSftS7LxAQnjFQhXhLpe6PAWLKStBLY1QKSbQkN2FsRUMThqKmfM6pjkhkTB2?cluster=devnet) |
| buy 1h Up $57.510000 (0.65% away) | 40.3 s **(>30 s)** | [2z9DwLF1Z7…](https://solscan.io/tx/2z9DwLF1Z7Jmd6GZMzLLAj4Zj8AKXdCdrUw7CWQBNvidZKji4qfhai1U3sroDsLoExG6rFtH3XaujTA8Uo3AfXzX?cluster=devnet) |
| trigger (keeper watcher, before the script pressed Trigger) | – | [3PfE54tUwZ…](https://solscan.io/tx/3PfE54tUwZXTioE1HpwsqJNymXAgMoDXWAPEZ39nm9ocwfoLx7kPASFnZogMvUB2Uzdg6Q77Aui6hj1ATPXqsFTY?cluster=devnet) (fee payer: keeper wallet) |
| claim (build, sign, send) | 1.8 s | [zcroW38TTH…](https://solscan.io/tx/zcroW38TTHzbXLFqn449pAR8srAQuc8usxGh5s1eQSCEMEoSyhZ2WSQxkap9Tkvicko5yWaJGYVwWxkvYFBhmJP?cluster=devnet) |

SOL touched the strike 1900 s after the wait began (market time, not a step). Position [`DyVGwXUZ…`](https://tripwire-devnet.vercel.app/positions/DyVGwXUZkXimD141PSAa8XvHSFF4CeJBWUBqvS7FmzNZ): window inside = True, touch holds = True.

### run3: PASS

Wallet `3gv3NbdZ867fvMjxYfTNbVstQNtQRrzUGp1ZfkD1uZp6` (new keypair) · started 2026-12-05T17:46:42Z

| Step | Time | Signature |
|---|---|---|
| faucet (0.02 SOL + 1,000 TEST USDC) | 40.7 s **(>30 s)** | [5u4k8MHNsh…](https://solscan.io/tx/5u4k8MHNshVvYMYYjBFmsShiUk8abLFaA37k1PPcHXgni3UZnUB7ZRifmK5oyYaUTyVsHpfkVM5ruh3uACU1Qdhv?cluster=devnet) |
| buy 1h Down $56.600000 (1.17% away) | 39.5 s **(>30 s)** | [uiG3s3y4it…](https://solscan.io/tx/uiG3s3y4itYXafEorXXzE8M8iYQAC6UnAWxM764xBHd8he7g8FyQPCEtRKTNxCTf7hJpNETVen1YJ4FmVVGyFkb?cluster=devnet) |
| trigger (Trigger button relay, keeper wallet pays) | 1.6 s | [44DP5LaFjh…](https://solscan.io/tx/44DP5LaFjhPGecHUQdFak8oUEyJxxNRDzQXzaatW8xXvrSvd7idYMfARGmCtiqNbidS3cNsBUf44Nm7uPQJA5wDh?cluster=devnet) (fee payer: keeper wallet) |
| claim (build, sign, send) | 11.4 s | [9x4QjFHnR7…](https://solscan.io/tx/9x4QjFHnR7fNP8BBnGZ8QDmz6f7u36EstAaQ21UBdYueh9VqPodJkyUogDfgJwvKLeCoeZsTfgcpvfD5zqEahhS?cluster=devnet) |

SOL touched the strike 1844 s after the wait began (market time, not a step). Position [`EMDAVsiZ…`](https://tripwire-devnet.vercel.app/positions/EMDAVsiZqMenoXHdhVXKkignnbMdk7LE7kkLsbcvU98L): window inside = True, touch holds = True.

### fixed-run1: PASS

Wallet `66K3xB7LK8ZLJxFAjqYAZaEP6zLGw8WvQBWydVqaRgKe` (new keypair) · started 2026-12-05T18:02:03Z

| Step | Time | Signature |
|---|---|---|
| faucet (0.02 SOL + 1,000 TEST USDC) | 2 s | [44zbQrmpuS…](https://solscan.io/tx/44zbQrmpuSaSCPWs5xKmFB55RJ4372H7Dn83pDMpoFeB88gBhyh6nozeJXy1GQt2WWcnsN6mGRwDJPdMsNusGqh3?cluster=devnet) |
| buy 1h Down $56.370000 (0.83% away) | 3.3 s | [2V7EmVxnLg…](https://solscan.io/tx/2V7EmVxnLgjLZ5XgvYNX1SQyhUXn3CsVVSL7pNZkmfyUUg5xXkk8n6LEjQR7DpRms7NcUibu4zx76frs2oiSdvpd?cluster=devnet) |
| buy 1h Up $57.280000 (0.77% away) | 11.1 s **FAILED** (502 Could not build the transaction: 429 Too Many Requests:  {"jsonrpc":"2.0","error":{"code": 429, "message":) | – |
| trigger (keeper watcher, before the script pressed Trigger) | – | [2eUVC4no6D…](https://solscan.io/tx/2eUVC4no6DJ4Lp74Au73FHspwEygEQDD7dQj3HPjhqmArrs3QdQvacin4xAWmrNC9HuMhTDa8xihqY15DkTcMusD?cluster=devnet) (fee payer: keeper wallet) |
| claim (build, sign, send) | 1.8 s | [MfaNxXnx7x…](https://solscan.io/tx/MfaNxXnx7xGojkxkA8KxsL1u1B7KzKVF7W3WiHEUHTywZYhutRsSc8Ddsmbw3ubHrfwFVGTGL4PaXvzfuTiWPGm?cluster=devnet) |

SOL touched the strike 1763 s after the wait began (market time, not a step). Position [`7PSFZXX5…`](https://tripwire-devnet.vercel.app/positions/7PSFZXX5t51XL1K8upijD1qmt5vBc1GMbQETX9vGzZFU): window inside = True, touch holds = True.

### fixed-run2: PASS

Wallet `BcUmTV1Z5XiYa2WhYxLDKF9aFLYCrJq9TTVfo49wCF35` (new keypair) · started 2026-12-05T18:03:13Z

| Step | Time | Signature |
|---|---|---|
| faucet (0.02 SOL + 1,000 TEST USDC) | 2.2 s | [5PTRmVk4iX…](https://solscan.io/tx/5PTRmVk4iXr5xpKBiB2hUh8hWFgaPWXnwVKGGCiLA6ozcGj8XsFY4V52JnTpbNyA8mtWemfcutCPnw5zaPBz5DXX?cluster=devnet) |
| buy 1h Down $56.370000 (0.73% away) | 4.2 s | [3ktiA1kYX2…](https://solscan.io/tx/3ktiA1kYX23FuTBvvepJF1JCT815JYJhwABrV6im6GbxuLuQ6eJuDrKtYXHbDAEHgR4MrTotvFhYZpzsc7GMehus?cluster=devnet) |
| buy 1h Up $57.280000 (0.87% away) | 19.2 s | [2i34R3akAL…](https://solscan.io/tx/2i34R3akALqgcUeGr6tnzLjTvHXoDzxdHrH93svVHj6LYUBHWfz9XGjddWrF21rudWDBLUar8ZPAbstT4EggbUnc?cluster=devnet) |
| trigger (keeper watcher, before the script pressed Trigger) | – | [5MzdWs94ad…](https://solscan.io/tx/5MzdWs94adv75UckV2JtoV1PVCuA9s9jMECoMU3Y7hgnyrsg2KHCMtc9S8HbS6RtSXT66mMDvnGZPS4GrbwPSoj1?cluster=devnet) (fee payer: keeper wallet) |
| claim (build, sign, send) | 1.8 s | [5veYQZTv3G…](https://solscan.io/tx/5veYQZTv3GaZ33sDNeQBmfVPHR2TmjnQqbqyTQ4c1LjJmY4V3bJ4VQexr7Zojfh33iw64UiM7KMwUGGLbC4XriTx?cluster=devnet) |

SOL touched the strike 1687 s after the wait began (market time, not a step). Position [`3fF7SxvK…`](https://tripwire-devnet.vercel.app/positions/3fF7SxvK7JNckphrk5wr39FzQDNzAEbdCsAGfcPRvsFN): window inside = True, touch holds = True.

### fixed-run3: FAILED

Wallet `6jfasSsmK65HRXCPjVFz4W1aKBPDpdeqdHzWp6bPkrdP` (new keypair) · started 2026-12-05T18:04:22Z

| Step | Time | Signature |
|---|---|---|
| faucet (0.02 SOL + 1,000 TEST USDC) | 2.1 s | [3tiEbW6q23…](https://solscan.io/tx/3tiEbW6q232xNy3huYrAnUccYrpNip1QnD7aC6aU3atpXFzno1NYapPBMr48wcq8Jt7u2i8quHvGp4b2D4eCXush?cluster=devnet) |
| buy 1h Down $56.370000 (0.73% away) | 8.2 s **FAILED** (502 Could not build the transaction: failed to get info about account kgRrjx4HBfZ1rU8pLoGZVfma7Yj9VnWDEMq69K6T) | – |
| buy 1h Up $57.280000 (0.87% away) | 17.6 s **FAILED** (409 The price moved and the shield now costs more than your maximum. Refresh the quote.) | – |

Run ended: E2E ERROR — Error: no buy succeeded

### fixed-run4: PASS

Wallet `8vmMH2fjeQj3y3rYWyf3j9MfaG6i17dmtbT5kZ85dgai` (new keypair) · started 2026-12-05T18:20:42Z

| Step | Time | Signature |
|---|---|---|
| faucet (0.02 SOL + 1,000 TEST USDC) | 2.1 s | [QCZjQKpNuK…](https://solscan.io/tx/QCZjQKpNuKwpJBjnWAgQhidghXSCiGxrThyQqf3U7KtDrcjqVVysnrRWD8qk9hR5DP5EtABU2EdaF2KJDAgbtJY?cluster=devnet) |
| buy 1h Down $56.370000 (0.75% away) | 1.5 s | [37zZqy4vU1…](https://solscan.io/tx/37zZqy4vU1fpBjuVoBDsC7K81QPDXaHsNBXYKZXMYL3ijXkLyewHNy7sCYuvBTb69jqLxdfbaesVAQ2GcPUW9rdB?cluster=devnet) |
| buy 1h Up $57.280000 (0.85% away) | 8.6 s **FAILED** (409 The price moved and the shield now costs more than your maximum. Refresh the quote.) | – |
| trigger (keeper watcher, before the script pressed Trigger) | – | [JTBFm3iRt5…](https://solscan.io/tx/JTBFm3iRt5vfgjMfnZKH5wowtdHaG55XsSuStqJKKjWye3ee2sAt3jvkiT1qWNYURDqQ7guYfF2ggwy3skyuyd3?cluster=devnet) (fee payer: keeper wallet) |
| claim (build, sign, send) | 1.8 s | [4yfg4p8y8T…](https://solscan.io/tx/4yfg4p8y8TTccCsautszKfNLhteNb33KuicYZw8ekKAQGvQXUrFoCD4365E9fUqQFs5sumvezfsTJKCWuVjrdjd2?cluster=devnet) |

SOL touched the strike 653 s after the wait began (market time, not a step). Position [`FoH3X75H…`](https://tripwire-devnet.vercel.app/positions/FoH3X75HeTnpJF9o1dSuk2sew63k1Mkf5v8ktuD3vu81): window inside = True, touch holds = True.

### 2026-12-06: Hermes-evidenced trigger (scripts/hermes_trigger_proof.ts, live app)
Wallet 2CSiMfTQrPt8ygstPghk8dKtiJ7FepRYTLZorJeMV3Qa (keeper watcher told to skip it). Faucet 64tfPN7B…; custom
8h strikes created on demand ($58.63 Drop, $59.22 Rise) and bought (4.185 and 4.177 TEST USDC for 5 TEST USDC
payout). After 783 s the push feed showed $59.2495. The first Hermes attempt failed with ComputationalBudgetExceeded
(fixed, D106); the retry with the Hermes update for publish_time 1796543911 landed:
ZU92epaZ38QDVQzATBGF2mjeJepxHUmLiFRaPos7su187sDVB75sJjYenMmukWAtknWpn3MS35Xn4HZp5SEsgHg. Claim through the app:
2ZBdq4TzNE9jMhcPfqD4c57S5XUNJhV4YcSwMHeMDFR1u5Qb6SjAzzoyz56iSmoozqgeYTBnmYFZQLLDFFQnHHxe (status Claimed).
Raw log: docs/e2e/hermes_trigger.jsonl.

### 2026-12-06: new wallet on the live site (scripts/judge_e2e.ts)
Wallet 2Rd18XhDTjsJAW6zkG51h5Coe5GkhBCjsccpzDoDNvJr: faucet 2.2 s, buys 1.6 s and 2.2 s, triggered by the keeper
watcher, claim 2.9 s (664CZF7oGzUUADaSumkrtJSqfbTQ4jhaaXugufM9ogFdXrCA2fMUcedqWGfKDbNkNh3JSdfU5SQyYnvvJQhKBBRz),
5 TEST USDC paid. The script stopped once on a laptop network error ("fetch failed") before the claim, which was
then done by hand; the script now retries network errors (D105).

### 2026-12-07: new wallet on the live site, final check (scripts/judge_e2e.ts 45 audit-dec7)
Wallet 13g3nWpRZ6t2h9W2FcKkMUuMxAGHLf8GjV3mZpkWDmRz (new keypair, started 05:05:07 UTC): faucet 2.6 s
([5tevVEMs…](https://solscan.io/tx/5tevVEMsobsbJxijMJL59MzCKChrw5JafFNiwSSvf5zEagM7s1F5Mk5TmPPc1c7mz8J5dvjd9LjSybWrnDkbd2fn?cluster=devnet)),
buy 1h Drop $61.24 (0.67% away) 2.3 s ([5z7og92A…](https://solscan.io/tx/5z7og92A3gjnYVTZCS1e7pJdpfsa89Z2adWfFZ3eU3avmgwVYY7M4tz4wwXw5fHDJVwZDt3tx3ZfE22h4LSgxGPG?cluster=devnet)),
buy 1h Rise $61.98 (0.53% away) 2.7 s ([4EdpJCMT…](https://solscan.io/tx/4EdpJCMT56wWHfnb2c36WJrmc2LxaiPcruAD1M53pi7Gjv2Ycyzo4stUYZQ9JaeDweRYc3eHDHeHuZJ9VCSnV8RL?cluster=devnet)).
SOL touched after about 400 s of market time; the Trigger button relay landed in 1.5 s
([3hXeUoda…](https://solscan.io/tx/3hXeUodaYnxZ316ZM1VCpjrVSWZsbnVRbTPM2bHag7Y7g3jR8zddJmuS5AmrNPLh4c93dNx48xqTw2KNvwtHDiRR?cluster=devnet))
and the claim in 1.9 s ([3thJmdmk…](https://solscan.io/tx/3thJmdmkoFd6a1c4gynFLGZWStUmsdr8WwmGyLN9PWaS5DN2FtjwkJnySGRRC5xSLv1t9pBChrAmBRDnj2tkQUkF?cluster=devnet)).
**E2E PASS.** Raw log appended to docs/e2e/judge_e2e.jsonl.
