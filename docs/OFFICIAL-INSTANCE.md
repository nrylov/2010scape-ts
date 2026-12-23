# Official (persistent) instance

A long-running, isolated instance of this client over HTTPS (iOS needs a secure context for full GPU/JIT use).

- **URL: `https://192.168.50.100:8460/`** (also `https://macstudio.local:8460/`, `https://localhost:8460/`; `/mobile`-style layouts are chosen by the client itself).
- Ports (all free when chosen; override with `OFFICIAL_PORT`, `OFFICIAL_GAME_PORT`, `OFFICIAL_HTTP_PORT`, `OFFICIAL_RELAY_PORT`, `OFFICIAL_WORLD_ID`):
  8460 HTTPS+WSS (0.0.0.0, LAN), 8461 + 40008 scratch 623 server (127.0.0.1), 8462 server HTTP, 8463 WS relay (127.0.0.1).
  It never uses 43594/40001/43595/43596, 5496x, 5931x/5932x or the demo stack (59310/59320/59331).
- State lives in ignored `local/official/` (`data/` accounts+RSA keys, `lp/`, `tls/`, `www/` snapshot of `dist`, `logs/`, `pids/`).
  The world is a **scratch** server (code from `local/server-src`, cache from `~/Repositories/2010scape/local/cache`, read-only), not the owner's world.

## Operate
```
tools/official.sh start      # build (tools/build.sh) + snapshot dist -> www, issue/renew cert, start server+relay+proxy
tools/official.sh deploy     # rebuild + refresh www only (static files; no restart; old hashed assets stay for open sessions)
tools/official.sh status | stop | restart | logs [server|relay|proxy|super]
tools/official-launchd.sh install|uninstall|status   # LaunchAgent com.2010scape-web.official
bun tools/official-check.ts https://192.168.50.100:8460/ ignore   # WebKit login -> world check
```
`stop` and `restart` first show the players "System update in: 0:30" (world and lobby), then log them out and save; at once when nobody is connected.
`restart` builds before that. `UPDATE_SECONDS=n` changes the time; `WITHOUT_COUNTDOWN=1` is needed when the running server is too old for a countdown and
has players. `deploy` (static files) interrupts nobody. The commands go over `local/official/control.sock` (mode 0600). SIGTERM to the agent counts
down too; launchd kills a job after its `ExitTimeOut`, so an agent installed before 2026-12-23 (20 s) needs `official.sh stop`, then `official-launchd.sh uninstall` and `install`,
once (60 s). Manual use: `cd local/server-src && CONTROL_SOCKET=../official/control.sock bun packages/server/src/system-update-cli.ts status`.

`start`/`stop` go through the LaunchAgent when it is installed. The agent runs `tools/official.sh run` (no build) with `KeepAlive`, so the stack
survives closing terminals/Claude sessions and crashes, and starts at login. It is isolated to this instance (own label, ports and directory).
A LaunchAgent lives in the user's GUI session: it does not run while the Mac is logged out (needs a root LaunchDaemon, deliberately not installed).
The server code is `local/server-src` (shared scratch checkout); restart after changing it.

## Install as an app (PWA)
- `public/manifest.webmanifest` (start `/`: phones and tablets get mobile mode by detection, desktops the desktop client; More → Mobile mode overrides),
  `display` standalone with `display_override` fullscreen (Android immersive), any orientation.
- Icons are an original compass rose drawn by `tools/pwa-icons.ts` and rendered at build time (`/icons/*`, `/apple-touch-icon.png`); no image is committed.
- Install: Chrome / Edge (desktop) from the address bar or the sidebar's ⤓ button; Android Chrome from More → Install app or the browser menu;
  iOS Safari Share → Add to Home Screen. A home-screen icon added before this manifest keeps its old settings: remove and add it again.
- **The device must trust the CA first.** With a certificate warning (even after "proceed anyway") the service worker does not register and Chromium
  offers no install. Android: Settings → Security → Encryption & credentials → Install a certificate → CA certificate, with `~/.lan-tls/ca.pem`
  (public certificate only, never `ca.key`). macOS: add it to Keychain Access and set "Always Trust"; Windows: import into Trusted Root
  Certification Authorities. iOS: install the profile, then enable it under General → About → Certificate Trust Settings.
- Updates: the page, `sw.js`, manifest and icons are served `no-cache`; the service worker asks the network first for the page, so a deploy shows on
  the next start (on a link slower than 3 s: the start after).
- Check: `WWW_DIR=<served dir> SPKI=<leaf key hash> bun tests/pwa-flow.ts https://localhost:PORT/` (cached Playwright Chromium), `tests/pwa.test.ts`.
  Not verified on real devices: the install itself, the installed window/fullscreen and safe areas, and whether Android builds a full WebAPK or a
  plain home-screen shortcut for a LAN address with a locally signed certificate.

## Device diagnostics
`local/official/logs/diag.log`: one JSON line per beacon from mobile clients (`src/debug/remote.ts`; `sid` = one page load, `k` = load /
prev-crumb / phase / sample / error / rejection / webglcontextlost / worker-fail / pagehide / visibility). `access.log`: page, bundle, worker,
config and socket requests with client IP and user agent. Both are capped at 4 MB (previous file kept as `.1`). Read the last session of a
device: `grep '"ip":"192.168.50.X"' local/official/logs/diag.log | tail -40`.

## Client addresses and login limits
The server limits incorrect logins and connections per address and answers with the original messages 16 and 9 (rules and settings: "Login limits" in
the server's docs/protocol-623.md). The address travels browser -> proxy -> relay -> server; only these hops can set it (`tools/client-address.ts`):

| Hop | Takes the address from | Setting |
| --- | --- | --- |
| `official-proxy.ts` | its socket; from the **last** `X-Forwarded-For` entry only if the peer is a listed load balancer | `TRUSTED_PROXY_CIDRS` (default none) |
| `relay.ts` | the header the proxy (or Vite) on loopback sets | `TRUSTED_PROXY_CIDRS` (default loopback) |
| server | the relay's PROXY v2 preface | relay: `PROXY_PROTOCOL=1`, `PROXY_SECRET`; server: `TRUSTED_PROXY_CIDRS`, `PROXY_SECRET` |

- Update the server first: one that does not know the preface, or does not trust the relay, closes every connection of a relay with
  `PROXY_PROTOCOL=1`. `official.sh` and `demo.sh` set it when `local/server-src` has `packages/server/src/proxy-protocol.ts`.
- With a load balancer in front (Envoy), list its addresses in the proxy's `TRUSTED_PROXY_CIDRS`. It must append the peer it sees to
  `X-Forwarded-For`. If that entry is itself in the range (OrbStack's NAT address), the client is unknown and the server only limits per account.
- A browser on the Mac itself is loopback and counts as unknown too.
- Check: `BASE=... bun tests/login-limit-flow.ts`.

## TLS
- **Proxy:** `tools/official-proxy.ts` (Bun HTTPS + WSS): serves `local/official/www`, proxies `/socket` (WSS -> relay WS) and `/config.json` to the fixed relay,
  `/mobile-assets/` from `local/mobile-assets`. Chosen over Envoy: Envoy is not installed, and a ~70-line same-runtime proxy has no extra install, config or
  daemon; it only exposes the fixed relay, not a general proxy.
- **CA:** the Scorpia LAN development CA, `CN=Scorpia LAN Development CA 2026` (`~/.lan-tls/ca.pem` / `ca.key`, RSA, valid to 2036-11-27, SHA-256
  `8F:BA:1E:5E:...:D2:7A:0B`). The older `2010scape LAN Development CA` expired 2026-11-30 and its key is no longer on disk. The CA key is only read in place to sign;
  it is never copied or printed. Only `local/official/tls/leaf.{key,crt}` (+ public `leaf-chain.crt`) are written here (ignored).
- **Leaf:** RSA 2048 / SHA-256, 397 days (iOS limit 825), serverAuth EKU, CA:FALSE, SANs = `localhost`, `macstudio`, `macstudio.local`, `127.0.0.1`, `::1` and every
  IPv4 on the Mac at issue time (currently 192.168.50.100, 192.168.50.213, 192.168.139.3, 192.168.194.0, 100.67.218.73). Expires 2028-01-21.
- **Renewal / new IP:** `tools/official.sh cert` re-issues when the SAN set changed or <30 days remain (it also runs on every `run`/`start`); `cert --force` forces it. Then `restart`.
- The user's devices should already trust the Scorpia CA (the same `.cer`/mobileconfig as the other LAN services), so the URL should just work. Not verified on a device.

## Verification record (2026-12-20)
`curl --cacert ~/.lan-tls/ca.pem` against 192.168.50.100, macstudio.local, localhost, 127.0.0.1: HTTP 200, verify OK; a client without the CA fails verification (expected).
A Bun WSS client through the proxy got the JS5 handshake reply and pipelined requests. Playwright WebKit (`tools/official-check.ts`, `ignoreHTTPSErrors` because
Playwright's WebKit does not read the macOS keychain and this Mac does not have the CA installed) logged in through the real UI and reached the world over
`https://192.168.50.100:8460` (`isSecureContext` true, drawCalls > 0, 0 console/page errors). No iOS/Android device was used.
