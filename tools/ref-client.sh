#!/bin/sh
# Reference harness: serves the ORIGINAL 623 client (TeaVM build of ~/Repositories/2010scape-client, copied to
# local/ref-client, never modified in place) against the scratch server. start|stop|status|build
# Host port 59340 (59340-59349 reserved); single allowed destination 127.0.0.1:59310; keys from local/data/rsa.json.
set -e
cd "$(dirname "$0")/.."
REF=$PWD/local/ref-client PORT=${REF_PORT:-59340} SRC=${SCAPE_REPO:-$HOME/Repositories/2010scape}
case "$1" in
build) # one-off, ~4 min; see docs/parity/REFERENCE.md for toolchain inputs
  [ -d "$REF" ] || { mkdir -p "$REF" && git -C "$HOME/Repositories/2010scape-client" archive HEAD | tar -x -C "$REF" && ln -s "$HOME/Repositories/2010scape-client/node_modules" "$REF/node_modules"; }
  python3 -c "
import json;d=json.load(open('local/data/rsa.json'));json.dump({k:{'modulus':d[k]['modulus'],'exponent':d[k]['exponent']} for k in ('login','js5')},open('$REF/local/public-keys.json','w'))"
  [ -f local/ref-build.env ] || { echo "missing local/ref-build.env (BROWSER_GRADLE/BROWSER_MAVEN/BROWSER_MAVEN_REPO)"; exit 1; }
  . local/ref-build.env
  cd "$REF" && BROWSER_OUTPUT=local/full-browser CLIENT_TARGETS=127.0.0.1:59310 bun scripts/full-client.ts "$SRC" local/public-keys.json --build-only ;;
start)
curl -s -m2 -o /dev/null http://127.0.0.1:59331 || { echo "scratch stack down: run tools/demo.sh"; exit 1; }
  [ -d "$REF/local/full-browser/runtime" ] || { echo "not built: tools/ref-client.sh build"; exit 1; }
  cat > "$REF/local/run-host.ts" <<'TS'
import {createHost} from '../src/host/server.ts';
import {FileStore} from '../../../../2010scape/packages/cache/src/store.ts';
TS
  sed -i '' "s#../../../../2010scape/#$SRC/#" "$REF/local/run-host.ts"
  cat >> "$REF/local/run-host.ts" <<'TS'
const keys=await Bun.file('local/public-keys.json').json(),store=new FileStore(process.env.CACHE_PATH!);
const host=createHost({hostname:'127.0.0.1',allowAnyTarget:false,port:Number(process.env.PORT),distDir:'local/full-browser/runtime',publicKeys:keys,nativeCache:(a:number,g:number)=>store.raw(a,g)});
console.log('ref host',host.server.url);
TS
  cd "$REF" && CLIENT_TARGETS=127.0.0.1:59310 CLIENT_ALLOW_ANY_TARGET=0 PORT=$PORT CACHE_PATH=$SRC/local/cache nohup bun local/run-host.ts > ../ref-host.log 2>&1 & echo $! > "$REF/../ref-host.pid"
  sleep 2; echo "reference client: http://127.0.0.1:$PORT/play?ip=127.0.0.1&port=59310" ;;
stop) [ -f local/ref-host.pid ] && kill $(cat local/ref-host.pid) 2>/dev/null; rm -f local/ref-host.pid ;;
status) curl -s -m2 -o /dev/null -w "ref host %{http_code}\n" "http://127.0.0.1:$PORT/play?ip=127.0.0.1&port=59310" || true ;;
*) echo "usage: $0 build|start|stop|status"; exit 1 ;;
esac
