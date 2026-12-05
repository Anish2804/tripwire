// LCP detail for one route: the LCP element, Lighthouse's LCP breakdown, FCP, and the critical request chain.
// Usage: node perf/lcp_detail.mjs <url> [mobile|desktop]
import lighthouse from "lighthouse";
import desktopConfig from "lighthouse/core/config/desktop-config.js";
import * as chromeLauncher from "chrome-launcher";
import { chromium } from "playwright";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const [url, preset = "mobile"] = process.argv.slice(2);
const profile = mkdtempSync(join(tmpdir(), "tw-lh-"));
const chrome = await chromeLauncher.launch({ chromePath: chromium.executablePath(), userDataDir: profile, chromeFlags: ["--headless=new", "--no-sandbox", `--user-data-dir=${profile}`] });
try {
  const r = await lighthouse(url, { port: chrome.port, output: "json", logLevel: "error", onlyCategories: ["performance"] }, preset === "desktop" ? desktopConfig : undefined);
  const a = r.lhr.audits;
  console.log("FCP", Math.round(a["first-contentful-paint"].numericValue), "LCP", Math.round(a["largest-contentful-paint"].numericValue), "TBT", Math.round(a["total-blocking-time"].numericValue));
  const bd = r.lhr.audits["lcp-breakdown-insight"]?.details;
  for (const it of bd?.items ?? []) {
    if (it.type === "table") for (const row of it.items) console.log(" ", row.label ?? row.subpart, Math.round(row.duration ?? 0), "ms");
    if (it.type === "node") console.log(" LCP element:", it.selector, "|", (it.nodeLabel ?? "").slice(0, 80));
  }
  for (const x of (a["network-requests"].details?.items ?? []).slice(0, 8)) console.log("  req", x.resourceType, Math.round(x.transferSize ?? 0), x.url.replace(/^https?:\/\/[^/]+/, ""));
} finally { await chrome.kill(); rmSync(profile, { recursive: true, force: true }); }
