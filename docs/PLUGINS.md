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
| `onKeyDown/onKeyUp(key)` | window capture, before the game | return `true` to consume; `key.typing` is true while chat/prompt text entry owns the keyboard, `key.field` while a DOM text field or the developer console does. Escape is offered to plugins before it leaves chat typing |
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
- **overlay graphics** `g`: `ctx`, `width`, `height`, `tileToScreen(x, y, heightAboveGround, tile?)`, `tileCenterToScreen`, `tilePolygon`, `actorToScreen(ref, 'head'|'center'|'feet')`,
  `text(str, x, y, style)`, `tile(x, y, stroke, fill)`. Coordinates are tiles (fractional allowed), results are overlay pixels or `undefined` behind the camera.
- **render** `ctx.render.get/set/reset`: `{drawDistance, fogScale, fogEnabled}` of the 3D view, applied the next frame. `drawDistance` is the far plane / cull distance in tiles from the eye: `0` = the original (29 tiles, 22 in low detail), else 16..104 (clamped; 104 is the loaded scene width, nothing exists further and streaming more regions is not implemented). `fogScale` 0.25..4 multiplies fog start/end (end = draw distance x scale; 1 = original GL values exactly); `fogEnabled` true/false forces fog, `undefined` = the preset. Fog options (all default to the original, so nothing changes unless set): `fogMode` `original` | `smooth` (wide ramp from `fogStartPct` % of the end) | `edge` (fade only the last `fogEdgePct` % of the draw distance, works with fog off), `fogCurve` `linear` | `smoothstep` | `exponential`, `fogEndTiles` (0 = draw distance; never beyond the far plane in smooth/edge), `fogColor` 0xRRGGBB or -1 = the region's (this is also the sky/clear colour, the 623 GL path has no sky backdrop), `fogExtend` (true = fog follows the draw distance). Applied to terrain, locs, actors, projectiles/effects, water and particles; maths in `src/render/fog.ts`. Shared by all plugins (last write wins); defaults leave the renderer untouched.
- **ui** (`ctx.ui`, `ui-hub.ts`; everything added is removed automatically when the plugin stops):
  - `addOverlay({id, position, draggable, render(ctx2d) => {width, height}})`: a RuneLite screen overlay. `render` draws from (0,0) on a scratch 2D
    context in CSS pixels (max 600x600) each frame and returns the size; the host (`screen-overlay.ts`) shows it in a DOM canvas anchored to the 3D
    viewport (`top-left` below the original mouse-over text, `top-right`, `top-center`, `bottom-left`, `bottom-right`; same-anchor overlays stack).
    **Alt + drag** moves it (dashed outline while Alt is held); positions are saved per overlay in `rs623-plugins:overlays` (`resetPosition()`).
    Add `retained(view) => {x, y, width, height, key}` for an overlay that rarely changes: `render` then draws into its own small canvas only when `key`, size or pixel ratio
    changes (no per-frame redraw/upload), placed by the plugin (viewport CSS px; `view.pointer()`, `view.obstacles()` = what interfaces, info boxes and mobile shell buttons
    paint over the 3D view); returning nothing removes the canvas.
  - `addInfoBox({id, icon: {item, amount} | {sprite, frame} | {text, color}, text(), color?(), tooltip?(), priority?})`: a 35x35 RuneLite info box
    (icon from the cache: item icon or original sprite, short text bottom-right). All boxes share one row at the top-left of the viewport
    (movable as one group, key `infoboxes`); pointing at a box shows its tooltip.
  - `tooltip(text)`: shows `text` (`<col=rrggbb>` tags honoured) next to the pointer for the current frame; call it every frame (onRender).
  - `addPanel({id, icon, tooltip, priority, mount(el), refresh?(el)})`: a sidebar panel; `icon` is text/emoji or a function returning an image
    (e.g. `() => ctx.ui.sprite(197)`); `mount` builds DOM once, `refresh` runs every 600 ms while visible. `open()` shows it.
  - `hover()`: the client's mouse-over state `{text, option, target, count, menuOpen, x, y}` (the original top-left text, its top entry, menu size).
  - `sprite(id, frame)`, `itemIcon(id, amount)`: original cache images (undefined while loading), `destination()`: the walk flag tile.
  Hooks of these callbacks are isolated like any other hook (`PluginManager.guard`).
- **mouse()**, **isTyping()**, **log()**, **config** (below), **unsafe** (below).

## Lifecycle and registry

`manager.register(plugin)`; metadata: `id` (letters, digits, `-_.`), `name`, `description`, `version`, `author`, `tags`, `dependencies`, `enabledByDefault`, `config`, `capabilities`.
- **Load order** is registration order, adjusted so dependencies come first; dispatch uses the same order. A plugin whose dependency is missing waits and starts when it appears.
- **Enable/disable at runtime**: `setEnabled(id, on)`. Enabling enables dependencies; disabling disables dependents. The choice persists (`rs623-plugin:<id>:enabled`).
- **Error isolation**: every hook call is wrapped. Each plugin has an error counter (`list()[i].errors`, `lastError`). 5 failures within 10 s (`manager.errorPolicy`)
  auto-disable it (not persisted; re-enabling resets the counter). A failing `start` leaves it disabled. A throwing `onMenu` restores the menu as it was.
- **Config**: schema of typed fields (`boolean`, `number` with min/max/step/integer, `string` with maxLength/multiline, `select`, `color`). Values live in `ctx.config`
  (a live object; writes validate, clamp and persist to `rs623-plugin:<id>:config`); invalid stored values fall back to the default.
- **Sidebar** (`sidebar.ts`, RuneLite/Scorpia layout): always on the right edge of the page (login screen and game). A 30 px icon **toolbar** holds
  the plugin configuration (gear, also **Alt+P**) first, then one button per panel plugins add with `ctx.ui.addPanel` (XP Tracker with the original
  Attack sprite, Ground markers ⌖), and `»` at the bottom to hide it (**Alt+Shift+P**; a small `‹` tab on the edge brings it back). Clicking a button
  opens its 250 px **panel** beside the toolbar (one at a time; the same button or × closes it). The sidebar never covers the game: it sets the
  `#stage` element's `right` to its width (30, or 280 with a panel open, 0 when hidden) and fires `resize`, so the game view and the login screen lay
  out from the narrower stage with the original display-mode rules (`src/layout/display.ts`): fixed mode keeps the 765x503 frame centred in what
  is left, resizable/fullscreen interface space = the stage size (the server is told the new size as usual). Input stays aligned because every
  hit test uses the canvases' own rectangles. Below 640 px window width an open panel overlays the game instead (phones; the toolbar still
  reserves its 30 px). Hidden/active state persists in `rs623-sidebar`.
  In mobile mode (docs/MOBILE-PLAN.md) `setDrawer(true)` turns it into an overlay drawer (Plugins hotkey) that reserves no width.
  Host code can nudge the camera with `PluginManager.nudgeCamera(dYaw, dPitch, zoomFactor)` (touch gestures; applied before plugins).
- **Configuration panel** (`panel.ts`, helpers in `settings.ts`, now docked in the sidebar): its DOM is built on first open; while closed the only costs are the toolbar button, one window key listener (Alt+P/Escape) and a badge refresh (the gear turns red when a plugin has errors). Open/closed state, page, search and tag filter persist in `rs623-plugins:ui`.
  - **List**: search (name, description, tags, author), tag chips plus `enabled`, switches, a gear per row opening its settings, status badges (ON, WAITING, N ERRORS/FAILED, KEY CONFLICT, RESTART NEEDED, LOADED).
  - **Settings page** per plugin: version/author/dependencies, switch, "Reset overlay positions" for plugins with screen overlays/info boxes, controls from the config schema (number with min and max = slider + numeric box applying live, toggle, select, colour picker + hex, text, key capture), per-field and whole-plugin reset, error text with **Disable plugin** / **Clear error**, key-conflict warnings, "Restart plugin" hint.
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
| `xp-globes` | on | RuneLite / OSRS **XP globes** (`xp-globes.ts`): a circle per recently trained skill near the top centre of the game view with the original skill icon and a ring toward the next level (gold when maxed), up to 5 side by side, faded out after `durationSec`. Hover (tap on touch screens, again to close) for level, XP, XP to next level, XP/hour and optionally total level; a left click/tap on a globe does not reach the scene. Config: duration, size, virtual levels past 99, total level, x/y offset. The row moves aside or down to keep clear of minimap/orbs, chat, tabs, open interfaces and mobile buttons, shows fewer globes when narrow and hides when there is no room in the upper half of the view. One small canvas, redrawn only when something changes. Disable it in the plugin panel |
| `npc-info` | off | `world.npcs` + defs, `actorToScreen`, `tile`, `hitsplat` event hit tracker |
| `view-distance` | off | zoom beyond the original range (0.25..4, configurable limits, mouse wheel over the 3D view only, hotkeys `=`/`-`/`0` configurable, smoothed, remembered) and draw distance / fog multiplier / fog on-off, plus fog styles: original hard wall, smooth gradual fade-in (start %, end distance, linear/smoothstep/exponential), edge fade-to-sky that hides the draw-distance edge even with fog off, custom fog/sky colour, and whether fog extends with the draw distance. Scene squares are not faded in individually: keep the end distance within ~50 tiles (half the 104-tile loaded scene) so the loaded-scene edge stays inside the fog. Enable it in the plugin panel (Alt+P); disabling restores the original limits and renderer |
| `shift-drop` | off | `onMenuReorder` with modifiers: hold Shift (or Ctrl/Alt) and left-click an inventory item to run its own **Drop** option (hover text reads `Drop <item>`). Config: modifier key, mode (`hold-to-drop`, `drop-unless-held` = reverse, `always`), never-drop name list (comma separated, trailing `*` prefix), also bank-side inventory (763) / deposit box (11). Items without a Drop option (Destroy, Release, Use-only) and `Use X ->` target mode are untouched; dragging is unchanged (a drag never runs the default entry). The original 623 client has no shift-drop (shift only matters for the debug `shiftclick` console command and key bindings); Ctrl-click means run in the original, so Shift is the default. Bank views normally offer no Drop, so the bank setting only matters where one exists |
| `tooltips` | on | RuneLite mouse tooltips: the left-click action and target next to the pointer, from the client's own mouse-over text (`Attack Goblin (level: 2)` with the original level colour; over interfaces too, e.g. `Drink Antifire (4)`). Config: position cursor/fixed box, level colours, "/ N more options", Examine-only targets, Walk here, over interfaces |
| `status-indicators` | on | RuneLite timers/boosts as info boxes: potion effects with the 4-dose potion's icon and time left (red below a configurable number of seconds), boosted (green) / drained (red) levels as `level/base` with the original skill sprite. Durations are the scratch server's (read-only `~/Repositories/2010scape/packages/gameplay/src`: `items/potions.ts` antifire 600 ticks, super antifire 600, overload 500, recover special lockout 50; `combat/toxins.ts` antipoison 150, super antipoison / anti-p supermix 600, antipoison+ / antidote+ mix 900, antipoison++ 1200, Sanfew serum 600 poison + 1500 disease). Drinking is recognised from the server message `You drink some of your <name>.`, ends with the `... worn off` messages and death; counted down per game tick (600 ms). Config: potion timers, warning seconds/colour, boosts off/combat/all |
| `xp-tracker` | on | Sidebar **XP Tracker** panel: per skill this session (original skill icon sprites 197-222/3028 from the stats tab, interface 320) gained XP, XP/h, XP left, actions left (average XP per gain), time to level, progress bar, per-skill and total reset; optional game-view summary (config `overlay`) |
| `tile-indicators` | off | RuneLite tile indicators on the 3D overlay (terrain-following tile polygons): destination tile (walk flag), current true tile, hovered tile, optionally NPC/player true tiles, each toggle with its colour; border width and fill opacity |
| `ground-markers` | off | RuneLite ground markers: **Shift + right-click** a tile in the 3D view > `Mark tile` / `Unmark tile` (menu entry mode shift/always/off) or a bindable key; markers are saved per 64x64 region in `rs623-plugin:ground-markers:points`; the sidebar panel lists the current region's markers and clears them |
| `ground-items` | off | RuneLite/Scorpia **Ground Items** (`ground-items.ts`, pure rules in `ground-items-rules.ts`): name labels over each pile in the 3D view (world-space overlay, stacked upwards, highest value on top), same item merged per tile, `Name (1.2K) (Value: 6K gp) (HA: 3.6K gp)`, colour: per-item colour > highlight colour > value tier (low/medium/high/insane thresholds + colours, default 20K/100K/1M/10M) > default; hidden list (RuneLite default `Vial, Ashes, Coins, Bones, Bucket, Jug, Seaweed`), highlighted list, both `Name`, item id, `rune*`, `"Exact"`, `Name>10`/`Name<10` and `=#rrggbb` per entry (exact beats wildcard), hide under value (+ keep untradeables), show highlighted only, ownership filter (all/takeable/drops), hide items without a Take option, total stack value line, text outline, hold the hotkey (default Left Alt) to show hidden items in the hidden colour. **Prices**: the item cache `cost` (noted items use their base item); no network, so the "GE guide price" is the store value and high alchemy is 60% of it (`priceSource` highest/store/alch, display both/store/alch/off). **Despawn timers** (pie / seconds / ticks) for items you dropped or looted only: server `zones.dropItem` = private 100 ticks then 300 public (despawn 400 ticks after the drop), pie/text green while private, yellow after; ownership is inferred client-side (an inventory loss of that item within 3 ticks next to you, or a spawn on an NPC's / just-killed NPC's tile), so items first seen on a region load have no timer. **Menu**: Take/option/name coloured like the label (`name`/`option`/`both`, hidden items optional), stack quantity of stackable items; **Shift** (default; or always/off) adds `Highlight`/`Unhighlight` and `Hide`/`Unhide` after Examine of a ground item, editing the lists (adding to one removes from the other). Config is persisted by the plugin config store. Additive API: `DefView` of items now carries `value`, `stackable`, `exchangeable`, `noteId`, `noteTemplate`, `groundOptions` |
| `shortest-path` | off | Route from the player to a destination over client-side collision (`src/scene/collision.ts`: terrain bit 1, walls shapes 0-3, scenery 9-11 of solid locs, bridge lowering; the server's walking rules), A* with 8-neighbour steps. Destination: 3D-view right-click **Path to here** (Shift by default; menu mode shift/always/off), the world-map marker (double-click the map, server varp 1159), or typed `x,y[,plane]` in the settings. Drawn as tiles in the 3D view (next waypoint highlighted), a line on the minimap and on the world map. **Walk path** sends exactly one ordinary Walk here (packet 39) to the route tile `segment` tiles ahead, inside the loaded scene; nothing walks by itself. Limits: one plane only (no stairs/ladders), no agility shortcuts, teleports, boats or other transport; doors/gates with an `Open` option count as open (option); varbit-driven loc states are taken as the current resolve; squares the client has no loc data for (outside the server's map window and encrypted) only know terrain blocking, so far parts are approximate (drawn fainter) until recomputed nearby; search box at most ~1000 tiles across. Collision/walk access goes through `src/plugins/pathing.ts` (game-view host), not the general API |
| `fps-meter` | off | overlay with fps, frame ms, worst frame and dropped frames over 5 s; enabling the plugin = showing it. Same state as **Ctrl+Shift+F** (works on the login screen too) and `?fps=1` (forces on, not persisted). Persisted as `fps` in `rs623-prefs`. Implemented in `src/ui/fpsMeter.ts`; costs only a keydown listener while off |
| `escape-close` | on | **Interface hotkeys.** See the section below |
| `idle-logout` | off | **Idle logout time** (`idle-logout.ts`): `minutes` 0..30; 0 (default) = original. See the section below |

## Idle logout (`idle-logout.ts`)

Where idle logout lives: the **server** (engine `world.ts`). After 1500 cycles (15 min) without a non-passive packet it sends LogoutToLobby
(45); after 100 cycles (60 s) without any packet it closes the connection. Keep-alives (83, every 5 s) are passive. This client has no
idle timer of its own, so with the plugin off the server alone decides. Mouse movement and camera rotation send nothing that counts.

- 1..14 minutes: the plugin presses Exit to Lobby (182:6) after that long without key, pointer, wheel or touch input. In combat the
  server refuses and it asks again every 10 s while still idle.
- 15: same time as the server. 16..30: the plugin sends `idletimeout <minutes>` once per login, and `idletimeout 15` when lowered or
  disabled. **The server does not have this command yet** (it answers "Unknown command: idletimeout" and logs out at 15). Needed there:
  a command for every player, clamped to 1..30, stored on the live player (not the save), used instead of `IDLE_LOGOUT_TICKS` in
  `expireSessions`.
- Time is wall clock and is also checked on every server packet, so throttled background timers do not stretch it. The session sends an
  overdue keep-alive on packet arrival for the same reason. iOS (and some Android browsers) suspend a backgrounded page and its socket:
  nothing runs, the server drops the silent connection after 60 s and removes the character 60 s later (the silence counts towards
  that grace, so in practice at about 60 s), whatever this setting says.

## Interface hotkeys (`escape-close.ts`)

One press does one thing. **Escape**, in order: an open right-click menu is closed; while typing (chat line, amount/name/search prompt, a text field, the console) it is left to the game;
an open closable interface is closed (main modal, bank/shop side panel, chat box dialogue, world map) with the original close-interface packet (42), as a close button does;
otherwise the inventory tab is opened. Overlays, cutscene screens and Tutorial Island's instruction box are not closable.

Every side tab has a key, rebindable in the sidebar (Backspace = none; Escape can be captured). A key belongs to one tab: binding it unbinds the previous one. Defaults follow OSRS:

| F1 | F2 | F3 | F4 | F5 | F6 | F7 | F8 | F9 | F10 | F11 | F12 | Esc |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Combat | Stats | Quests | Worn equipment | Prayer | Magic | Clan chat | Friends | Ignore | Settings | Emotes | Music | Inventory |

Achievements, Objectives, Notes and Logout (the Exit button's panel) start unbound. Config also has `closeInterfaces` and `openInventory` (both on).

- Tab keys work while typing in chat unless bound to a character key; a character binding also gates chat typing behind Enter (`textKeys`), like WASD.
- A tab key does nothing while a bank/shop side panel covers the tabs or the world map is up (it is still consumed).
- **Browser keys.** A bound key is `preventDefault`ed; unbound F-keys keep their browser action (the client no longer blocks F1-F12 itself). The page cannot take keys the OS or
  browser handles first: on macOS F1-F12 are media/system keys unless Fn is held or "Use F1, F2, etc. as standard function keys" is on, and F11 (Show Desktop) stays with the system
  while its shortcut is assigned; F12 (developer tools on Windows/Linux) and F11 (full screen) may not be cancelable in every browser; Escape always leaves browser full screen.
  These are not verified by the tests (synthetic keys bypass browser and OS shortcuts).
- **Original 623 bindings.** The cache binds F1 inventory, F2 worn, F3 prayer, F4 magic, F5 combat on the stones (CS2 `cc_setopkey`). This client's decoder stores the key code and
  repeat rate in swapped fields (`widget.ts` `keyBindings`), so those do not fire (and F1 can trigger the camera-arrow binding on 548:4). The plugin consumes its bound keys before
  the interfaces see them, so nothing is handled twice even once that is fixed; disable the plugin or unbind a key to give it back to the interfaces.

`ctx.interfaces` (`src/plugins/interfaces.ts`): `menuOpen()`, `closeMenu()`, `hasClosable()`, `close()`, `openTab(name)`: only what a click can do. `PluginMeta.textKeys: false`
(or a getter) tells the host that a key hook claims no characters; `ConfigField.allowEscape` lets a `ui: 'key'` field capture Escape.

## Host wiring (what was added outside `src/plugins/`)

- `src/game-view.ts`: creates `PluginHost` (overlay layer, packet/mouse/interaction taps), calls `host.layout/frame/hookWorld/dispose`, emits public chat, `plugins.login()` on show.
- `src/main.ts`: registers the shipped plugins, creates the sidebar (`PluginSidebar`, which owns the configuration panel; `window.__sidebar`, `__pluginPanel`) and restores remembered dynamic plugins.
- `src/game-view.ts`: passes `destination: () => this.flag` to the host (walk flag for tile plugins). `src/ui/Rs623Ui.ts`: `hoverState()` and `itemIcon()` for `ctx.ui.hover/itemIcon`. `host.ts` creates the `ScreenOverlayRenderer` (screen overlays, info boxes, tooltip; z-index 3/4 over the interfaces) next to the 3D overlay layer.
- `src/ui/input.ts` (`Input.reorder`), `src/ui/Rs623Ui.ts` (`refreshMenuHover`, scene-entry reorder) and `src/plugins/menu-reorder.ts`: the `onMenuReorder` chain; `host.ts` sets `input.reorder` and tracks modifiers.
- `src/menu/index.ts`: plugin entry views carry ids (`entryView`), and the de-prioritisation lift above.
- `PluginHost` wraps `session.send`, `ui.input.perform`, `runtime.script` and the world's `onHit/onObject/onVar` callbacks (restored on dispose).

## Tests

`tests/plugins.test.ts`, `plugins-settings.test.ts` (export/import/conflicts), `plugins-lifecycle.test.ts`, `plugins-api.test.ts`, `plugins-samples.test.ts` (unit, `bun test tests/plugins`) and `tests/fog-flow.ts` (WebKit fog modes: `local/fog-*.png`, defaults-identical check, render cpu per mode), `tests/fog.test.ts` (curve/range helpers), `tests/view-distance-flow.ts` (zoom/draw-distance screenshots, picking, wheel gating, fps), `tests/plugins-shift-drop.test.ts` (menu hook ordering, modifiers, items without Drop), `tests/plugins-shift-drop-flow.ts` (WebKit: panel entry, Shift+click drops, plain click wields; `local/shift-drop-*.png`), `tests/plugins-flow.ts`
(WebKit, live world, screenshots `local/plugins-*.png`; run with `bun tests/plugins-flow.ts`), `tests/plugins-ground-items.test.ts` (formatting, tiers, lists, filters, timers, menu; `bun test tests/plugins-ground-items`) and `tests/plugins-ground-items-flow.ts` (WebKit: drops items, labels/timers/menu, `local/ground-items-*.png`), `tests/plugins-ui.test.ts` (UI hub, tooltips, status timers/boosts, XP stats, ground markers, tile indicators) and `tests/plugins-sidebar-flow.ts` (WebKit: sidebar geometry in fixed/resizable mode, toggles/config, tooltip over a Man and an inventory potion, real antifire + super attack drinks on the scratch server, XP panel, Shift+right-click Mark tile, destination tile, Alt+drag; `local/plugins-sidebar-*.png`) and `tests/plugins-ui-flow.ts` (panel UI on the login screen and in game, screenshots `local/plugins-ui-*.png`).


`tests/plugins-xp-globes.test.ts` and `tests/plugins-xp-globes-flow.ts` (WebKit: fixed, resizable, mobile landscape/portrait; `local/xp-globes-*.png`).

`tests/plugins-escape.test.ts` (interface control and hotkeys) and `tests/plugins-escape-flow.ts` (WebKit: fixed, resizable and mobile frames; `local/escape-*.png`).

## Known limits

- Tile overlays are drawn on the 2D layer above the 3D scene without depth: a marked tile behind a wall or under a roof still shows (RuneLite behaves the same for ground markers). Plane changes are respected (only the current plane is drawn).
- Potion timers start from the server's drink message, so a timer started before the page loaded (or before the plugin was enabled) is unknown until the next dose; the server sends no potion varp in 623. Prayer renewal / later potions are not in the October 2010 game.
- The skill-icon sprite ids are read from the live stats interface (320) and checked visually; Constitution uses sprite 203.

- `inScene` for pointer events is the viewport rectangle; an interface or open menu drawn over it still counts as "in scene".
- `widgetChanged` is polled per game tick (max 200 events per tick) and reports interface revisions, not individual field diffs.
- `locs()` includes static locs only for loaded squares and relies on the scene's pick data; `locSpawn/Despawn` events cover server changes only.
- Chat `type` is the client chat type number; `kind` names only game (0) and public (2).
- Interact events for widget entries have `kind` derived from the action code (`widget`), without an option-based id beyond `<kind>:<slug>`.
