// Lighthouse baseline: every route x {mobile, desktop} x N runs against a running production server.
// Usage: node perf/lh.mjs <baseUrl> <runs> <out.json>
// Records per run: performance score, LCP, TBT, CLS, JS transferred (script transferSize), request count.
import lighthouse from "lighthouse";
import desktopConfig from "lighthouse/core/config/desktop-config.js";
import * as chromeLauncher from "chrome-launcher";
import { chromium } from "playwright";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const [base, runsArg, out] = process.argv.slice(2);
const RUNS = Number(runsArg ?? 5);
const ROUTES = ["/", "/trade", "/positions", "/positions/C3ccd8fSW2yQi2DSEWY1Bv6eKC5FtuW2mj9YUivK3HRp", "/guard", "/proof"];
const results = [];

for (const preset of ["mobile", "desktop"]) {
  for (const route of ROUTES) {
    for (let i = 0; i < RUNS; i++) {
      // fresh browser per run: no cache or JIT carried between runs
      // Throwaway profile. Under WSL chrome-launcher rewrites user-data-dir to a Windows path, which this Linux Chrome
      // creates literally in the cwd; Chromium uses the last --user-data-dir, so the Linux path is appended last.
      const profile = mkdtempSync(join(tmpdir(), "tw-lh-"));
      const chrome = await chromeLauncher.launch({ chromePath: chromium.executablePath(), userDataDir: profile, chromeFlags: ["--headless=new", "--no-sandbox", `--user-data-dir=${profile}`] });
      try {
        const r = await lighthouse(base + route, { port: chrome.port, output: "json", logLevel: "error", onlyCategories: ["performance"] },
          preset === "desktop" ? desktopConfig : undefined);
        const a = r.lhr.audits;
        const reqs = a["network-requests"].details?.items ?? [];
        const js = reqs.filter((x) => x.resourceType === "Script").reduce((s, x) => s + (x.transferSize ?? 0), 0);
        const row = {
          preset, route, run: i + 1,
          score: Math.round((r.lhr.categories.performance.score ?? 0) * 100),
          lcp_ms: Math.round(a["largest-contentful-paint"].numericValue),
          tbt_ms: Math.round(a["total-blocking-time"].numericValue),
          cls: Number(a["cumulative-layout-shift"].numericValue.toFixed(4)),
          js_kb: Number((js / 1024).toFixed(1)),
          requests: reqs.length,
          runtime_error: r.lhr.runtimeError?.code ?? null,
        };
        results.push(row);
        console.log(JSON.stringify(row));
      } finally {
        await chrome.kill();
        rmSync(profile, { recursive: true, force: true });
      }
    }
  }
}
writeFileSync(out, JSON.stringify(results, null, 1));
