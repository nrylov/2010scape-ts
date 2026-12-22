# 2010scape-ts

TypeScript browser client for the revision-623 2010scape server. See docs/REQUIREMENTS.md and the research report
in ~/Repositories/2010scape-client-research/REPORT.md. License: AGPL-3.0-only (code under src/cache and src/net is
copied from the project-authored 2010scape-client, itself AGPL-3.0).

## Milestone 1 probe (JS5 + cache)
`bun tools/js5-probe.ts <host> <port> <rsa.json>` does the real 623 JS5 handshake over TCP, verifies the RSA/Whirlpool
signed master index, fetches every archive's reference table (CRC + Whirlpool checked) and decodes sampled groups.
Test server: a scratch copy of 2010scape HEAD under local/server-src (git archive, ignored) with its own fresh
keys/data dir, on ports 59310/59311 (it also binds 40000+WORLD_ID=40007). Never use the owner's ports.

## Milestone 2 demo (login screen)
`tools/demo.sh` starts the isolated stack, then open http://127.0.0.1:59330/ (`?debug` keeps the status line).
`bun tests/login-screen.ts` drives it in the local Playwright WebKit build and writes local/login-webkit.png.
The page loads the cache over JS5 through the relay, verifies the signed master index, and runs the original
cache interfaces 744/596 with the CS2 VM. Known gaps: 2D widgets are painted with Canvas2D (GPU painter pending),
3D animated title scene (milestone 4), login button does not log in yet (milestone 3), no audio, no chat.
UI layer is ported from 2010scape-tsps `client/rs623` (AGPL-3.0, see that repo's notices).

## Demo (login -> world)
`tools/demo.sh`, then open http://127.0.0.1:59331/ . Log in with any new username and a password of 8+ characters
(the scratch server creates accounts on first login). Arrow keys or WASD rotate the camera (Enter toggles chat typing,
Q/E zoom), `?quality=safe` selects the reduced graphics mode. **Ctrl+Shift+F** (or the `fps-meter` plugin, or `?fps=1`) toggles an fps / dropped-frame overlay on the login screen and in game; the choice persists in `rs623-prefs`. **Plugins**: a RuneLite-style sidebar on the right edge (login screen and game; the game is narrowed to fit beside it, in fixed and resizable mode). Its toolbar has the plugin configuration (gear, or **Alt+P**: search, switches, per-plugin settings, key-conflict warnings, export/import, loader) and the panels plugins add (XP Tracker, Ground markers); **Alt+Shift+P** or the `»` button hides it. Shipped: mouse tooltips, status indicators (potion timers, boosted levels), XP tracker, tile indicators, ground markers, WASD camera, view distance, shift-drop, FPS meter and more; Alt+drag moves overlays and info boxes. See docs/PLUGINS.md. `bun tests/demo-flow.ts` runs the same flow in WebKit.

## Cache
The game cache is downloaded once and kept on the device (OPFS `.2010scape/` in the genuine Jagex store format, IndexedDB fallback, optional disk folder on Chromium; service worker for the bundles). `?clearcache=1`, Ctrl+Shift+K panel. See docs/CACHE.md.

## Tests and checks

- `bun run check` - typecheck + all unit tests (`tests/*.test.ts`); no stack needed.
- `bun run check:all` (`tools/check.sh`) - the above plus the core WebKit flows, run serially against the running demo stack
  (`tools/demo.sh`, preview http://127.0.0.1:59331/, override with `BASE=`): login boot, login -> lobby -> world, movement, menus, chat,
  one fight, display modes. `bun run check:full` (`tools/check.sh --full`) runs every maintained flow.
- Flow sets and per-flow timeouts live in `tools/flow-sets.ts`; `bun tools/run-flows.ts [--set core|full] [name[:seconds]...]` runs a
  subset. A flow passes when it exits 0, prints at least one `PASS` line and no `FAIL` line; failed flows get one retry (dist may be
  rebuilding). The runner never starts, stops or rebuilds the stack; build with `tools/build.sh`.
- Writing a flow: `import { launch, openGame, enterWorld, check, main } from './helpers/login.ts'` (`tests/helpers/login.ts`). `enterWorld`
  logs in through the real UI (title -> lobby -> "Click here to play", or directly with `directlogin=1`) using coordinates relative to
  the 765x503 frame, and waits on host/game state, not sleeps. `check(name, ok)` prints `PASS`/`FAIL`; wrap the body in `main()` for
  a timeout, exceptions -> FAIL and a non-zero exit. Plain top-level scripts that import the helper get an implicit verdict (uncaught error or
  page error -> FAIL, clean end -> `PASS smoke`).
- Scratch scripts named `tests/_*.ts` are excluded from tsc and from every set. Diagnostic/screenshot tools (fps, perf, flicker-*,
  media-*, ref-shot, worn-models-*, npc-facing-*, ...) are not flows and are not run by the checks.

## Status (2026-12-19)
Working in the demo: original login screen (cache widgets + CS2), real RSA/ISAAC login, native game frame and all side
tabs, chat (type/send/echo), 3D Lumbridge region (terrain, locs, textures), players/NPCs with animations, minimap,
click-to-walk, WASD/arrow camera plugin, high/safe quality (`?quality=safe`).
Boot shows the original loading sequence (AWT bar, then the cache loading screens with "Checking for updates" / "Fetching Updates" stages driven by real load progress) and reveals the login screen only once its animated 3D title scene (cache camera splines) is fully loaded (`bun tests/loading-flow.ts`; docs/PARITY-PLAN.md "Boot loading screen"); entity right-click menus (NPC/object/ground item) work.
Known gaps: lobby screen (login goes straight to the world); WebGL painter for the 2D UI
(Canvas2D today); audio; item icons and model widgets in interfaces; entity menu options (attack/talk/take) and
object picking; dynamic/instanced regions and upper planes; HD lighting/water/sky/shadows not verified against the
original; mobile layout. See docs/RENDERER.md for the renderer's own list. Frame time numbers are headless WebKit on
an Apple GPU only.
