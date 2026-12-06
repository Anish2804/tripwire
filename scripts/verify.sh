#!/usr/bin/env bash
# One-command verification (`npm run verify`): no keys, no funds, no RPC. Everything runs locally against the
# real compiled program (LiteSVM) and committed reference data. Needs: rust + anchor (A21 versions), node 22,
# `npm ci` done. Optional: .venv with scipy (re-derives the pricing reference from scipy).
set -euo pipefail
cd "$(dirname "$0")/.."
# Silence one known-harmless Node warning (DEP0040 `punycode`, from a dependency, not our code).
# Only this warning id is hidden; every other warning and every error still prints.
export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--disable-warning=DEP0040"
T0=$SECONDS
step() { echo; echo "== $1  (t+$((SECONDS - T0))s)"; }

step "pricing reference vs scipy"
if [ -x .venv/bin/python ] && .venv/bin/python -c "import scipy" 2>/dev/null; then
  .venv/bin/python scripts/gen_phi_table.py --check
else
  echo "SKIPPED: no .venv with scipy. The committed table and 1,213 vectors are still checked below (TS parity, Rust pricing tests)."
fi

step "anchor build (program + IDL)"
anchor build 2>&1 | grep -E '^(error|warning)|Finished' || true
test -f target/deploy/tripwire.so || { echo "FAIL: target/deploy/tripwire.so missing"; exit 1; }
sha256sum target/deploy/tripwire.so
cmp target/idl/tripwire.json idl/tripwire.json && echo "committed IDL matches the build"

step "TypeScript typecheck + unit tests (math parity, ladder, autopilot, feed refresh, health, phoenix)"
npx tsc -p .
npx tsx scripts/test_math.ts
npx tsx scripts/test_ladder.ts
npx tsx scripts/test_autopilot.ts
npx tsx scripts/test_feed.ts
npx tsx scripts/test_health.ts
npx tsx scripts/test_phoenix.ts
npx tsx scripts/test_format.ts
npx tsx scripts/test_vol.ts
npx tsx scripts/test_custom.ts
npx tsx scripts/test_faucet.ts
npx tsx scripts/test_tick.ts
npx tsx scripts/test_rpc.ts
npx tsx scripts/test_basis.ts

if [ "${VERIFY_SKIP_APP:-0}" != "1" ]; then
  step "app typecheck + Next.js production build"
  # "bigint: Failed to load bindings, pure JS will be used" comes from the bigint-buffer dependency when its
  # optional native addon is absent; it falls back to pure JS and is harmless, so that one line is dropped.
  # awk (not grep -v) keeps the exit status of `next build` under pipefail.
  # inline-css.mjs first: the layout imports its generated output (D104), which next.config only makes at build time
  (cd app && node scripts/inline-css.mjs && ./node_modules/.bin/tsc -p . --noEmit && npx next build 2>&1 | grep -E "Compiled|Failed|rror" | awk '!/^bigint: Failed to load bindings, pure JS will be used/' )
fi

step "Rust tests: pricing, admin, refusals, autopilot, fuzz (LiteSVM)"
set +e
OUT=$(cargo test -p tripwire-tests 2>&1); RC=$?
set -e
echo "$OUT" | grep -E 'Running|test result|FAILED|panicked'
[ $RC -eq 0 ] || { echo "FAIL: cargo test exited $RC"; exit 1; }
echo "$OUT" | awk '/test result:/{p+=$4; f+=$6} END{print "Rust tests: " p " passed, " f " failed"}'

echo; echo "VERIFY OK in $((SECONDS - T0))s"
