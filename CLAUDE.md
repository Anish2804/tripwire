# CLAUDE.md: Tripwire hard rules
Read SPEC.md (including its ADDENDUM) at the start of every task.
Goal: a finished, verifiable submission that ranks in the top 6 of the Solana "Perps and
Prediction Markets" hackathon. Judging: real product, working end-to-end demo, a reason to be
on Solana, execution quality.

RULES
1. NO mocks, stubbed transactions, fake quotes, fake signatures or fake test passes.
   Anything simulated must be labelled on screen and in the README.
2. NO floating-point money. Rust: u128 with checked arithmetic. TypeScript: bigint or decimal.js.
3. NEVER say Tripwire prevents liquidation. Always show: "Compensates a wick-out with fixed USDC;
   does not stop liquidation on your perp venue."
4. NEVER invent SDK methods, program IDs, feed IDs, package names or endpoints. Verify in the
   official docs or the installed source. Unsure = write [UNVERIFIED] and tell me.
5. Work phase by phase. After each phase run the real compiler and tests, paste the real output,
   commit, and STOP. Never continue with failing tests. Never weaken a test to pass.
6. OUT OF SCOPE: custom perp DEX, pm-AMM, LP shares, capped perps, fungible position tokens,
   AI/LLM features, a token, a database.
7. Secrets only in .env (gitignored). Never commit keys or seed phrases.
8. If one error is not solved after 2 attempts, stop, paste the full error output, and ask me.
9. UI: clean, high-contrast finance look. No neon, no fake charts, no fake volume, no fake data.
   Every program error mapped to plain English. Mobile friendly.
10. Keep the app runnable. Do not rewrite working code without a stated reason.
11. README may only state facts from commands that were actually run.
12. Repo lives in the Linux filesystem (~/tripwire), not /mnt/c.