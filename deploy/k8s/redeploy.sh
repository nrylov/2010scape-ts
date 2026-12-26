#!/bin/bash
# Build the TS client from a commit and (re)deploy it to OrbStack Kubernetes. Only ever touches the 2010scape-ts-client objects. docs/ORBSTACK.md
# A rollout ends every session of this client (the pod's relay holds the sockets), so the players first see "System update in: 0:30"
# (tools/system-update.sh; it reaches everybody on the game server). UPDATE_SECONDS=n, WITHOUT_COUNTDOWN=1.
# usage: deploy/k8s/redeploy.sh [deploy [git-ref]] | cert [--force] | status | check
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD NS=2010scape-webclient APP=2010scape-ts-client PORT=8470
W=$ROOT/local/k8s                                       # ignored: build context, leaf key
CA_CERT=${CA_CERT:-$HOME/.lan-tls/ca.pem} CA_KEY=${CA_KEY:-$HOME/.lan-tls/ca.key}  # the CA key is only read here to sign; it never enters the cluster
K="kubectl --context ${KUBE_CONTEXT:-orbstack} -n $NS"
D="docker --context ${DOCKER_CTX:-orbstack}"
. tools/system-update.sh
# The relay carries the players of every world, so each running world counts down (at the same time). 2010scape-game: the single deployment from before worlds.
worlds_on() { local d; for d in 2010scape-game-members 2010scape-game-f2p 2010scape-game; do [ "$($K get deploy $d --ignore-not-found -o jsonpath='{.spec.replicas}')" = 0 ] || $K get deploy $d --ignore-not-found -o jsonpath='{.metadata.name}{"\n"}'; done; }
in_world() { local d=$1; shift; $K exec "deploy/$d" -c game -- "$@"; }
update_worlds() { # start | cancel
  local d p rc=0 pids="" on; on=$(worlds_on)
  [ -n "$on" ] || { echo "no game world is running (or the cluster did not answer)"; [ "$1" = cancel ]; return; }
  for d in $on; do system_update "$1" in_world "$d" & pids="$pids $!"; done
  for p in $pids; do wait "$p" || rc=1; done
  return $rc
}
umask 077; mkdir -p "$W/tls" "$W/www"

ts_name() { command -v tailscale >/dev/null && tailscale status --json 2>/dev/null | python3 -c 'import json,sys;print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' 2>/dev/null || true; }
# EXTRA_SANS="DNS:name,IP:1.2.3.4" adds names; LAN/Tailscale interface addresses, the .local name and the tailnet name are found automatically
sans() { { printf '%s\n' IP:127.0.0.1 DNS:localhost "DNS:$APP.$NS.svc" "DNS:$(scutil --get LocalHostName).local"; local i; for i in $(ifconfig -l | tr ' ' '\n' | grep -E '^(en|utun)'); do ifconfig "$i" | awk '/inet /{print "IP:"$2}'; done; local t; t=$(ts_name); [ -z "$t" ] || echo "DNS:$t"; tr , '\n' <<<"${EXTRA_SANS:-}"; } | sed '/^$/d' | sort -u | paste -sd, -; }

cert() {
  local s d; s=$(sans)
  # Re-issue only when a wanted name is missing or < 30 days remain (an address that went away, e.g. Tailscale off, is no reason)
  if [ "${1:-}" != --force ] && [ -f "$W/tls/tls.crt" ] && openssl x509 -in "$W/tls/tls.crt" -noout -checkend 2592000 >/dev/null \
     && openssl verify -CAfile "$CA_CERT" "$W/tls/leaf.crt" >/dev/null 2>&1 && [ -z "$(comm -23 <(tr , '\n' <<<"$s" | sort) <(tr , '\n' <"$W/tls/sans" | sort))" ]; then return; fi
  echo "issuing leaf: $s"
  d=$(mktemp -d "$W/tls/.issue.XXXXXX")
  printf '%s\n' '[req]' 'prompt=no' 'distinguished_name=dn' '[dn]' "CN=$APP" '[ext]' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature,keyEncipherment' \
    'extendedKeyUsage=serverAuth' 'subjectKeyIdentifier=hash' 'authorityKeyIdentifier=keyid,issuer' "subjectAltName=$s" > "$d/cnf"
  openssl req -new -newkey rsa:2048 -nodes -keyout "$d/tls.key" -out "$d/csr" -config "$d/cnf" 2>/dev/null
  openssl x509 -req -in "$d/csr" -CA "$CA_CERT" -CAkey "$CA_KEY" -CAcreateserial -CAserial "$d/srl" -days 397 -sha256 -extfile "$d/cnf" -extensions ext -out "$d/leaf.crt" 2>/dev/null
  openssl verify -CAfile "$CA_CERT" "$d/leaf.crt" >/dev/null
  cat "$d/leaf.crt" "$CA_CERT" > "$W/tls/tls.crt"; mv "$d/tls.key" "$d/leaf.crt" "$W/tls/"; echo "$s" > "$W/tls/sans"; rm -r "$d"
}
push_cert() { # leaf key + public chain, and the public CA certificate for Envoy's backend check
  $K create secret tls $APP-tls --cert="$W/tls/tls.crt" --key="$W/tls/tls.key" --dry-run=client -o yaml | $K apply --server-side -f - 
  $K create configmap $APP-ca --from-file=ca.crt="$CA_CERT" --dry-run=client -o yaml | $K apply --server-side -f -
  $K label --overwrite secret/$APP-tls configmap/$APP-ca app.kubernetes.io/part-of=$APP >/dev/null
}
apply() { # image
  local m=$W/app.yaml rc=0
  sed -e "s|__IMAGE__|$1|" -e "s|__TLS_SHA__|$(shasum -a 256 "$W/tls/tls.crt" | cut -c1-16)|" deploy/k8s/app.yaml > "$m"
  $K apply --dry-run=server -f "$m" -f deploy/k8s/gateway.yaml >/dev/null    # a manifest the cluster refuses must not cost the players their session
  $K diff -f "$m" -f deploy/k8s/gateway.yaml >/dev/null 2>&1 || rc=$?
  if [ $rc = 0 ]; then echo "nothing to roll out"; return; fi
  if [ -n "$($K get pod -l app.kubernetes.io/name=$APP -o name 2>/dev/null)" ]; then
    trap 'update_worlds cancel || true' EXIT                         # whatever happens next, logins open again
    update_worlds start
  fi
  $K apply -f "$m"
  $K apply -f deploy/k8s/gateway.yaml
  $K rollout status deploy/$APP --timeout=120s
  update_worlds cancel; trap - EXIT
}
current_image() { $K get deploy $APP -o jsonpath='{.spec.template.spec.containers[0].image}'; }

deploy() {
  local ref sha img c=$W/context src=$W/src
  ref=$(git rev-parse --verify "${1:-HEAD}^{commit}"); sha=$(git rev-parse --short=10 "$ref"); img=$APP:$sha-$(date +%Y%m%d%H%M%S)
  rm -rf "$src" "$c"; mkdir -p "$src" "$c/mobile-assets"
  git archive "$ref" | tar -x -C "$src"                 # a commit, never the working tree: other sessions edit this checkout
  ln -s "$ROOT/node_modules" "$src/node_modules"
  (cd "$src" && bunx vite build && bun build tools/relay.ts --target=bun --outfile="$c/relay.js" && bun build tools/official-proxy.ts --target=bun --outfile="$c/proxy.js")
  # Hashed bundles of earlier deployments stay for 30 days, so pages that are already open can still load their workers
  find "$W/www/assets" -type f -mtime +30 -delete 2>/dev/null || true
  rsync -a "$src/dist/" "$W/www/"; cp -R "$W/www" "$c/www"
  [ ! -d local/mobile-assets ] || cp -R local/mobile-assets/. "$c/mobile-assets/"
  chmod -R a+rX "$c"
  $D build --build-arg REVISION="$ref" -t "$img" -f deploy/k8s/Dockerfile "$c"
  rm -rf "$src" "$c"
  cert; push_cert; apply "$img"
  # keep the three newest images (rollback); an image still in use is refused by docker anyway
  $D images $APP --format '{{.CreatedAt}}|{{.Repository}}:{{.Tag}}' | sort -r | cut -d'|' -f2 | tail -n +4 | while read -r i; do $D rmi "$i" >/dev/null 2>&1 || true; done
  check
}

check() {
  local n rc=0
  for _ in $(seq 60); do curl -sf --max-time 3 --cacert "$CA_CERT" "https://127.0.0.1:$PORT/config.json" -o /dev/null && break; sleep 1; done
  for n in $(tr , '\n' <"$W/tls/sans" | grep -v '\.svc$' | sed 's/^[A-Z]*://'); do
    curl -s --max-time 5 --cacert "$CA_CERT" "https://$n:$PORT/config.json" -o /dev/null -w "https://$n:$PORT/ http %{http_code} tls-verify %{ssl_verify_result}\n" || { echo "https://$n:$PORT/ FAILED"; rc=1; }
  done
  NODE_EXTRA_CA_CERTS=$CA_CERT bun deploy/k8s/probe.ts "https://127.0.0.1:$PORT" || rc=1
  return $rc
}

case "${1:-deploy}" in
  deploy) deploy "${2:-HEAD}";;
  cert) cert "${2:-}"; push_cert; apply "$(current_image)"; check;;
  status) $K get deploy,pod,svc -l app.kubernetes.io/part-of=$APP -o wide; $K get gateway,httproute,backendtlspolicy,clienttrafficpolicy -l app.kubernetes.io/part-of=$APP; openssl x509 -in "$W/tls/leaf.crt" -noout -enddate;;
  check) check;;
  *) grep -m1 "^# usage" "$0"; exit 2;;
esac
