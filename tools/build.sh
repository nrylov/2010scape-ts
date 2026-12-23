#!/bin/sh
# Serialised production build into dist/ (the preview server on 59331 serves it). Several agents share this checkout.
cd "$(dirname "$0")/.."
n=0; until mkdir local/.build.lock 2>/dev/null; do n=$((n+1)); [ $n -gt 120 ] && { echo "build lock stuck: rm -r local/.build.lock"; exit 1; }; sleep 1; done
trap 'rmdir local/.build.lock' EXIT
out=$(bunx vite build 2>&1); rc=$?
echo "$out" | tail -3; exit $rc
