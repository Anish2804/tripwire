# Live devnet proof table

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
