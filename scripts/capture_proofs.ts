// Records the live devnet proof table (SPEC "TESTS AND PROOF" live proof, Phase 7): for each canonical signature,
// read the transaction from devnet and record slot, time, result, the Tripwire instruction, compute units, signer
// label, decoded events and how many Pyth-receiver-owned accounts it touched (claims must touch zero).
// Writes app/data/proofs.json (shown on /proof) and the README table between the PROOF TABLE markers.
// Read-only: sends nothing. Usage: npx tsx scripts/capture_proofs.ts
import { readFileSync, writeFileSync } from "fs";
import { Connection, PublicKey } from "@solana/web3.js";
import * as c from "./lib/client";
import { errorName } from "./lib/chain";

const dep = JSON.parse(readFileSync("deployments/devnet.json", "utf8"));
const LABELS: Record<string, string> = {
  [dep.admin]: "admin", [dep.keeper]: "keeper wallet", [dep.farm_keeper_test_wallet]: "keeper test wallet",
  [dep.faucet]: "faucet", [dep.ui_test_wallet]: "UI test wallet (project)",
};

// One canonical signature per required action (all recorded earlier in docs/PROOFS.md and deployments/devnet.json).
const ROWS: { step: string; signature: string; expect: "ok" | string; note: string }[] = [
  { step: "create_series", signature: dep.series[0].signature, expect: "ok", note: "seed ladder: 1h Drop 0.6%" },
  { step: "buy_shield", signature: dep.first_buy.signature, expect: "ok", note: "first live buy, 24h Drop 5%, priced on the Pyth push feed" },
  { step: "refused attack: trigger_position", signature: dep.attack_tx.signature, expect: "ProofBeforePurchase", note: "retroactive proof: price update published before the purchase (SPEC test 6)" },
  { step: "trigger_position (touch farm)", signature: "2gwnBrKi4nu2LLhQ2bBBZDfbqnvt17pQnLLkTG8HUhP1zVeLkijP9AwtPHLv69LuTajxgdzNWeVoPxDz3Sr7yyms", expect: "ok", note: "real SOL/USD touch of a farm shield, sent by the keeper" },
  { step: "claim_payout (touch farm)", signature: "5Qjf7NtGC9UdezzxuxtNjNdgMJtZtzKPYrRozNHKRjsZDeLik4GNX5AHKsDXhc3MB1sQUU3yzQa4CBFsffhjU5mZ", expect: "ok", note: "claim of the farm shield above" },
  { step: "trigger_position (app Trigger route, keeper off)", signature: "27K4adZuRyxre8G7JDZvDiXG7qQQFAi8NSjLZ1XjpqZPNwQBGJWUjsbGWLryxaNCdZHSZHECt8rPzV3MFcY961ow", expect: "ok", note: "Gate 3: POST /api/hermes/update with the keeper process stopped" },
  { step: "claim_payout (app Claim button flow)", signature: "67iBobmYCF94qsPuXr9GghQM11dFvc5osPqWxXtQeFgPnFiwGkcJoRo6hiJUkwGhpXqYecxsLSgUAq8EEHixQDd8", expect: "ok", note: "Gate 3: built by /api/tx/claim, signed like a wallet" },
  { step: "expire_position", signature: "3cnyP2txwHWSD1guihnoE3qXedJdH2962V8YZvbZGQHgnQJC5Btn5c9qj4BTSuL3hRXC66Aa82f94rNWCfTFrpxg", expect: "ok", note: "untouched farm shield after expiry + 1 h grace" },
  { step: "create_or_update_rule + ApproveChecked", signature: dep.autopilot_demo.arm_signature, expect: "ok", note: "Autopilot arm (one transaction)" },
  { step: "auto_buy", signature: dep.autopilot_demo.auto_buy_signature, expect: "ok", note: "keeper agent buys for the rule owner; owner = rule owner" },
  { step: "revoke_rule + SPL Revoke", signature: dep.autopilot_demo.revoke_signature, expect: "ok", note: "sent straight to the public devnet RPC" },
  { step: "trigger_position (Autopilot shield)", signature: dep.autopilot_demo.trigger_signature, expect: "ok", note: "the auto_buy shield above: real SOL/USD touch, sent by the keeper" },
  { step: "claim_payout (Autopilot shield)", signature: dep.autopilot_demo.claim_signature, expect: "ok", note: "rule owner claims via the app Claim route: arm, auto_buy, trigger, claim all on chain" },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) { try { return await f(); } catch (e) { if (i >= 5) throw e; await sleep(1_500 * (i + 1)); } }
}

(async () => {
  const conn = new Connection("https://api.devnet.solana.com", "confirmed");
  if ((await conn.getGenesisHash()) !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") throw new Error("not devnet");
  const pid = c.PROGRAM_ID.toBase58();
  const out = [];
  for (const r of ROWS) {
    const t = await retry(async () => {
      const x = await conn.getTransaction(r.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      if (!x) throw new Error(`transaction ${r.signature} not found`);
      return x;
    });
    const logs = t.meta?.logMessages ?? [];
    const keys = [...t.transaction.message.staticAccountKeys, ...(t.meta?.loadedAddresses?.writable ?? []), ...(t.meta?.loadedAddresses?.readonly ?? [])].map((k) => new PublicKey(k));
    const infos = await retry(() => conn.getMultipleAccountsInfo(keys, "confirmed"));
    const oracleAccounts = keys.filter((k, i) => k.equals(c.SOL_USD_PUSH_FEED) || infos[i]?.owner.equals(c.PYTH_RECEIVER_ID)).length;
    const tripwireCu = logs.map((l) => l.match(new RegExp(`^Program ${pid} consumed (\\d+) of`))).filter(Boolean).reduce((a, m) => a + Number(m![1]), 0);
    // Tripwire instruction names, from the "Program log: Instruction: X" line that follows each Tripwire invoke
    const ixNames: string[] = [];
    logs.forEach((l, i) => { if (l.startsWith(`Program ${pid} invoke`) && logs[i + 1]?.startsWith("Program log: Instruction: ")) ixNames.push(logs[i + 1].slice(26)); });
    const err = errorName(logs);
    const result = t.meta?.err ? `refused: ${err ?? JSON.stringify(t.meta.err)}` : "ok";
    if ((r.expect === "ok") !== !t.meta?.err || (r.expect !== "ok" && err !== r.expect)) throw new Error(`${r.step}: expected ${r.expect}, got ${result}`);
    const feePayer = t.transaction.message.staticAccountKeys[0].toBase58();
    const events = c.decodeEvents(logs).map((e) => ({ name: e.name, data: JSON.parse(JSON.stringify(e.data, (_, v) => (typeof v === "bigint" ? v.toString() : v?.toBase58 ? v.toBase58() : v))) }));
    out.push({
      step: r.step, note: r.note, signature: r.signature, explorer: c.solscanTx(r.signature), slot: t.slot,
      block_time: t.blockTime, result, instructions: ixNames, tripwire_compute_units: tripwireCu,
      total_compute_units: t.meta?.computeUnitsConsumed ?? null, signer: feePayer, signer_label: LABELS[feePayer] ?? "other wallet",
      oracle_accounts: oracleAccounts, events: events.map((e) => e.name),
      error_log: t.meta?.err ? logs.filter((l) => l.includes("Error") || l.includes("failed")) : undefined,
    });
    console.log(`${r.step.padEnd(48)} ${result.padEnd(30)} CU ${String(tripwireCu).padStart(6)}  oracle accts ${oracleAccounts}  ${LABELS[feePayer] ?? feePayer}`);
    await sleep(400);
  }
  const claims = out.filter((r) => r.instructions.includes("ClaimPayout"));
  if (claims.some((r) => r.oracle_accounts !== 0)) throw new Error("a claim touched an oracle account");
  const res = { captured_at: new Date().toISOString(), cluster: "devnet", program: pid, rpc: "api.devnet.solana.com", rows: out };
  writeFileSync("app/data/proofs.json", JSON.stringify(res, null, 1) + "\n");

  const day = (s: number | null | undefined) => (s ? new Date(s * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC" : "-");
  const md = [
    `Captured ${res.captured_at} by \`npx tsx scripts/capture_proofs.ts\` (reads each transaction from devnet). CU = compute units used by the Tripwire program.`,
    "",
    "| Step | Result | CU | Signed by | Signature | When |",
    "|---|---|---:|---|---|---|",
    ...out.map((r) => `| ${r.step} | ${r.result} | ${r.tripwire_compute_units} | ${r.signer_label} | [${r.signature.slice(0, 10)}…](${r.explorer}) | ${day(r.block_time)} |`),
    "",
    `Pyth accounts touched by each of the ${claims.length} claims: ${claims.map((r) => r.oracle_accounts).join(", ")}. Refused attack log: \`${out.find((r) => r.result.startsWith("refused"))!.error_log!.find((l) => l.includes("Error Code"))}\``,
  ].join("\n");
  const readme = "README.md";
  try {
    const s = readFileSync(readme, "utf8");
    const a = s.indexOf("<!-- PROOF TABLE START -->"), b = s.indexOf("<!-- PROOF TABLE END -->");
    if (a >= 0 && b > a) writeFileSync(readme, s.slice(0, a) + "<!-- PROOF TABLE START -->\n" + md + "\n" + s.slice(b));
  } catch { /* README not written yet */ }
  writeFileSync("docs/PROOF_TABLE.md", "# Live devnet proof table\n\n" + md + "\n");
  console.log(`wrote app/data/proofs.json and docs/PROOF_TABLE.md (${out.length} rows)`);
})().catch((e) => { console.error(e); process.exit(1); });
