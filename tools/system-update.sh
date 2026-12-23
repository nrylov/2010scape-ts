#!/bin/bash
# Sourced by the scripts that end game sessions: tools/official.sh (restart, stop) and deploy/k8s/redeploy.sh.
# system_update <cancel|start> <runner...>: the runner starts a command where the game server runs, in the server's directory
# (`kubectl exec ... --`, or `in_server` in official.sh). The work is done by the server's packages/server/src/system-update-cli.ts.
#   start   "System update in: 0:30" for everybody in the world and the lobby, logout, saves; returns when all are out, at once when nobody is
#           connected. New logins stay refused until `cancel`, the end of the server, or UPDATE_HOLD seconds. Non-zero: nobody was logged out.
#   env     UPDATE_SECONDS (30), UPDATE_HOLD (300), WITHOUT_COUNTDOWN=1 (go on although a server from before the countdown has players)
SYSTEM_UPDATE_CLI=packages/server/src/system-update-cli.ts
system_update() {
  local action=$1 players rc=0; shift
  if "$@" test -f "$SYSTEM_UPDATE_CLI" 2>/dev/null; then
    if [ "$action" = cancel ]; then "$@" bun "$SYSTEM_UPDATE_CLI" cancel >/dev/null; return; fi
    echo "system update in ${UPDATE_SECONDS:-30}s for the players (no wait when nobody is connected)"
    "$@" bun "$SYSTEM_UPDATE_CLI" start "${UPDATE_SECONDS:-30}" "${UPDATE_HOLD:-300}" >/dev/null || rc=$?
    [ $rc = 3 ] || return $rc                                             # 3: the files are newer than the running server
  fi
  [ "$action" = start ] || return 0
  players=$("$@" bun -e 'console.log((await (await fetch(`http://127.0.0.1:${process.env.HTTP_PORT||43595}/status`)).json()).players)' 2>/dev/null) || players=unknown
  [ "$players" = 0 ] && return 0
  echo "this game server is older than the countdown; players in the world: $players"
  [ "${WITHOUT_COUNTDOWN:-0}" = 1 ] && return 0
  echo "stopping here: wait until nobody plays, or set WITHOUT_COUNTDOWN=1"; return 1
}
