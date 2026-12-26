# TypeScript client on OrbStack Kubernetes

Runs next to the regular webclient (`2010scape-client-https`, port 54964) in namespace `2010scape-webclient` and plays on the same world
(`2010scape-game`, same saves). It is separate from the local instance in OFFICIAL-INSTANCE.md (8460, scratch world).

- **URL:** `https://<tailnet-host>:8470/` (Tailscale), `https://<lan-ip>:8470/` (LAN), also `https://<hostname>.local:8470/`.
- The device must trust the LAN development CA (`~/.lan-tls/ca.pem`, public part), the same one as port 8460.

## Operate
```
deploy/k8s/redeploy.sh                 # build HEAD (a commit, not the working tree), local image, roll out, check
deploy/k8s/redeploy.sh deploy <ref>    # another commit
deploy/k8s/redeploy.sh status | check
deploy/k8s/redeploy.sh cert            # re-issue the leaf if a name/address is new or < 30 days remain (--force: always)
```
A rollout closes the open game sockets of the old pod (its relay holds them). `redeploy.sh` therefore builds and checks everything first, then shows the
players "System update in: 0:30", waits until all are logged out and saved, rolls, and opens the logins again (`tools/system-update.sh`, through
`kubectl exec` in the game pod). Nobody connected: no wait. Nothing to roll out: no countdown. It reaches everybody on that world, also players of the
regular webclient. `UPDATE_SECONDS=60` changes the time. A game server without `packages/server/src/system-update-cli.ts` cannot count down: the script
then stops if somebody is in the world, unless `WITHOUT_COUNTDOWN=1`. The game server's own rollout: `scripts/deploy/roll-game.ts` in the server
repository, never a bare `kubectl set image`.

Hashed bundles of earlier deployments stay in the image for 30 days, so
open pages keep working. Roll back with `kubectl -n 2010scape-webclient rollout undo deploy/2010scape-ts-client` (three images are kept).

## How it is built
```
browser --HTTPS/WSS :8470--> OrbStack LoadBalancer --> Envoy (Gateway) --HTTPS--> pod: web (tools/official-proxy.ts)
                                                              --loopback--> pod: relay (tools/relay.ts) --TCP--> 2010scape-game:43594
```
- **Envoy:** the cluster already runs the Envoy Gateway controller (v1.10.0), so `gateway.yaml` only declares our own GatewayClass, Gateway,
  HTTPRoute and policies; the controller creates a dedicated Envoy for them in `envoy-gateway-system`. Other projects' Gateways are not shared.
  Envoy re-encrypts to the pod and verifies its certificate (BackendTLSPolicy), because `official-proxy.ts` only speaks HTTPS. Request timeout
  is off and the stream idle timeout is 1 h (default 5 min) for the long-lived sockets.
- **Persistent access:** the Gateway's Service is a `LoadBalancer`; OrbStack itself listens on `*:8470` of the Mac for it, so there is no
  `kubectl port-forward` or LaunchAgent to keep alive. It needs OrbStack's "expose services" and "expose ports to LAN" settings (both on).
  It is back whenever OrbStack is running; OrbStack is currently not set to start at login (`orb config set app.start_at_login true`).
- **Image:** `2010scape-ts-client:<commit>-<time>`, built into OrbStack's Docker, `imagePullPolicy: Never`, never pushed. It holds the static
  client, the two bundled scripts and the ignored overlay pack (`local/mobile-assets`). No game cache: the client gets it from the server (JS5).
- **TLS:** the script signs a leaf with the CA key on the Mac (read in place); only the leaf key and public certificates go into Secret
  `2010scape-ts-client-tls` and ConfigMap `2010scape-ts-client-ca`. Local copies are in ignored `local/k8s/tls/`. 397 days; renewal is by hand
  (`cert`, or any `deploy`). `EXTRA_SANS="DNS:x,IP:y"` adds names.
- **Several worlds:** the client opens `/socket?world=<id>` for the world picked in the lobby and the relay maps the id with `WORLDS` in
  `app.yaml` (one entry per world of the server's `deploy/worlds.json`). An unlisted id is refused. The lobby and JS5 always use `TARGET`, the
  members world. A deployment of this client counts down in every running world, because the relay carries all of them.
- **Reused read-only:** ConfigMap `2010scape-client-public-keys` (public login and JS5 moduli) and Secret `2010scape-game-keys` (map keys; the
  relay publishes only the title scenes'). If the game's RSA keys change, that ConfigMap must change too, then restart this Deployment.

## Server
Needs revision 623, the two public keys and TCP 43594 (JS5, lobby and world logins all use it). On 2026-12-22 the server was `2f44ca3d`. It lacks
the "Stay logged in" extension (`88e2a2f7`) and the other fixes of `claude/server-parity-fixes`: it answers 10 to the extended login block,
and the client then logs in the ordinary way and remembers nothing. `check` prints whether the server supports it.

## Checks and limits
- `check` validates TLS for every name against the CA, then runs `deploy/k8s/probe.ts`: page and bundles, `/config.json`, the signed cache index
  over WSS and the lobby login handshake with an empty name, which the server refuses (3) before it looks at a save. **A login with any unused
  name creates a save in the live world**, so no script logs in; lobby and world entry here need a player.
- Client addresses are lost: OrbStack hands every connection to Envoy as `192.168.194.1`, so `X-Forwarded-For` is the same for all players.
  Per-IP limits in the proxy, relay or server would count everyone here as one client.
- `/logs` (access and device diagnostics) is an emptyDir: `kubectl -n 2010scape-webclient exec deploy/2010scape-ts-client -c web -- cat /logs/diag.log`.
  It is lost with the pod.

## Remove
```
kubectl -n 2010scape-webclient delete gateway,httproute,backendtlspolicy,clienttrafficpolicy,deploy,svc,secret,configmap -l app.kubernetes.io/part-of=2010scape-ts-client
kubectl delete gatewayclass 2010scape-ts-client
```
