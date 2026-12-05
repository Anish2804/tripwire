// p50/p95 response time of the /api routes against a running server. Sequential requests (no load test).
// Usage: node perf/api.mjs <baseUrl> <out.json>
// Routes that would broadcast a transaction are only called on a refusal path (see notes in the output).
import { writeFileSync } from "fs";

const [base, out] = process.argv.slice(2);
const FARM = "G4qXWxF5HSaAo5JErGnzkB4v6xbLF2KWixtB8zK3CuvG";
const UI = "9f4qDyPt8Eo5nWmzdkmBHd2rrhqoFjQL6iUqkwrpLgaj";
const CLAIMED = "C3ccd8fSW2yQi2DSEWY1Bv6eKC5FtuW2mj9YUivK3HRp";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]; };

// a buyable 24h series for the quote and buy routes
const m = await (await fetch(base + "/api/markets")).json();
let series = null;
for (const s of m.tiers.find((t) => t.tier === "24h").series) {
  const q = await (await fetch(`${base}/api/quote?series=${s.address}&payout=1000000`)).json();
  if (q.buyable) { series = s.address; break; }
}

const post = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const CASES = [
  ["GET /api/health", "/api/health", undefined, 20, 0],
  ["GET /api/markets", "/api/markets", undefined, 20, 0],
  ["GET /api/phoenix", "/api/phoenix", undefined, 20, 0],
  ["GET /api/quote", `/api/quote?series=${series}&payout=1000000`, undefined, 20, 0],
  ["GET /api/activity?part=ledger", "/api/activity?part=ledger", undefined, 20, 0],
  ["GET /api/activity?part=rows", "/api/activity?part=rows", undefined, 20, 0],
  ["GET /api/activity", "/api/activity", undefined, 20, 0],
  ["GET /api/positions?owner", `/api/positions?owner=${FARM}`, undefined, 20, 0],
  ["GET /api/positions/[pda]", `/api/positions/${CLAIMED}`, undefined, 20, 0],
  ["GET /api/guard?owner", `/api/guard?owner=${UI}`, undefined, 20, 0],
  ["GET /api/guard (estimate)", "/api/guard?side=long&liq_price=50000000&payout=5000000&max_total_cost=5000000", undefined, 20, 0],
  ["POST /api/tx/buy (build + simulate)", "/api/tx/buy", { wallet: UI, series, payout: "1000000", max_cost: "2000000" }, 10, 300],
  ["POST /api/tx/rule (build + simulate)", "/api/tx/rule", { wallet: UI, side: "long", liq_price: "50000000", payout: "5000000", max_total_cost: "5000000" }, 10, 300],
  ["POST /api/tx/claim (refusal: already claimed)", "/api/tx/claim", { wallet: UI, position: CLAIMED }, 10, 300],
  ["POST /api/faucet (refusal: already funded)", "/api/faucet", { wallet: FARM }, 10, 300],
  ["POST /api/feed/refresh", "/api/feed/refresh", {}, 10, 300],
  ["POST /api/hermes/update (refusal: already claimed)", "/api/hermes/update", { position: CLAIMED }, 5, 11_000],
];

const results = [];
for (const [name, path, body, n, gap] of CASES) {
  const ms = [], codes = {};
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    const r = await fetch(base + path, body === undefined ? undefined : post(body));
    await r.arrayBuffer();
    ms.push(performance.now() - t0);
    codes[r.status] = (codes[r.status] ?? 0) + 1;
    if (gap) await sleep(gap);
  }
  const row = { route: name, n, p50_ms: Math.round(pct(ms, 50)), p95_ms: Math.round(pct(ms, 95)), max_ms: Math.round(Math.max(...ms)), status: codes };
  results.push(row);
  console.log(JSON.stringify(row));
}
results.push({ route: "POST /api/tx/send", note: "not measured: it broadcasts a signed transaction; only real wallet use exercises it" });
writeFileSync(out, JSON.stringify({ series, results }, null, 1));
