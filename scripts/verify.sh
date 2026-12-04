#!/usr/bin/env bash
# One-command verification: no keys, no funds, no network. Grows phase by phase.
set -euo pipefail
cd "$(dirname "$0")/.."
PY=.venv/bin/python; [ -x "$PY" ] || PY=python3
echo "== pricing reference (scipy) up to date"; $PY scripts/gen_phi_table.py --check
echo "== anchor build"; anchor build 2>&1 | grep -E '^(error|warning)|Finished' || true
test -f target/deploy/tripwire.so
echo "== committed IDL matches build"; cmp target/idl/tripwire.json idl/tripwire.json
echo "== TypeScript typecheck"; npx tsc -p .
echo "== TS math parity + ladder + autopilot logic"; npx tsx scripts/test_math.ts; npx tsx scripts/test_ladder.ts; npx tsx scripts/test_autopilot.ts
echo "== app typecheck (TS 5.9) + Next.js production build"; (cd app && ./node_modules/.bin/tsc -p . --noEmit && npx next build 2>&1 | grep -E "Compiled|Failed|error" )
echo "== LiteSVM, pricing, refusal and fuzz tests"; cargo test -p tripwire-tests 2>&1 | grep -E 'Running|test result|FAILED|panicked'
cargo test -p tripwire-tests --quiet >/dev/null 2>&1 && echo "VERIFY OK"
