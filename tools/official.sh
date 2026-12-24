#!/bin/bash
# Persistent "official" instance of the TS client: HTTPS (local development CA) + WSS relay + isolated scratch 623 server.
# usage: tools/official.sh start|stop|restart|status|logs [server|relay|proxy|super]|deploy|cert|run
# stop and restart first show the players "System update in: 0:30" and log them out (at once when nobody is connected; UPDATE_SECONDS=n).
# See docs/OFFICIAL-INSTANCE.md. Never touches the owner's ports/worlds; everything lives under ignored local/official/.
set -u
cd "$(dirname "$0")/.."
ROOT=$PWD
O=$ROOT/local/official
HTTPS_PORT=${OFFICIAL_PORT:-8460}; GAME_PORT=${OFFICIAL_GAME_PORT:-8461}; HTTP_PORT=${OFFICIAL_HTTP_PORT:-8462}; RELAY_PORT=${OFFICIAL_RELAY_PORT:-8463}; WORLD_ID=${OFFICIAL_WORLD_ID:-8}
SRC=${SCAPE_REPO:-$HOME/Repositories/2010scape}                 # read-only: cache + map keys
CA_CERT=${OFFICIAL_CA_CERT:-$HOME/.lan-tls/ca.pem}              # local development CA the user's devices already trust
CA_KEY=${OFFICIAL_CA_KEY:-$HOME/.lan-tls/ca.key}                # signing key stays where it is; never copied or printed
LABEL=com.2010scape-web.official
export PATH="/opt/homebrew/bin:$HOME/.bun/bin:/usr/local/bin:$PATH"
mkdir -p "$O"/{data,lp,tls,www,logs,pids}
. tools/system-update.sh
export CONTROL_SOCKET=$O/control.sock                          # operator commands of our server (packages/server/src/control.ts)
in_server() { (cd "$ROOT/local/server-src" && env PORT=$GAME_PORT HTTP_PORT=$HTTP_PORT "$@"); }

lan_ips() { ifconfig | awk '/inet /{print $2}' | grep -v '^127\.' | sort -u; }
ts_names() { command -v tailscale >/dev/null 2>&1 || return 0; tailscale status --json 2>/dev/null | python3 -c 'import json,sys;d=json.load(sys.stdin)["Self"]["DNSName"].rstrip(".");print(d);print(d.split(".")[0])' 2>/dev/null || true; }
san_list() { { echo "IP:127.0.0.1"; echo "IP:::1"; echo "DNS:localhost"; echo "DNS:$(scutil --get LocalHostName 2>/dev/null || hostname -s).local"; echo "DNS:$(scutil --get LocalHostName 2>/dev/null || hostname -s)"; lan_ips | sed 's/^/IP:/'; ts_names | sed 's/^/DNS:/'; } | sort -u | paste -sd, -; }

cmd_cert() {
  [ -r "$CA_KEY" ] && [ -r "$CA_CERT" ] || { echo "CA files not found ($CA_CERT / $CA_KEY)"; return 1; }
  local sans; sans=$(san_list)
  if [ -f "$O/tls/leaf.crt" ] && [ "$(cat "$O/tls/sans" 2>/dev/null)" = "$sans" ] && openssl x509 -in "$O/tls/leaf.crt" -noout -checkend $((30*86400)) >/dev/null 2>&1 \
     && openssl verify -CAfile "$CA_CERT" "$O/tls/leaf.crt" >/dev/null 2>&1 && [ "${1:-}" != "--force" ]; then return 0; fi
  echo "issuing leaf certificate: $sans"
  local d; d=$(mktemp -d "$O/tls/.issue.XXXXXX")
  cat > "$d/leaf.cnf" <<CNF
[req]
prompt = no
distinguished_name = dn
[dn]
CN = $(hostname -s).local
OU = 2010scape-web official instance
[ext]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid,issuer
subjectAltName = $sans
CNF
  # iOS: <= 825 days (we use 397), serverAuth EKU, SAN with IPs/DNS, RSA 2048 + SHA-256
  openssl req -new -newkey rsa:2048 -nodes -keyout "$d/leaf.key" -out "$d/leaf.csr" -config "$d/leaf.cnf" 2>/dev/null &&
  openssl x509 -req -in "$d/leaf.csr" -CA "$CA_CERT" -CAkey "$CA_KEY" -CAcreateserial -CAserial "$d/ca.srl" -days 397 -sha256 -extfile "$d/leaf.cnf" -extensions ext -out "$d/leaf.crt" 2>/dev/null &&
  openssl verify -CAfile "$CA_CERT" "$d/leaf.crt" >/dev/null || { echo "certificate issuance failed"; rm -rf "$d"; return 1; }
  cat "$d/leaf.crt" "$CA_CERT" > "$O/tls/leaf-chain.crt"   # public parts only
  chmod 600 "$d/leaf.key"; mv "$d/leaf.key" "$O/tls/leaf.key"; mv "$d/leaf.crt" "$O/tls/leaf.crt"; echo "$sans" > "$O/tls/sans"; rm -rf "$d"
  openssl x509 -in "$O/tls/leaf.crt" -noout -enddate
}

cmd_deploy() { # build, then snapshot dist into www (assets first, html last; old hashed assets stay for open sessions)
  tools/build.sh || return 1
  [ -f dist/index.html ] || { echo "no dist/index.html"; return 1; }
  mkdir -p "$O/www"
  rsync -a --exclude '*.html' dist/ "$O/www/" && rsync -a --include '*/' --include '*.html' --exclude '*' dist/ "$O/www/"
  echo "deployed dist -> $O/www"
}

pid_of() { cat "$O/pids/$1.pid" 2>/dev/null; }
alive() { local p; p=$(pid_of "$1"); [ -n "$p" ] && kill -0 "$p" 2>/dev/null; }
port_busy() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

cmd_run() { # foreground supervisor (what launchd runs); no build
  for p in $HTTPS_PORT $GAME_PORT $HTTP_PORT $RELAY_PORT $((40000+WORLD_ID)); do port_busy "$p" && { echo "port $p already in use"; exit 1; }; done
  cmd_cert || exit 1
  [ -f "$O/www/index.html" ] || { [ -f dist/index.html ] && { rsync -a dist/ "$O/www/"; } || { echo "no built client: run tools/official.sh deploy"; exit 1; }; }
  [ -f "$O/data/rsa.json" ] || (cd local/server-src && DATA_PATH=$O/data LOCAL_PATH=$O/lp bun scripts/keys.ts) || exit 1
  echo $$ > "$O/pids/super.pid"
  # Client addresses for the login limits, if this server copy knows the preface.
  local named=0; [ -f local/server-src/packages/server/src/proxy-protocol.ts ] && named=1
  (cd local/server-src && exec env TRUSTED_PROXY_CIDRS=127.0.0.1 TUTORIAL_ISLAND=${OFFICIAL_TUTORIAL_ISLAND:-1} LOCAL_PATH=$O/lp DATA_PATH=$O/data CACHE_PATH=$SRC/local/cache XTEA_PATH=$SRC/local/assets/623keys.json HOST=127.0.0.1 PORT=$GAME_PORT HTTP_PORT=$HTTP_PORT WORLD_ID=$WORLD_ID bun packages/server/src/main.ts) >> "$O/logs/server.log" 2>&1 & echo $! > "$O/pids/server.pid"
  env XTEA_PATH=$SRC/local/assets/623keys.json PROXY_PROTOCOL=$named TARGET=127.0.0.1:$GAME_PORT RSA_JSON=$O/data/rsa.json RELAY_PORT=$RELAY_PORT bun tools/relay.ts >> "$O/logs/relay.log" 2>&1 & echo $! > "$O/pids/relay.pid"
  env PORT=$HTTPS_PORT WWW_DIR=$O/www RELAY=127.0.0.1:$RELAY_PORT TLS_CERT=$O/tls/leaf-chain.crt TLS_KEY=$O/tls/leaf.key bun tools/official-proxy.ts >> "$O/logs/proxy.log" 2>&1 & echo $! > "$O/pids/proxy.pid"
  # The server counts down on SIGTERM; relay and proxy carry the players' connections until it is gone.
  trap 'kill "$(pid_of server)" 2>/dev/null; while alive server; do sleep 0.5; done; for n in proxy relay; do kill "$(pid_of $n)" 2>/dev/null; done; rm -f "$O/pids/super.pid"; exit 0' TERM INT
  while alive server && alive relay && alive proxy; do sleep 3; done
  echo "a component died; exiting so the supervisor (launchd) restarts the stack"
  kill "$(pid_of server)" 2>/dev/null; while alive server; do sleep 0.5; done   # saves; counts down if the relay and proxy still carry players
  for n in proxy relay; do kill "$(pid_of $n)" 2>/dev/null; done; rm -f "$O/pids/super.pid"; exit 1
}

agent_plist() { echo "$HOME/Library/LaunchAgents/$LABEL.plist"; }
agent_loaded() { launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; }

cmd_start() {
  alive super && { echo "already running"; cmd_status; return 0; }
  [ "${1:-}" = built ] || cmd_deploy || return 1
  cmd_cert || return 1
  if [ -f "$(agent_plist)" ]; then
    agent_loaded || launchctl bootstrap "gui/$(id -u)" "$(agent_plist)"
    launchctl kickstart "gui/$(id -u)/$LABEL" >/dev/null 2>&1
  else
    nohup "$0" run >> "$O/logs/super.log" 2>&1 &
  fi
  for _ in $(seq 1 40); do curl -sk --max-time 2 "https://127.0.0.1:$HTTPS_PORT/config.json" >/dev/null 2>&1 && curl -sf --max-time 2 "http://127.0.0.1:$HTTP_PORT/readyz" >/dev/null 2>&1 && break; sleep 1; done
  cmd_status
}
cmd_stop() {
  # Before launchd is involved: it kills a job ExitTimeOut seconds after SIGTERM.
  if alive server && port_busy $GAME_PORT; then system_update start in_server || { echo "not stopped"; return 1; }; fi
  agent_loaded && launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null   # unloads for this session; the plist (if installed) reloads at next login
  local p; p=$(pid_of super); [ -n "$p" ] && kill "$p" 2>/dev/null
  for _ in $(seq 1 90); do alive super || alive server || break; sleep 0.5; done
  for n in server relay proxy; do alive $n && kill "$(pid_of $n)" 2>/dev/null; done
  echo stopped
}
cmd_status() {
  for n in server relay proxy super; do if alive $n; then echo "$n: running (pid $(pid_of $n))"; else echo "$n: down"; fi; done
  agent_loaded && echo "launchd agent: loaded ($LABEL)" || { [ -f "$(agent_plist)" ] && echo "launchd agent: installed, not loaded" || echo "launchd agent: not installed"; }
  echo "ports: https $HTTPS_PORT, game $GAME_PORT/$((40000+WORLD_ID)), http $HTTP_PORT, relay $RELAY_PORT"
  [ -f "$O/tls/leaf.crt" ] && openssl x509 -in "$O/tls/leaf.crt" -noout -enddate | sed 's/^/leaf cert /'
  for ip in $(lan_ips | grep -v '^100\.' ); do echo "url: https://$ip:$HTTPS_PORT/"; done
  curl -s --max-time 3 --cacert "$CA_CERT" "https://127.0.0.1:$HTTPS_PORT/config.json" -o /dev/null -w 'tls+config via proxy: http %{http_code}\n' 2>&1 || echo "tls+config via proxy: unreachable"
}
cmd_logs() { local f=${1:-server}; [ "$f" = super ] || [ -f "$O/logs/$f.log" ] || { echo "unknown log $f"; return 1; }; tail -n 80 -f "$O/logs/$f.log"; }

case "${1:-}" in
  start) cmd_start;; stop) cmd_stop;; restart) cmd_deploy && cmd_stop && sleep 1 && cmd_start built;;   # build first: a broken build must not cost the players their session
  status) cmd_status;; logs) shift; cmd_logs "$@";; deploy) cmd_deploy;; cert) shift; cmd_cert "$@";; run) cmd_run;;
  *) echo "usage: $0 start|stop|restart|status|logs [server|relay|proxy|super]|deploy|cert [--force]|run"; exit 2;;
esac
