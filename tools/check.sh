#!/bin/sh
# One-shot verification: typecheck, unit tests, then serial WebKit flows against the running demo stack.
#   tools/check.sh           tsc + unit tests + core flows (login boot, login->lobby->world, movement, menus, chat, a fight, display modes)
#   tools/check.sh --full    same, but every maintained flow (tools/flow-sets.ts)
#   tools/check.sh --quick   tsc + unit tests only
# Env: BASE (preview URL, default http://127.0.0.1:59331/), FLOW_TIMEOUT per flow in seconds is set per entry in tools/flow-sets.ts.
# The stack must already run (tools/demo.sh); this script never starts, stops or rebuilds it (build with tools/build.sh).
cd "$(dirname "$0")/.." || exit 2
SET=core; QUICK=0
for a in "$@"; do case "$a" in --full) SET=full;; --quick) QUICK=1;; *) echo "usage: $0 [--full|--quick]"; exit 2;; esac; done
FAIL=0
echo "== tsc"; bunx tsc --noEmit || { echo "FAIL tsc"; FAIL=1; }
echo "== unit tests"; bun test tests/*.test.ts || { echo "FAIL unit tests"; FAIL=1; }
if [ "$QUICK" = 0 ]; then
  echo "== WebKit flows ($SET)"; bun tools/run-flows.ts --set "$SET" || FAIL=1
fi
L=$SET; [ "$QUICK" = 1 ] && L=quick; [ "$FAIL" = 0 ] && echo "PASS check ($L)" || echo "FAIL check ($L)"
exit $FAIL
