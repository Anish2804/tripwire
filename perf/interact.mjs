// Browser-side baseline with Playwright (Chromium, 1440x900, no throttling):
//  1. /trade interactions: click a strike -> quote shown; click an expiry chip -> strike list repainted;
//     click the wallet button -> wallet picker visible. Long tasks (> 50 ms) during load and interactions.
//  2. Idle (every route): open, settle 5 s, then 60 s idle: CPU busy time (CDP TaskDuration), JS heap,
//     and every request made during those 60 s, grouped (app /api, Solana RPC, other).
// Usage: node perf/interact.mjs <baseUrl> <runs> <out.json>
import { chromium } from "playwright";
import { writeFileSync } from "fs";

const [base, runsArg, out] = process.argv.slice(2);
const RUNS = Number(runsArg ?? 3);
const ROUTES = ["/", "/trade", "/positions", "/positions/C3ccd8fSW2yQi2DSEWY1Bv6eKC5FtuW2mj9YUivK3HRp", "/guard", "/proof"];
const browser = await chromium.launch();
const res = { interactions: [], idle: [] };

const longTaskInit = () => {
  window.__lt = [];
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }).observe({ type: "longtask", buffered: true });
};

// time from a click until a condition holds, measured inside the page (click dispatch -> next frame after condition)
async function timeUntil(page, clickSel, condFn, condArg) {
  await page.evaluate(() => { window.__t0 = 0; });
  const handle = page.locator(clickSel).first();
  await handle.evaluate((el) => el.addEventListener("click", () => { window.__t0 = performance.now(); }, { once: true, capture: true }));
  await handle.click();
  await page.waitForFunction(condFn, condArg, { timeout: 30_000, polling: "raf" });
  return page.evaluate(() => Math.round(performance.now() - window.__t0));
}

for (let run = 1; run <= RUNS; run++) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(longTaskInit);
  await page.goto(base + "/trade", { waitUntil: "networkidle" });
  await page.waitForSelector("text=/Strike \\(cost shown|Strike · distance/", { timeout: 30_000 });
  const loadLong = await page.evaluate(() => window.__lt.slice());
  await page.evaluate(() => { window.__lt.length = 0; });

  // 1a. pick the 24h tier (local state) -> strike list repaint
  const tierMs = await timeUntil(page, "button:has-text('24h')", () => [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "24h" && b.className.includes("bg-ink")));
  // 1b. pick a strike -> "You pay" or a refusal box (one /api/quote request)
  // (UI Phase 2 markup: strike rail of radio buttons; wait for the default strike's quote, then pick another one and
  //  time until its quote replaces the first; the older list markup is still matched for the baseline commit)
  const strikeSel = '[aria-labelledby="strike-l"] button[aria-checked="false"]:not([disabled]), li button, ul button';
  await page.waitForSelector(strikeSel);
  await page.waitForFunction(() => /Total now|You pay|cannot be (sold|bought)/.test(document.body.innerText), null, { timeout: 15_000 }).catch(() => {});
  const before = await page.evaluate(() => document.querySelector("dl")?.innerText ?? "");
  const strikeMs = await timeUntil(page, strikeSel, (b) => { const t = document.querySelector("dl")?.innerText ?? ""; return (t !== "" && t !== b) || /cannot be (sold|bought)/.test(document.body.innerText); }, before);
  // 1c. wallet button -> picker visible
  const walletMs = await timeUntil(page, "button:has-text('Select Wallet'), button:has-text('Connect wallet')", () => !!document.querySelector(".wallet-adapter-modal, .wallet-adapter-modal-wrapper"));
  const interLong = await page.evaluate(() => window.__lt.slice());
  res.interactions.push({ run, tier_click_to_paint_ms: tierMs, strike_click_to_quote_ms: strikeMs, wallet_click_to_modal_ms: walletMs,
    long_tasks_load: loadLong, long_tasks_interactions: interLong });
  console.log(JSON.stringify(res.interactions.at(-1)));
  await ctx.close();
}

// 2. idle
for (const route of ROUTES) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(base + route, { waitUntil: "load" });
  await page.waitForTimeout(5_000);
  const reqs = [];
  page.on("request", (r) => reqs.push(r.url()));
  const metric = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const a = await metric();
  await page.waitForTimeout(60_000);
  const b = await metric();
  const groups = {};
  for (const u of reqs) {
    const k = u.startsWith(base + "/api/") ? "app " + new URL(u).pathname + (new URL(u).search.includes("part=") ? new URL(u).search : "")
      : /solana|rpc|helius/i.test(u) ? "solana rpc " + new URL(u).host : "other " + new URL(u).host;
    groups[k] = (groups[k] ?? 0) + 1;
  }
  const row = { route, cpu_busy_pct: Number(((b.TaskDuration - a.TaskDuration) / 60 * 100).toFixed(2)),
    js_heap_mb: Number((b.JSHeapUsedSize / 1048576).toFixed(1)), dom_nodes: b.Nodes, requests_per_min: reqs.length, by_target: groups };
  res.idle.push(row);
  console.log(JSON.stringify(row));
  await ctx.close();
}
await browser.close();
writeFileSync(out, JSON.stringify(res, null, 1));
