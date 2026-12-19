#!/bin/sh
# Starts the isolated demo stack: scratch 623 server (59310/59311, also 40007), WS relay (59320), Vite (59330).
# Needs the 2010scape checkout (read-only) for the cache and keys. Never uses the owner's ports.
set -e
cd "$(dirname "$0")/.."
SRC=${SCAPE_REPO:-$HOME/Repositories/2010scape}
[ -d local/server-src ] || { mkdir -p local/server-src && git -C "$SRC" archive HEAD | tar -x -C local/server-src && ln -s "$SRC/node_modules" local/server-src/node_modules; }
mkdir -p local/data local/lp
export LOCAL_PATH=$PWD/local/lp DATA_PATH=$PWD/local/data CACHE_PATH=$SRC/local/cache XTEA_PATH=$SRC/local/assets/623keys.json
(cd local/server-src && [ -f ../data/rsa.json ] || bun scripts/keys.ts)
(cd local/server-src && PORT=59310 HTTP_PORT=59311 WORLD_ID=7 nohup bun packages/server/src/main.ts > ../server.log 2>&1 & echo $! > ../server.pid)
(TARGET=127.0.0.1:59310 RSA_JSON=local/data/rsa.json RELAY_PORT=59320 nohup bun tools/relay.ts > local/relay.log 2>&1 & echo $! > local/relay.pid)
(WEB_PORT=59330 nohup bunx vite > local/vite.log 2>&1 & echo $! > local/vite.pid)
echo "demo: http://127.0.0.1:59330/   stop: tools/demo-stop.sh"
