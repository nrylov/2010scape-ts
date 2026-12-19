#!/bin/sh
cd "$(dirname "$0")/.."
for f in preview vite relay server; do [ -f local/$f.pid ] && kill $(cat local/$f.pid) 2>/dev/null; done
