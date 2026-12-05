"""Compare a Lighthouse run set with the baseline: medians, noise floor, verdict per cell.
Usage: python3 perf/compare.py docs/perf/baseline/lh_base.json <new lh.json>
A metric is WORSE only if the new median is beyond the baseline median by more than the baseline's
noise range (max - min over its runs). CLS must be 0 (to 3 decimals) regardless of the baseline."""
import json, statistics as st, sys

base, new = (json.load(open(p)) for p in sys.argv[1:3])
short = lambda r: "/positions/[pda]" if r.startswith("/positions/") else r
# higher is better for score; lower is better for the rest
METRICS = [("score", +1, "{:.0f}"), ("lcp_ms", -1, "{:.0f}"), ("tbt_ms", -1, "{:.0f}"), ("cls", -1, "{:.3f}"), ("js_kb", -1, "{:.1f}"), ("requests", -1, "{:.0f}")]
worse = []
for preset in ["mobile", "desktop"]:
    print(f"\n**{preset}** (median of 5 runs; before → after; noise = baseline max − min)\n")
    print("| Route | Score | LCP ms | TBT ms | CLS | JS KB | Requests |")
    print("|---|---|---|---|---|---|---|")
    for route in dict.fromkeys(r["route"] for r in base):
        b = [r for r in base if r["preset"] == preset and r["route"] == route]
        n = [r for r in new if r["preset"] == preset and r["route"] == route]
        cells = []
        for k, better, fmt in METRICS:
            bv = [r[k] for r in b]; nv = [r[k] for r in n]
            bm, nm, noise = st.median(bv), st.median(nv), max(bv) - min(bv)
            bad = (k == "cls" and round(nm, 3) > 0) or (k != "cls" and (nm - bm) * better < -noise)
            if bad: worse.append(f"{preset} {short(route)} {k}: {fmt.format(bm)} → {fmt.format(nm)} (noise {fmt.format(noise)})")
            cells.append(f"{fmt.format(bm)} → {'**' if bad else ''}{fmt.format(nm)}{'**' if bad else ''}")
        print(f"| {short(route)} | " + " | ".join(cells) + " |")
print("\nWorse than baseline beyond noise (or CLS > 0):", "none" if not worse else "")
for w in worse: print(" -", w)
