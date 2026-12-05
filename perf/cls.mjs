// Which elements shift, per route (Lighthouse "layout-shifts" audit), plus JS transferred. One run per route/preset.
// Usage: node perf/cls.mjs <baseUrl> <route> [<route> ...]
import lighthouse from "lighthouse";
import desktopConfig from "lighthouse/core/config/desktop-config.js";
import * as chromeLauncher from "chrome-launcher";
import { chromium } from "playwright";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const [base, ...routes] = process.argv.slice(2);
for (const preset of ["mobile", "desktop"]) {
  for (const route of routes) {
    const profile = mkdtempSync(join(tmpdir(), "tw-lh-")); // see lh.mjs for why the flag is appended
    const chrome = await chromeLauncher.launch({ chromePath: chromium.executablePath(), userDataDir: profile, chromeFlags: ["--headless=new", "--no-sandbox", `--user-data-dir=${profile}`] });
    try {
      const r = await lighthouse(base + route, { port: chrome.port, output: "json", logLevel: "error", onlyCategories: ["performance"] }, preset === "desktop" ? desktopConfig : undefined);
      const a = r.lhr.audits;
      const js = (a["network-requests"].details?.items ?? []).filter((x) => x.resourceType === "Script").reduce((s, x) => s + (x.transferSize ?? 0), 0);
      console.log(`${preset} ${route}: CLS ${a["cumulative-layout-shift"].numericValue.toFixed(3)}  JS ${(js / 1024).toFixed(1)} KB  score ${Math.round(r.lhr.categories.performance.score * 100)}`);
      for (const it of a["layout-shifts"]?.details?.items ?? []) {
        console.log(`   shift ${it.score.toFixed(3)}  ${it.node?.selector ?? "?"}  "${(it.node?.nodeLabel ?? "").slice(0, 60)}"`);
      }
    } finally {
      await chrome.kill();
      rmSync(profile, { recursive: true, force: true });
    }
  }
}
