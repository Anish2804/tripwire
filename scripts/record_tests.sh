#!/usr/bin/env bash
# Runs the test suites and records their real counts in app/data/test-results.json (shown on /proof).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=$(cargo test -p tripwire-tests 2>&1)
TSM=$(npx tsx scripts/test_math.ts 2>&1 | grep 'parity OK')
TSL=$(npx tsx scripts/test_ladder.ts 2>&1 | grep 'grouping OK')
TSA=$(npx tsx scripts/test_autopilot.ts 2>&1 | grep 'autopilot logic OK')
TSF=$(npx tsx scripts/test_feed.ts 2>&1 | grep 'feed refresh logic OK')
TSH=$(npx tsx scripts/test_health.ts 2>&1 | grep 'health keeper-duty logic OK')
TSP=$(npx tsx scripts/test_phoenix.ts 2>&1 | grep 'phoenix mark parsing OK')
python3 - "$OUT" "$TSM" "$TSL" "$TSA" "$TSF" "$TSH" "$TSP" "$(git rev-parse --short HEAD)" <<'PY'
import json, re, sys, datetime
out, tsm, tsl, tsa, tsf, tsh, tsp, head = sys.argv[1:9]
suites, cur = [], None
for line in out.splitlines():
    m = re.search(r'Running (?:tests/)?(\S+?)(?:\.rs)? \(', line)
    if m: cur = m.group(1); continue
    m = re.search(r'test result: (\w+)\. (\d+) passed; (\d+) failed', line)
    if m and cur:
        if int(m.group(2)) or int(m.group(3)): suites.append({"suite": cur, "result": m.group(1), "passed": int(m.group(2)), "failed": int(m.group(3))})
        cur = None
labels = {"admin": "Admin, setup and happy paths (LiteSVM)", "refusals": "Refusals: each must fail with its named error (LiteSVM)",
          "pricing": "Pricing vs Python/scipy reference", "fuzz": "Fuzz: 300 random sequences x 40 steps incl. Autopilot ops, invariants I1-I5 after every step",
          "autopilot": "L1 Autopilot: the 8 SPEC tests + the other auto_buy checks, I1-I5 after every step (LiteSVM)"}
for s in suites: s["label"] = labels.get(s["suite"], s["suite"])
res = {"recorded_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "git_head": head,
       "command": "cargo test -p tripwire-tests; npx tsx scripts/test_math.ts; npx tsx scripts/test_ladder.ts; npx tsx scripts/test_autopilot.ts; npx tsx scripts/test_feed.ts; npx tsx scripts/test_health.ts; npx tsx scripts/test_phoenix.ts",
       "suites": suites, "total_passed": sum(s["passed"] for s in suites), "total_failed": sum(s["failed"] for s in suites),
       "typescript": [tsm.strip(), tsl.strip(), tsa.strip(), tsf.strip(), tsh.strip(), tsp.strip()]}
json.dump(res, open("app/data/test-results.json", "w"), indent=1); print(json.dumps(res, indent=1))
PY
