// Responsive check: every route at 390 / 768 / 1440 px in light and dark. For each view it reports horizontal
// overflow (elements sticking out, and boxes that scroll or clip sideways), buttons/inputs under 44 px tall, and text under 12 px, then saves a
// full-page JPEG screenshot. Usage: node perf/responsive.mjs <baseUrl> <outDir>
import { chromium } from "playwright";
import { mkdirSync } from "fs";

const [base, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const FARM = "G4qXWxF5HSaAo5JErGnzkB4v6xbLF2KWixtB8zK3CuvG";
const ROUTES = [
  ["home", "/", 2500], ["trade", "/trade", 6000], ["positions", `/positions?owner=${FARM}`, 8000],
  ["position-proof", "/positions/C3ccd8fSW2yQi2DSEWY1Bv6eKC5FtuW2mj9YUivK3HRp", 7000], ["guard", "/guard", 3000], ["proof", "/proof", 9000],
];
const b = await chromium.launch();
let problems = 0;
for (const [name, route, wait] of ROUTES) for (const w of [390, 768, 1440]) for (const scheme of ["light", "dark"]) {
  const ctx = await b.newContext({ viewport: { width: w, height: 900 }, colorScheme: scheme, reducedMotion: "reduce" }); // scroll-in reveals stay visible in a full-page capture
  // the site is dark unless the visitor saved "light" (D113), so pick the theme the way the toggle does
  await ctx.addInitScript((t) => { try { localStorage.setItem("theme", t); } catch {} }, scheme);
  const page = await ctx.newPage();
  await page.goto(base + route, { waitUntil: "load" });
  await page.waitForTimeout(wait);
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out = [], small = [], tiny = new Set();
    for (const el of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || el.closest(".sr-only")) continue;
      const rc = el.getBoundingClientRect();
      if (rc.width === 0 || rc.height === 0) continue;
      // overflow: sticking out to the right, unless inside a container that scrolls or clips horizontally
      if (rc.right > vw + 1) {
        let p = el.parentElement, clipped = false;
        while (p && p !== document.body) { const o = getComputedStyle(p).overflowX; if (o !== "visible") { clipped = true; break; } p = p.parentElement; }
        if (!clipped) out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} right=${Math.round(rc.right)}`);
      }
      // a box that scrolls or clips sideways hides content at this width
      // data-clip-ok marks a deliberate decorative clip (marquee track, shine sweep, screen-reader copy), never content
      if (["auto", "scroll", "hidden"].includes(cs.overflowX) && el.scrollWidth > el.clientWidth + 1 && el.tagName !== "BODY" && el.tagName !== "HTML" && !el.closest("[data-clip-ok]"))
        out.push(`scrolls sideways: ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}/${el.clientWidth}`);
      if ((el.matches("button, input, select, textarea, a.btn, a.btn-primary, a.btn-ghost")) && rc.height < 44 && !el.matches("input[type=hidden]"))
        small.push(`${el.tagName.toLowerCase()} "${(el.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().slice(0, 30)}" ${Math.round(rc.height)}px`);
      if (el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(cs.fontSize) < 12)
        tiny.add(`${parseFloat(cs.fontSize)}px "${el.textContent.trim().slice(0, 30)}"`);
    }
    return { docW: document.documentElement.scrollWidth, vw, out: out.slice(0, 5), small: [...new Set(small)].slice(0, 8), tiny: [...tiny].slice(0, 5) };
  });
  const bad = r.docW > r.vw || r.out.length || r.small.length || r.tiny.length;
  if (bad) problems++;
  console.log(`${bad ? "CHECK" : "ok   "} ${name} ${w} ${scheme}: page width ${r.docW}/${r.vw}` +
    (r.out.length ? `\n   overflow: ${r.out.join(" | ")}` : "") + (r.small.length ? `\n   under 44px: ${r.small.join(" | ")}` : "") + (r.tiny.length ? `\n   text < 12px: ${r.tiny.join(" | ")}` : ""));
  // the top of the page, up to 2400 px (long lists are cut there); fixed bars are hidden so they do not land mid-page
  await page.addStyleTag({ content: ".fixed { display: none !important; }" });
  const fullH = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.screenshot({ path: `${outDir}/${name}-${w}-${scheme}.jpg`, fullPage: true, clip: { x: 0, y: 0, width: w, height: Math.min(fullH, 2400) }, type: "jpeg", quality: 70 });
  await ctx.close();
}
await b.close();
console.log(`${problems} views need a look`);
