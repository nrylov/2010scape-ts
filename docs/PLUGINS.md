# Plugin API (W16)

RuneLite/Scorpia-style plugins for the 623 web client. A plugin is a plain object (or class instance) with metadata and optional hook
methods; the host (`src/plugins/`) dispatches to enabled plugins only, isolates their errors and gives each one a private
`PluginContext` in `start(ctx)`. Types: `src/plugins/api.ts` (the contract), `manager.ts` (registry/dispatch), `host.ts` (glue to the
running game), `world-api.ts` / `observer.ts` / `overlay.ts` / `menu-api.ts` (implementations), `loader.ts`, `panel.ts`, `settings.ts`.

```ts
export default {
  id: 'my-plugin', name: 'My plugin', version: '1.0.0', tags: ['overlay'], description: '...',
  dependencies: [], enabledByDefault: false,
  config: [{ key: 'range', type: 'number', label: 'Range', default: 8, min: 1, max: 20, integer: true }],
  start(ctx) { ctx.on('skill', e => ctx.log(`${e.name} +${e.gained}`)); },
  onRender(g) { for (const n of this.ctx.world.npcs({ within: 8 })) { const p = g.actorToScreen({ kind: 'npc', index: n.index, local: false }); if (p) g.text(n.name, p.x, p.y - 20); } },
};
```

## Hooks (optional methods)

| Hook | Called | Notes |
| --- | --- | --- |
| `start(ctx)` / `stop()` | on enable / disable | subscriptions made with `ctx.on` end automatically at stop |
| `onKeyDown/onKeyUp(key)` | window capture, before the game | return `true` to consume; `key.typing` is true while chat/prompt text entry owns the keyboard |
| `onMouse(m)` | down/up/move/wheel, before the game | return `true` to consume (game and interfaces never see it). `inScene` = pointer inside the 3D viewport rectangle, `overUi` = an interface or open menu is under it, `tile` = tile under it. Events on the plugin panel are never delivered |
| `onTick(dt)` | every 20 ms | real elapsed time |
| `onCameraUpdate(dt)` | every frame, before the built-in camera step | return `true` to claim; use `ctx.setCamera` |
| `onRender(g, dt)` | every frame after the 3D scene | draw with `g.ctx` (2D context) over the viewport in native pixels (`g.width` x `g.height`); canvas state is saved/restored around each plugin |
| `onMenu(entries)` | when a scene menu is built | top row first (index 0 = left click). Mutate in place or return a new list; a throwing plugin leaves the menu untouched |
| `onMenuReorder(entries, info)` | after the client built and reordered a menu for the pointer, before the left-click default / hover text / right-click menu | additive. `entries` top row first, ending with Cancel; mutate or return a new list (throwing restores it). `info = {modifiers: {shift, ctrl, alt}, pointer: {x, y}, targetMode}`; modifiers are read from the DOM key/mouse events at that moment (ctrl includes Cmd), `targetMode` = a "Use X ->" selection is active. Covers interface entries (inventory, bank...) and, over the 3D view, the combined list. May run several times per hover/click: keep edits idempotent. Interface entries carry `widgetId`, `group`, `component`, `slot`, `op` (1..10) next to `itemId`/`targetName`/`action`. Promoting an op 6..10 entry (action 1007, e.g. the inventory's Drop, op 8) to the top turns it into a plain op so the left click runs it (the client would only open the menu); the +2000 de-prioritisation is lifted as for `onMenu`. Changing the modifier refreshes the hover text at once |
| `onServerPacket(op, body)` | after the client world applied it | read only |
| `onClientPacket(op, body)` | before a packet is sent | read only (see policy) |
| `onLogin()` / `onLogout()` | world entered / left | also `login`/`logout` events |
| `onConfigChanged(key, value)` | a config field changed | panel or plugin write |

## Context (`ctx`)

- **camera**: `ctx.camera` `{yaw, pitch, zoom}` (yaw/pitch 0..2047 units), `setCamera(patch)`, `cameraLimits`, `setCameraLimits(patch)`. Writes are clamped
  to the limits; plugins may only narrow them within `CAMERA_BOUNDS` (pitch 128..384, zoom 0.45..1.6, the original client's own); a plugin declaring `capabilities: ['extended-camera']` may widen zoom to `CAMERA_EXTENDED` (0.25..4). Zoom divides the orbit distance (below 1 = further away, above 1 = closer), so projection, picking and the minimap follow the real eye pose.
- **events** `ctx.on(name, fn)` (typed in `PluginEvents`): `gameTick` (every server cycle, 600 ms, from the PlayerInfo packet), `hitsplat`, `skill`
  (level/xp, `gained`; the login burst only sets the baseline), `inventory` (per slot before/after), `chat` (`type` = original chat type, `kind`),
  `npcSpawn/npcDespawn`, `playerSpawn/playerDespawn`, `locSpawn/locDespawn`, `groundItemSpawn/groundItemDespawn`, `interact` (a menu entry was chosen:
  `id`, `option`, `target`, `action`; scene and widget entries), `animation`, `varp`, `varbit` (with previous value when known), `script` (a CS2 script
  was started by the interface runtime), `widgetChanged` (interface revision, checked once per game tick), `login`, `logout`.
  Baselines are kept even with no listener, so a plugin enabled later only sees later changes; use the queries below for current state.
- **world** (read-only copies): `player()`, `players(q)`, `npcs(q)`, `groundItems(q)`, `locs(q)` with `q = {within, name, id, plane}`; `npcDef/itemDef/locDef(id)`
  (names/levels/options; undefined while the cache definition is still loading, the first call starts the load), `inventory(key)`, `varp`, `varbit`, `level`, `xp`, `skillName`.
- **widgets** (read-only): `get(group, component)`, `find({group, component, contentType, type, text, name, visibleOnly})`, `children(id)`, `isOpen(group)`.
  A `WidgetView` has text, sprite, item, own `hidden` and effective `visible` (ancestors considered), layout rectangle and options. Views are copies.
- **menu helpers**: `find/remove/setLeftClick/swap/move/add/idOf`. Entry ids are `<kind>:<option slug>` (`npc:attack`, `npc:talk-to`, `npc:bank`, `ground:take`,
  `loc:open`, `player:trade-with`, `examine:examine`, `walk:walk-here`, `use:use`, `external:<slug>` for added ones); `kind`, `targetName`, `key` (entity index / loc id),
  `tileX/tileY` are filled for built-ins. If a plugin promotes an entry the client had de-prioritised (action + 2000, e.g. Attack on a far stronger NPC) to
  the top, the penalty is lifted so the left click really performs it. Entries with codes >= 1000 (Examine, Cancel...) still sort below by the client's rule.
- **overlay graphics** `g`: `ctx`, `width`, `height`, `tileToScreen(x, y, heightAboveGround)`, `tileCenterToScreen`, `tilePolygon`, `actorToScreen(ref, 'head'|'center'|'feet')`,
  `text(str, x, y, style)`, `tile(x, y, stroke, fill)`. Coordinates are tiles (fractional allowed), results are overlay pixels or `undefined` behind the camera.
- **render** `ctx.render.get/set/reset`: `{drawDistance, fogScale, fogEnabled}` of the 3D view, applied the next frame. `drawDistance` is the far plane / cull distance in tiles from the eye: `0` = the original (29 tiles, 22 in low detail), else 16..104 (clamped; 104 is the loaded scene width, nothing exists further and streaming more regions is not implemented). `fogScale` 0.25..4 multiplies fog start/end (end = draw distance x scale; 1 = original GL values exactly); `fogEnabled` true/false forces fog, `undefined` = the preset. Shared by all plugins (last write wins); defaults leave the renderer untouched.
- **mouse()**, **isTyping()**, **log()**, **config** (below), **unsafe** (below).

## Lifecycle and registry

`manager.register(plugin)`; metadata: `id` (letters, digits, `-_.`), `name`, `description`, `version`, `author`, `tags`, `dependencies`, `enabledByDefault`, `config`, `capabilities`.
- **Load order** is registration order, adjusted so dependencies come first; dispatch uses the same order. A plugin whose dependency is missing waits and starts when it appears.
- **Enable/disable at runtime**: `setEnabled(id, on)`. Enabling enables dependencies; disabling disables dependents. The choice persists (`rs623-plugin:<id>:enabled`).
- **Error isolation**: every hook call is wrapped. Each plugin has an error counter (`list()[i].errors`, `lastError`). 5 failures within 10 s (`manager.errorPolicy`)
  auto-disable it (not persisted; re-enabling resets the counter). A failing `start` leaves it disabled. A throwing `onMenu` restores the menu as it was.
- **Config**: schema of typed fields (`boolean`, `number` with min/max/step/integer, `string` with maxLength/multiline, `select`, `color`). Values live in `ctx.config`
  (a live object; writes validate, clamp and persist to `rs623-plugin:<id>:config`); invalid stored values fall back to the default.
- **Settings panel** (`panel.ts`, helpers in `settings.ts`): a small "PLUGINS" handle on the left screen edge (login screen and game; turns red when a plugin has errors) or **Alt+P**; Escape closes it. Overlay only (fixed position, never resizes the canvas); its DOM is built on first open, so a closed panel costs the handle, one window key listener (Alt+P/Escape) and a badge refresh. Open/closed state, page, search and tag filter persist in `rs623-plugins:ui`.
  - **List**: search (name, description, tags, author), tag chips plus `enabled`, switches, status badges (ON, WAITING, N ERRORS/FAILED, KEY CONFLICT, RESTART NEEDED, LOADED).
  - **Settings page** per plugin: version/author/dependencies, switch, controls from the config schema (number with min and max = slider + numeric box applying live, toggle, select, colour picker + hex, text, key capture), per-field and whole-plugin reset, error text with **Disable plugin** / **Clear error**, key-conflict warnings, "Restart plugin" hint.
  - **Backup & install** tab: Export (JSON in a box, Download), Import (paste or file; unknown plugins skipped, values clamped), Reset all (config and enabled state; loaded plugins stay), and the loader below.
  - Additive schema/metadata for the UI: `ConfigField.ui: 'key'` (value is a `KeyboardEvent.code`, `'None'` = unbound; select fields keep their allowed options), `ConfigField.restart: true` (read only in `start`: the panel offers to restart the plugin when it changes while running), `PluginMeta.keys` (fixed bindings). Two **enabled** plugins claiming the same key (fixed or configured) are flagged on both. `PluginManager.clearErrors(id)` is new.
  - Plain DOM on `document.body` in a brown stone palette (not original sprite art). Keys typed into the panel never reach the game; with the panel closed nothing but Alt+P is intercepted.

## Packet policy (owner question Q6 is open)

Plugins are **read-only observers** of packets by default: `onServerPacket`/`onClientPacket` see opcode and body, nothing more. The opt-in is
`manager.policy.unsafePackets` (default `false`, in `PluginManager`; flipping it is the one-line decision). Even then a plugin must declare
`capabilities: ['unsafe-packets']`; only then does `ctx.unsafe.sendPacket(op, body)` exist and does `onClientPacket` returning `'drop'` cancel the packet.
Without the policy, `ctx.unsafe` is `undefined` and drop requests are ignored. The panel footer states the current policy.

## Dynamic loading (`loader.ts`)

The panel's "Backup & install" tab (URL, pasted source or a `.js` file read as an ES module; always a clear warning, trusted modes ask for confirmation) (or `addDynamicPlugin(manager, {kind, source, mode, autoload})`):
- **Pasted code, sandboxed (default)**: the source is a function body that `return`s a plugin object or calls `definePlugin({...})`. It is evaluated with
  `window, document, globalThis, self, localStorage, fetch, XMLHttpRequest, WebSocket, Worker, navigator, location, Function, Reflect, Proxy...` shadowed to `undefined`, and sources using
  `import(`, `.constructor`, `__proto__`, `Function(` or `eval(` are rejected. **This is best effort, not a security boundary**: hooks run synchronously in the page realm
  (they must, to mutate menus and draw each frame), so a determined script can escape. The plugin gets only `ctx` (which has no DOM, network, storage or packet-send access).
- **Pasted ES module / module URL (trusted)**: `export default {...}` (or `export const plugin`), imported with full page privileges; the panel asks for confirmation.
  URLs must be http(s) or same-origin (cross-origin needs CORS). Only load code you trust.
- Loaded plugins start **disabled**; enable them in the list. "Load at startup" stores the source in `localStorage` (`rs623-plugins:dynamic`) and re-loads it on the next start; "Remove" forgets it.
- Limits: 200 kB per plugin; no remote code is ever fetched automatically; a sandboxed plugin that throws is isolated like any other.

## Shipped plugins (`src/plugins/samples/`)

| id | Default | Shows |
| --- | --- | --- |
| `wasd-camera` | on | keys, camera, camera limits, config schema |
| `menu-swapper` | off | `onMenu`, entry ids, `setLeftClick` (Attack on NPCs, Bank on bankers, custom `Option@Target` rules) |
| `xp-tracker` | off | `skill` event, `onRender` text/boxes, per-hour rate, config |
| `npc-info` | off | `world.npcs` + defs, `actorToScreen`, `tile`, `hitsplat` event hit tracker |
| `view-distance` | off | zoom beyond the original range (0.25..4, configurable limits, mouse wheel over the 3D view only, hotkeys `=`/`-`/`0` configurable, smoothed, remembered) and draw distance / fog multiplier / fog on-off. Enable it in the plugin panel (Alt+P); disabling restores the original limits and renderer |
| `shift-drop` | off | `onMenuReorder` with modifiers: hold Shift (or Ctrl/Alt) and left-click an inventory item to run its own **Drop** option (hover text reads `Drop <item>`). Config: modifier key, mode (`hold-to-drop`, `drop-unless-held` = reverse, `always`), never-drop name list (comma separated, trailing `*` prefix), also bank-side inventory (763) / deposit box (11). Items without a Drop option (Destroy, Release, Use-only) and `Use X ->` target mode are untouched; dragging is unchanged (a drag never runs the default entry). The original 623 client has no shift-drop (shift only matters for the debug `shiftclick` console command and key bindings); Ctrl-click means run in the original, so Shift is the default. Bank views normally offer no Drop, so the bank setting only matters where one exists |
| `fps-meter` | off | overlay with fps, frame ms, worst frame and dropped frames over 5 s; enabling the plugin = showing it. Same state as **Ctrl+Shift+F** (works on the login screen too) and `?fps=1` (forces on, not persisted). Persisted as `fps` in `rs623-prefs`. Implemented in `src/ui/fpsMeter.ts`; costs only a keydown listener while off |

## Host wiring (what was added outside `src/plugins/`)

- `src/game-view.ts`: creates `PluginHost` (overlay layer, packet/mouse/interaction taps), calls `host.layout/frame/hookWorld/dispose`, emits public chat, `plugins.login()` on show.
- `src/main.ts`: registers the shipped plugins, creates the panel and restores remembered dynamic plugins.
- `src/ui/input.ts` (`Input.reorder`), `src/ui/Rs623Ui.ts` (`refreshMenuHover`, scene-entry reorder) and `src/plugins/menu-reorder.ts`: the `onMenuReorder` chain; `host.ts` sets `input.reorder` and tracks modifiers.
- `src/menu/index.ts`: plugin entry views carry ids (`entryView`), and the de-prioritisation lift above.
- `PluginHost` wraps `session.send`, `ui.input.perform`, `runtime.script` and the world's `onHit/onObject/onVar` callbacks (restored on dispose).

## Tests

`tests/plugins.test.ts`, `plugins-settings.test.ts` (export/import/conflicts), `plugins-lifecycle.test.ts`, `plugins-api.test.ts`, `plugins-samples.test.ts` (unit, `bun test tests/plugins`) and `tests/view-distance-flow.ts` (zoom/draw-distance screenshots, picking, wheel gating, fps), `tests/plugins-shift-drop.test.ts` (menu hook ordering, modifiers, items without Drop), `tests/plugins-shift-drop-flow.ts` (WebKit: panel entry, Shift+click drops, plain click wields; `local/shift-drop-*.png`), `tests/plugins-flow.ts`
(WebKit, live world, screenshots `local/plugins-*.png`; run with `bun tests/plugins-flow.ts`) and `tests/plugins-ui-flow.ts` (panel UI on the login screen and in game, screenshots `local/plugins-ui-*.png`).

## Known limits

- `inScene` for pointer events is the viewport rectangle; an interface or open menu drawn over it still counts as "in scene".
- `widgetChanged` is polled per game tick (max 200 events per tick) and reports interface revisions, not individual field diffs.
- `locs()` includes static locs only for loaded squares and relies on the scene's pick data; `locSpawn/Despawn` events cover server changes only.
- Chat `type` is the client chat type number; `kind` names only game (0) and public (2).
- Interact events for widget entries have `kind` derived from the action code (`widget`), without an option-based id beyond `<kind>:<slug>`.
