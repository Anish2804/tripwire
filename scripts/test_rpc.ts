// RPC failover rules (scripts/lib/rpc.ts). No network: the base fetch is a stub that records which URL was called.
import assert from "assert";
import { PRIMARY_COOLDOWN_MS, failoverFetch, shouldFailOver } from "./lib/rpc";

(async () => {
  for (const s of [401, 403, 429, 500, 502, 503]) assert.equal(shouldFailOver(s), true, String(s));
  for (const s of [200, 400, 404]) assert.equal(shouldFailOver(s), false, String(s));

  let t = 1_000_000, calls: string[] = [], primary: number | "throw" = 200;
  const base = async (u: string) => {
    calls.push(u);
    if (u === "P" && primary === "throw") throw new Error("ECONNRESET");
    return new Response("{}", { status: u === "P" ? (primary as number) : 200 });
  };
  const { fetch: f, state } = failoverFetch("F", base, () => t);
  assert.equal((await f("P")).status, 200); assert.deepEqual(calls, ["P"], "healthy primary only");
  calls = []; primary = 429;
  assert.equal((await f("P")).status, 200); assert.deepEqual(calls, ["P", "F"], "429 -> same request to fallback");
  calls = []; primary = 200;
  await f("P"); assert.deepEqual(calls, ["F"], "primary skipped during cooldown");
  t += PRIMARY_COOLDOWN_MS; calls = [];
  await f("P"); assert.deepEqual(calls, ["P"], "primary retried after cooldown");
  calls = []; primary = "throw";
  assert.equal((await f("P")).status, 200); assert.deepEqual(calls, ["P", "F"], "network error -> fallback");
  calls = []; t += PRIMARY_COOLDOWN_MS; primary = 400;
  assert.equal((await f("P")).status, 400); assert.deepEqual(calls, ["P"], "a 400 is the caller's error, not an outage");
  assert.equal(state.failovers, 2); assert.equal(state.lastReason, "ECONNRESET");
  console.log("rpc failover OK: 401/403/429/5xx/network -> public devnet, 60 s cooldown, 400 passed through");
})();
