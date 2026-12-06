// Regression check for the wallet-bridge render loop (found 2026-12-06): with the wallet runtime loaded, the page
// must go quiet (little CPU), make no Solana RPC calls while idle, and a navbar click must navigate.
// Loads the runtime the way a returning user does (localStorage "walletName"); no wallet extension is present.
// Usage: node perf/wallet_loop.mjs <baseUrl>
import { chromium } from "playwright";
const base = process.argv[2] ?? "http://127.0.0.1:3000";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
await ctx.addInitScript(() => { try { localStorage.setItem("walletName", JSON.stringify("Phantom")); } catch {} });
const page = await ctx.newPage();
let rpc = 0; page.on("request", (r) => { if (r.url().includes("solana.com")) rpc++; });
const cdp = await ctx.newCDPSession(page);
await cdp.send("Performance.enable");
const busy = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value;
let fail = 0;
for (const route of ["/proof", "/trade"]) {
  await page.goto(base + route, { waitUntil: "load" });
  await page.waitForTimeout(4000); // idle callback loads the wallet runtime
  const loaded = await page.evaluate(() => [...document.scripts].length);
  rpc = 0; const t0 = await busy();
  await page.waitForTimeout(5000);
  const cpu = (await busy()) - t0;
  const c0 = Date.now();
  const target = route === "/proof" ? "/positions" : "/guard";
  await page.locator(`header nav a[href="${target}"]`).click({ timeout: 5000 }).catch((e) => console.log("click error", e.message.split("\n")[0]));
  const nav = await page.waitForURL("**" + target, { timeout: 8000 }).then(() => Date.now() - c0).catch(() => null);
  const ok = cpu < 1.0 && rpc === 0 && nav !== null;
  if (!ok) fail++;
  console.log(JSON.stringify({ route, cpu_busy_s_in_5s: +cpu.toFixed(2), solana_rpc_requests_in_5s: rpc, nav_click_ms: nav, scripts: loaded, ok }));
}
await browser.close();
console.log(fail ? `FAIL (${fail})` : "PASS");
process.exit(fail ? 1 : 0);
