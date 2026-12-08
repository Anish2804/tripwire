// Live-site audit: for every route, console errors/warnings, failed or 4xx/5xx requests, page errors,
// axe accessibility violations, and the full visible text (written to <outDir>/<name>.txt for reading).
// Usage: node perf/audit_live.mjs <baseUrl> <outDir>
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, writeFileSync } from "fs";

const [base = "https://tripwire-devnet.vercel.app", outDir = "audit"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const FARM = "G4qXWxF5HSaAo5JErGnzkB4v6xbLF2KWixtB8zK3CuvG";
const ROUTES = [
  ["home", "/", 4000], ["trade", "/trade", 8000], ["positions-empty", "/positions", 5000],
  ["positions-farm", `/positions?owner=${FARM}`, 9000],
  ["position-proof", "/positions/C3ccd8fSW2yQi2DSEWY1Bv6eKC5FtuW2mj9YUivK3HRp", 8000],
  ["guard", "/guard", 5000], ["proof", "/proof", 12000], ["notfound", "/this-page-does-not-exist", 2000],
  ["bad-position", "/positions/notarealaddress", 5000],
];
const b = await chromium.launch();
const summary = [];
for (const [name, route, wait] of ROUTES) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  const con = [], bad = [], perr = [];
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) con.push(`${m.type()}: ${m.text().slice(0, 300)}`); });
  page.on("pageerror", (e) => perr.push(String(e).slice(0, 300)));
  page.on("requestfailed", (r) => bad.push(`FAILED ${r.url().slice(0, 160)} ${r.failure()?.errorText}`));
  page.on("response", (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(0, 160)}`); });
  const t0 = Date.now();
  const resp = await page.goto(base + route, { waitUntil: "load" });
  const loadMs = Date.now() - t0;
  await page.waitForTimeout(wait);
  const text = await page.evaluate(() => document.body.innerText);
  const title = await page.title();
  const desc = await page.evaluate(() => document.querySelector('meta[name="description"]')?.content ?? "");
  let axe = [];
  try {
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    axe = r.violations.map((v) => `${v.impact} ${v.id} (${v.nodes.length}): ${v.help} :: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  } catch (e) { axe = [`axe failed: ${e}`]; }
  writeFileSync(`${outDir}/${name}.txt`, `${route}\nTITLE: ${title}\nDESC: ${desc}\n\n${text}`);
  summary.push({ name, route, status: resp?.status(), loadMs, title, console: con, requests: [...new Set(bad)], pageErrors: perr, axe });
  await ctx.close();
}
await b.close();
writeFileSync(`${outDir}/summary.json`, JSON.stringify(summary, null, 2));
for (const s of summary) {
  console.log(`\n## ${s.name} ${s.route} -> HTTP ${s.status}, load ${s.loadMs} ms, title "${s.title}"`);
  for (const k of ["pageErrors", "console", "requests", "axe"]) for (const l of s[k]) console.log(`  [${k}] ${l}`);
}
