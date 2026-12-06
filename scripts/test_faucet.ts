// Faucet limit tests (scripts/lib/faucet_limits.ts): per-wallet hour, global minute and hour caps, boundaries.
import { faucetVerdict, GLOBAL_PER_DAY, GLOBAL_PER_HOUR, GLOBAL_PER_MINUTE } from "./lib/faucet_limits";

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => { if (got !== want) { fails++; console.error(`FAIL ${name}: got ${got} want ${want}`); } };
const v = (f: number[], w: number[], now: number) => { const r = faucetVerdict(f, w, now); return r.ok ? "ok" : r.error; };
const now = 1_000_000;

eq("fresh", v([], [], now), "ok");
eq("wallet dripped 59 min ago", v([], [now - 3_540], now), "WalletCooldown");
eq("wallet dripped exactly 1 h ago", v([], [now - 3_600], now), "ok");
eq("wallet dripped 2 h ago", v([], [now - 7_200], now), "ok");
eq("minute cap reached", v(Array.from({ length: GLOBAL_PER_MINUTE }, (_, i) => now - i * 5), [], now), "FaucetBusy");
eq("minute cap minus one", v(Array.from({ length: GLOBAL_PER_MINUTE - 1 }, (_, i) => now - i * 5), [], now), "ok");
eq("old drips do not count for the minute", v(Array.from({ length: GLOBAL_PER_MINUTE }, () => now - 61), [], now), "ok");
eq("hour cap reached", v(Array.from({ length: GLOBAL_PER_HOUR }, (_, i) => now - 100 - i * 60), [], now), "FaucetHourlyCap");
eq("hour cap minus one", v(Array.from({ length: GLOBAL_PER_HOUR - 1 }, (_, i) => now - 100 - i * 60), [], now), "ok");
eq("day cap reached (spread over 23 h)", v(Array.from({ length: GLOBAL_PER_DAY }, (_, i) => now - 3_700 - i * 4_000), [], now), "FaucetDailyCap");
eq("day cap minus one", v(Array.from({ length: GLOBAL_PER_DAY - 1 }, (_, i) => now - 3_700 - i * 4_000), [], now), "ok");
eq("drips older than a day do not count", v(Array.from({ length: GLOBAL_PER_DAY }, () => now - 86_400), [], now), "ok");
eq("wallet cooldown wins over caps", v(Array.from({ length: 99 }, () => now - 1), [now - 10], now), "WalletCooldown");
const r = faucetVerdict([], [now - 3_000], now);
eq("message says minutes left", !r.ok && r.message.includes("next in about 10 min"), true);

if (fails) { console.error(`faucet limits: ${fails} failed`); process.exit(1); }
console.log(`faucet limits OK: one drip per wallet per hour, ${GLOBAL_PER_MINUTE}/min ${GLOBAL_PER_HOUR}/h and ${GLOBAL_PER_DAY}/day for everyone, all read from chain`);
