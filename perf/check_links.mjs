// Link check: every link in README.md and docs/*.md, and every link rendered on the app's pages (after data loads).
//  - relative file links must exist in the repo;
//  - http(s) links must answer 2xx/3xx to GET (redirects followed);
//  - Solscan often refuses automated fetches, so each Solscan devnet link is ALSO checked at its source: the
//    transaction signature or account must exist on devnet (getSignatureStatuses / getAccountInfo).
// Usage: node perf/check_links.mjs <appBase> [rpcUrl]   (from the repo root)
import { chromium } from "playwright";
import { existsSync, readFileSync, readdirSync } from "fs";
import { dirname, join, resolve } from "path";

const [base = "https://tripwire-devnet.vercel.app", rpc = "https://api.devnet.solana.com"] = process.argv.slice(2);
const FARM = "G4qXWxF5HSaAo5JErGnzkB4v6xbLF2KWixtB8zK3CuvG";
const PAGES = [["/", 2500], ["/trade", 6000], [`/positions?owner=${FARM}`, 8000], ["/positions/C3ccd8fSW2yQi2DSEWY1Bv6eKC5FtuW2mj9YUivK3HRp", 7000], ["/guard", 3000], ["/proof", 12000]];
const links = new Map(); // url -> Set(source)
const add = (u, src) => { if (!links.has(u)) links.set(u, new Set()); links.get(u).add(src); };
const fileProblems = [];

// 1. markdown files
const mdFiles = ["README.md", ...readdirSync("docs").filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];
for (const f of mdFiles) {
  // code spans and fenced blocks hold commands, templates and API bases, not links to click: skip them
  const text = readFileSync(f, "utf8").replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const u = m[1];
    if (/^https?:\/\//.test(u)) add(u, f);
    else if (!u.startsWith("#") && !u.startsWith("mailto:")) {
      const p = resolve(dirname(f), u.split("#")[0]);
      if (!existsSync(p)) fileProblems.push(`${f}: relative link ${u} -> missing file`);
    }
  }
  for (const m of text.matchAll(/(?<![(\[])\bhttps?:\/\/[^\s)`>\]|*,]+/g)) add(m[0].replace(/[.:;]+$/, ""), f);
}

// 2. rendered app pages
const b = await chromium.launch();
for (const [route, wait] of PAGES) {
  const page = await (await b.newContext()).newPage();
  await page.goto(base + route, { waitUntil: "load" });
  await page.waitForTimeout(wait);
  for (const h of await page.$$eval("a[href]", (as) => as.map((a) => a.href))) add(h.split("#")[0], `app ${route}`);
  await page.context().close();
}
await b.close();

// 3. check
// public devnet RPC rate-limits: batch (256 signatures / 100 accounts per call) and retry on 429
async function rpcCall(method, params) {
  for (let i = 0; i < 6; i++) {
    const j = await (await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
    if (!j.error) return j.result;
    await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
  }
  throw new Error(`${method}: RPC kept refusing (rate limit)`);
}
const solRe = /solscan\.io\/(tx|account)\/([1-9A-HJ-NP-Za-km-z]+)\?cluster=devnet/;
const onchainOf = new Map();
{
  const all = [...links.keys()].map((u) => u.match(solRe)).filter(Boolean);
  const sigs = [...new Set(all.filter((m) => m[1] === "tx").map((m) => m[2]))];
  const accs = [...new Set(all.filter((m) => m[1] === "account").map((m) => m[2]))];
  for (let i = 0; i < sigs.length; i += 200) {
    const part = sigs.slice(i, i + 200);
    const r = await rpcCall("getSignatureStatuses", [part, { searchTransactionHistory: true }]);
    part.forEach((sg, k) => onchainOf.set(sg, !!r.value[k]));
  }
  for (let i = 0; i < accs.length; i += 100) {
    const part = accs.slice(i, i + 100);
    const r = await rpcCall("getMultipleAccounts", [part, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]);
    part.forEach((a, k) => onchainOf.set(a, !!r.value[k]));
  }
}
const results = [];
const urls = [...links.keys()].filter((u) => /^https?:/.test(u));
async function check(u) {
  let status = 0, note = "";
  try {
    const r = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(20_000), headers: { "user-agent": "Mozilla/5.0 (link check)" } });
    status = r.status;
  } catch (e) { note = String(e.cause?.code ?? e.name); }
  const sol = u.match(solRe);
  const onchain = sol ? onchainOf.get(sol[2]) ?? false : null;
  // Solscan answers 200 with its app shell for any id, so a Solscan link passes only if its target exists on devnet
  const ok = sol ? onchain === true : status >= 200 && status < 400;
  results.push({ u, status, note, onchain, ok, from: [...links.get(u)].slice(0, 2).join(", ") });
}
for (let i = 0; i < urls.length; i += 4) { await Promise.all(urls.slice(i, i + 4).map(check)); await new Promise((r) => setTimeout(r, 400)); }

const bad = results.filter((r) => !r.ok);
const solBlocked = results.filter((r) => r.ok && r.onchain === true && !(r.status >= 200 && r.status < 400)).length;
console.log(`checked ${results.length} URLs and ${mdFiles.length} markdown files; ${bad.length + fileProblems.length} problems`);
console.log(`Solscan devnet links: ${results.filter((r) => r.onchain !== null).length}, target found on devnet: ${results.filter((r) => r.onchain === true).length} (of those, Solscan refused the automated fetch: ${solBlocked})`);
for (const p of fileProblems) console.log("PROBLEM", p);
for (const r of bad) console.log("PROBLEM", r.status || r.note, r.onchain === null ? "" : `onchain=${r.onchain}`, r.u, "<-", r.from);
process.exit(bad.length + fileProblems.length ? 1 : 0);
