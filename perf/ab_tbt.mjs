// A/B under identical machine load: alternate two servers run by run (mobile Lighthouse), report TBT and score.
// Usage: node perf/ab_tbt.mjs <baseA> <baseB> <runs> <route> [<route> ...]
import lighthouse from "lighthouse";
import * as chromeLauncher from "chrome-launcher";
import { chromium } from "playwright";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const [A, B, runsArg, ...routes] = process.argv.slice(2);
const med = (v) => { const s = [...v].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
for (const route of routes) {
  const res = { A: [], B: [] };
  for (let i = 0; i < Number(runsArg); i++) for (const [k, base] of [["A", A], ["B", B]]) {
    const profile = mkdtempSync(join(tmpdir(), "tw-lh-"));
    const chrome = await chromeLauncher.launch({ chromePath: chromium.executablePath(), userDataDir: profile, chromeFlags: ["--headless=new", "--no-sandbox", `--user-data-dir=${profile}`] });
    try {
      const r = await lighthouse(base + route, { port: chrome.port, output: "json", logLevel: "error", onlyCategories: ["performance"] });
      res[k].push({ tbt: Math.round(r.lhr.audits["total-blocking-time"].numericValue), score: Math.round(r.lhr.categories.performance.score * 100) });
    } finally { await chrome.kill(); rmSync(profile, { recursive: true, force: true }); }
  }
  const f = (k) => `TBT median ${med(res[k].map((x) => x.tbt))} [${res[k].map((x) => x.tbt).join(" ")}] score median ${med(res[k].map((x) => x.score))}`;
  console.log(`${route}\n  A ${f("A")}\n  B ${f("B")}`);
}
