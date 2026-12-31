# 2010scape-ts

A browser client, written in TypeScript, for a revision-623 (October 2010) 2010scape server. It runs the original interfaces and client scripts from
the game cache, renders the world with WebGL2, and works on desktop and touch devices.

**This repository contains no Jagex code or assets.** You supply your own revision-623 cache and map XTEA keys, on the server side.

## Features

- Login screen, lobby, world, instanced regions, native interfaces (CS2), menus, chat, audio and world map.
- WebGL2 3D renderer with a reduced "Safe" mode (`?quality=safe`); 2D interfaces are drawn with Canvas2D.
- Real 623 protocol (JS5, RSA login, ISAAC), carried over a WebSocket to TCP relay.
- The cache is downloaded from the server once and kept on the device ([docs/CACHE.md](docs/CACHE.md)).
- Mobile layout with touch controls, installable as a PWA.
- RuneLite-style plugins ([docs/PLUGINS.md](docs/PLUGINS.md)).

Parity with the original client is not complete. Known gaps are listed in [docs/PARITY-STATUS.md](docs/PARITY-STATUS.md).

## Requirements

- [Bun](https://bun.sh)
- A browser with WebGL2
- A compatible revision-623 server. The client is developed against [nrylov/2010scape](https://github.com/nrylov/2010scape), which is currently a
  private repository and not publicly available. Another server must speak the same 623 JS5 and game protocol over TCP.
- From the server: its TCP address, its RSA keys (a JSON file of the form `{"js5":{"modulus","exponent"},"login":{"modulus","exponent"}}`) and,
  for the animated 3D login background, the map XTEA keys (`[{"mapsquare": n, "key": [4 ints]}, ...]`).

Keep caches, keys, certificates and other private files under `local/`, which is ignored by Git. The server holds the cache; the client fetches it
over JS5, so you do not copy it into this repository.

## Build

```sh
bun install
bunx vite build          # writes dist/
```

## Run

Start your game server first (see its own documentation). Then, from this directory, start the relay:

```sh
TARGET=<server-host>:<game-port> \
RSA_JSON=local/rsa.json \
XTEA_PATH=local/623keys.json \
RELAY_PORT=8081 bun run relay
```

In a second terminal, serve the built client:

```sh
RELAY_PORT=8081 PREVIEW_PORT=8080 bunx vite preview
```

Open `http://localhost:8080/` and log in. Account creation and password rules are the server's.

For development with hot reload, use `RELAY_PORT=8081 WEB_PORT=8080 bun run dev` instead of the preview server.

## Configuration

The browser has no server address setting: it connects to the origin it was loaded from (`/config.json` and `/socket`), and that server forwards to
the relay. The relay has one fixed target.

### Relay (`tools/relay.ts`)

| Variable | Meaning |
| --- | --- |
| `TARGET` | Game server as `host:port`. Required. |
| `RSA_JSON` | RSA key file. Only the moduli and exponents of `js5` and `login` are published, at `/config.json`. Needed to log in. |
| `XTEA_PATH` | Map key file. Optional; only the keys for the login-screen scenes are published. |
| `RELAY_PORT` | Listening port on `127.0.0.1` (default `59320`). |
| `PROXY_PROTOCOL` | `1` sends each player's address to the server (PROXY protocol v2). The server must support it and trust the relay, or it will close connections. |
| `PROXY_SECRET` | Shared secret for the above; must match the server's. |
| `TRUSTED_PROXY_CIDRS` | Peers whose `X-Forwarded-For` is believed (default: loopback). |

### Vite (`vite.config.ts`)

`RELAY_PORT` (where to proxy), `WEB_PORT` (dev server, default `59330`), `PREVIEW_PORT` (default `59331`) and `PREVIEW_HOST` (default `127.0.0.1`).

### URL options

`?quality=safe|high`, `?mobile=1|0`, `?mode=` (display mode), `?fps=1`, `?debug` (status line), `?nosw` (no service worker), `?clearcache=1`.

## HTTPS

A page loaded from anywhere but `localhost` needs HTTPS for the service worker, PWA installation and full performance on some mobile browsers.
`tools/official-proxy.ts` serves the built client over HTTPS and forwards `/socket` and `/config.json` to the relay:

```sh
WWW_DIR=dist RELAY=127.0.0.1:8081 PORT=8443 \
TLS_CERT=local/tls/fullchain.pem TLS_KEY=local/tls/key.pem \
bun tools/official-proxy.ts
```

It listens on all interfaces. Bring a certificate your devices trust. It writes access logs and accepts client diagnostics at `POST /__diag`; both go
to `LOG_DIR` (default `local/official/logs`). If a load balancer sits in front, list it in `TRUSTED_PROXY_CIDRS`. Any other HTTPS reverse proxy that
serves `dist/` and forwards those two paths (with WebSocket upgrade) to the relay should also work.

## Controls

| Input | Action |
| --- | --- |
| Arrow keys, or W/A/S/D | Rotate the camera |
| Q / E | Zoom (`wasd-camera` plugin) |
| Enter | Toggle chat typing |
| Alt+P | Plugin settings |
| Alt+Shift+P | Hide or show the plugin sidebar |
| Alt+drag | Move overlays and info boxes |
| Ctrl+Shift+F | FPS meter |
| Ctrl+Shift+K | Cache panel |

On touch devices: tap to act, long-press for the menu, drag to turn the camera and pinch to zoom. Camera inversion, list dragging and other options
are in the on-screen **More** menu.

## Mobile and PWA

Phones and tablets get the mobile layout automatically; override it with `?mobile=1|0` or in the **More** menu. Over trusted HTTPS (or on
`localhost`), a production build can be installed: from the address bar in desktop Chrome or Edge, from the browser menu on Android, or with
Share → Add to Home Screen in iOS Safari.

An optional overlay icon pack can be placed in `local/mobile-assets/` (see `tools/import-mobile-assets.ts`). Without it the client draws its own icons.
Check the licence of any artwork you import before distributing it.

## Plugins

Plugins can draw overlays, add side panels and change menus. The sidebar lets you enable, configure, export and import them, and load your own from a
file, URL or pasted source. Only load code you trust: the sandbox for pasted code is not a security boundary. The API and the shipped plugins are
documented in [docs/PLUGINS.md](docs/PLUGINS.md).

## Deployment

`deploy/k8s/` contains a Dockerfile, manifests (app and Envoy Gateway) and a redeploy script. They are one specific setup, with fixed namespace,
resource names, port and certificate handling: treat them as examples and adapt them before use. See [docs/ORBSTACK.md](docs/ORBSTACK.md).
[docs/OFFICIAL-INSTANCE.md](docs/OFFICIAL-INSTANCE.md) describes a persistent single-machine instance on macOS (`tools/official.sh`).

Do not publish an image that contains assets you have no right to redistribute.

## Tests

```sh
bun run check         # type check and unit tests
```

Unit tests that need a game server or its cache are skipped when these are unavailable.

The browser flows (`bun run check:all`, `bun run check:full`) use Playwright WebKit and a running stack with a disposable test server.
`tools/demo.sh` creates such a stack from a checkout of the server repository, including its cache and keys:

```sh
SCAPE_REPO=/path/to/2010scape tools/demo.sh
bun run check:all
tools/demo-stop.sh
```

The script uses the fixed ports written in it, so only one demo stack can run at a time. The flows look for WebKit at a macOS Playwright path; set `WEBKIT` to the location of your
`pw_run.sh` otherwise, and `BASE` to test another URL.

## Licence and attribution

AGPL-3.0-only; see [LICENSE](LICENSE). Code under `src/cache` and `src/net` is copied from the project-authored 2010scape-client, itself AGPL-3.0.
The UI layer is ported from 2010scape-tsps `client/rs623` (AGPL-3.0; see that repository's notices). Parts of the audio code carry the BSD 2-Clause notice in
`src/audio/TSPS-LICENSE.txt` (dennisdev, xrsps).

This project is not affiliated with or endorsed by Jagex.
