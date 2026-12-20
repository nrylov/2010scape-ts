# Mobile mode plan (W17)

Goal: a touch/phone mode of the 623 web client that plays like OSRS Mobile while every game pixel, menu and interface stays the
original 623 one from the cache. Shell code (rails, buttons, gestures) is ours and modular; nothing in the cache is replaced.

## 1. Research

### Scorpia
"Scorpia" is the RuneLite-shaped OSRS-style client the plugin API is modelled on (docs/PLUGINS.md). Searches (Dec 2026) for a Scorpia
client mobile mode/layout returned nothing public: only the OSRS boss of that name and unrelated private-server listings. RuneLite
itself has no official mobile mode; the unofficial `runelite-android` APK runs the desktop client unchanged. So for touch behaviour we
follow the official OSRS Mobile client, and for the plugin UI the RuneLite/Scorpia sidebar becomes a drawer (as OSRS Mobile's "Popout
panel", which it describes as "much like the RuneLite Panel"). If a public Scorpia mobile build turns up, compare it with this spec.

### OSRS Mobile (sources: OSRS Wiki "Old School RuneScape Mobile", "Update:OSRS Mobile - 6th Anniversary Celebration" (6 Nov 2024),
Jagex mobile UI dev blogs)
- **Landscape only** (portrait is not supported; Jagex: most interfaces, e.g. the bank, are landscape-shaped). We still offer
  portrait because the user asked for it.
- **Side stones on the right in two columns**: column 1 "high-intensity" panels (inventory, worn equipment, prayer, spellbook,
  combat style, quests), column 2 "laid-back" ones (skills, emotes, music, friends/clan, ignore, account and game settings). A
  **collapse button** hides column 2; collapsed, the remaining stones get wider tap areas. The panel opens beside the stones, under the
  minimap. Logout moved to the top-left corner.
- **Left side**: five configurable **hotkeys** (replacing the old "Function" button: keyboard, tap-to-drop, single-tap mode) that can
  open panels or toggle features; tap or long-press per feature.
- **Popout panel** (RuneLite-panel equivalent: XP tracker, ground items...) in the bottom-left, modes Hidden / Compact / Full.
- **Chat**: collapsible with a toggle; chat filters moved behind a long-press on the speech bubble; a large **keyboard button**
  opens the OS keyboard; the chat area is narrower. Option "Allow tapping through the chatbox".
- **Minimap**: top right, collapsible by long tap, pinch/zoomable; orbs stay around it.
- **Controls**: tap = left click; **touch & hold** = right-click menu (configurable "Long tap delay"); "Single-tap mode" makes a tap
  open the menu; "Tap to drop" = shift-drop. One-finger drag on the world rotates the camera (yaw + pitch); **two-finger pinch zooms**
  (can be disabled; zoom slider in settings). Touch scrolling in chat/bank/settings lists. A **deadzone adjuster** moves the side
  stones away from the screen edge (curved edges, safe areas).
- **Interfaces** keep their desktop layout; some get mobile-only helpers (spell info button, enlarged filtered spell icons).

### Earlier in-house work
`2010scape-client/docs/mobile-design.md` (original Java engine compiled to JS) already proved, on real phones: aspect-matched viewport
between rails, 44 px minimum targets, 450 ms long press, release-after-drag selecting a menu row, camera drag through the arrow-key
path, pinch zoom, swipe-scrolling native lists via their wheel handlers, a keyboard bridge that clears its input immediately, a
`default` (not `black-translucent`) iOS status bar so the top edge stays tappable, re-layout on resume/rotation, and enlarged copies of
the original panel pixels with touch mapped back to the original widgets. We reuse those lessons; the TS client lets us do it without a
GPU blit (2D canvas copy).

## 2. What the 623 interface gives us (measured from the live cache, resizable top level 746 at 970x600)
- Side stones: 746:36..51, 30x37 each, two rows of 8 at the bottom right; `options[0]` is the tab name: Combat Styles, Stats, Quest
  List, Achievement Diaries, Inventory, Worn Equipment, Prayer List, Magic Spellbook, Objectives, Friends List, Ignore List, Clan Chat,
  Options, Emotes, Music Player, Notes. Icons are 746:20..35 (sprites 1817..1832, 22x22).
- Panel hosts 746:86..101 (inventory 149 in 746:90 at 775,260 190x261) inside container 746:77 (200x271, just above the stones).
- Chat 752 in 746:69 (519x142), chat bar 751 in 746:15 (519x23) at the bottom left; orbs 748/749/750/747 left of the minimap.
- The original menu, drag, wheel (CS2 1417) and key handling already live in `Rs623Ui`; the touch layer only has to produce the same
  mouse/key/wheel events a desktop user would. The mobile code finds stones and hosts at runtime by tab name / attachment geometry,
  never by hard-coded ids, so a different top level still works.

## 3. Layout spec (CSS px; `src/layout/mobile.ts`, pure, unit tested)
Safe-area insets come from `env(safe-area-inset-*)` (probe element), overridable with `?mobilesafe=t,r,b,l` for tests.

**Game frame scaling in mobile ("fill")**: the resizable interface space is `stage / s` with `s = min(1, stageW/765, stageH/503)`,
so the 746 frame always fills the stage (no letterbox) and the logical size stays >= 765x503 (the original minimum). Desktop
resizable is unchanged. `computeLayout(..., fill)` in `src/layout/display.ts` implements it; the mobile shell switches it on.

**Landscape** (width >= height):
| Region | Size | Content |
| --- | --- | --- |
| Left rail | 52 wide, inside the left inset | hotkeys (48x48): Keyboard, Chat, Panel (magnifier), Drag-items toggle, Plugins drawer, More |
| Right rail | 2 x 48 wide (1 x 48 collapsed) + 4, inside the right inset | the 16 original stones, 8 per column, height `clamp((H-4)/8, 36, 56)` |
| Stage | the rest | the original 746 frame, filled at scale s |
| Panel overlay | `min(1.6, 0.94*stageH/271)` x the panel, anchored to the stage's right edge, vertically centred | enlarged original panel |
| Chat overlay | same scale rule, bottom-left of the stage | enlarged original chat (752 + 751) |
Column 1 (action): Combat Styles, Inventory, Worn Equipment, Prayer List, Magic Spellbook, Quest List, Stats, Objectives.
Column 2 (collapsible): Achievement Diaries, Friends List, Ignore List, Clan Chat, Options, Emotes, Music Player, Notes.
Example iPhone 14 Pro landscape 852x393 (insets 0/59/21/59): stage 578x372, s = 0.739, logical 782x503.

**Portrait**:
| Region | Size | Content |
| --- | --- | --- |
| Stage | full width, top | the 746 frame at s = width/765 (phones) |
| Dock | between stage and hotkeys, phones only (s < 0.9) | enlarged original panel (or chat), scale <= 1.6 |
| Hotkey row | 48 high | same hotkeys as the landscape left rail |
| Stone grid | 2 rows x 8, width/8 wide, 48 high | the 16 original stones (all) |
Example iPhone 14 Pro portrait 393x852 (insets 59/0/34/0): stage 393x258, dock 393x349 (panel at 1.29x), hotkeys + stones 152.
Tablets (s >= 0.9, e.g. iPad 1024x768 / 768x1024): no dock; the frame is already touch-sized; the magnifier is off by default.

Before login (title/lobby) there are no stones: only the hotkey rail (Keyboard, Plugins, More).

## 4. Gesture map (`src/mobile/gestures.ts`, pure state machine, unit tested; `src/mobile/touch.ts` dispatches)
| Gesture | Over | Result (synthetic desktop events at the original coordinates) |
| --- | --- | --- |
| tap (< 10 px, < 450 ms) | anything | mousemove + left mousedown/mouseup at the start point; hover cleared afterwards |
| tap while a menu is open | outside the menu | mousemove only (closes it, no world click) |
| touch & hold 450 ms | anything | mousemove + right mousedown/contextmenu/mouseup: the original menu |
| hold, slide, release (> 10 px) | open menu | hover follows the finger; release selects the row (left click) |
| hold, release in place | open menu | menu stays; the next tap selects |
| one-finger drag | 3D view | camera yaw/pitch (screen width = half turn; owner's earlier choice: finger right = Left arrow, finger down = Up arrow) |
| one-finger drag | interface | left-button drag (item moves, scrollbars, sliders) |
| one-finger drag | scrollable list (CS2 1417) | wheel events (natural scrolling); the Drag hotkey forces item dragging instead |
| two-finger pinch | 3D view | camera zoom (spread = closer), clamped to the camera limits |
| two-finger drag | interface | wheel scroll |
| second finger / cancel / blur | during a drag | the drag is released where it started (no accidental drop) |
Camera input goes through `PluginManager.nudgeCamera` (applied before plugins in the existing camera step), so plugin camera limits
and the original clamps still apply.

## 5. Keyboard
A Keyboard hotkey focuses an off-screen `<input>` (16 px font so iOS does not zoom, autocorrect/autocapitalize off). `beforeinput`
/ `keydown` are translated into window keydown/keypress/keyup events with AWT-compatible `keyCode`/`code` (Enter, Backspace, Tab,
characters); the input is cleared after every character and never stored. Chat = enter chat typing mode (the Enter the chat gate
expects) + open the keyboard. The layout is not re-fitted while the keyboard is open (visual viewport changes are ignored).

## 6. Plugin sidebar
In mobile mode `PluginSidebar.setDrawer(true)`: it reserves no width (the shell owns the stage insets) and the toolbar + panel open
as a full-height overlay drawer from the right edge (Plugins hotkey; tapping outside closes it). Desktop behaviour is unchanged.

## 7. Input coordinate mapping
Shell elements are outside `#stage` (marked `data-mobile-shell`). Touches on the stage dispatch synthetic MouseEvents at the same
client point on the topmost game element (`elementsFromPoint` minus shell elements), so the existing `Rs623Ui.toLogical` mapping,
scene picking and plugin `onMouse` work unchanged. Touches on a magnifier map back: `logical = src + (p - dst) * src/dst`, then
`client = uiCanvasRect.origin + logical * cssScale`, and the events go to `#stage`. Stone buttons tap the centre of the original stone.

## 8. Mode selection
`?mobile=1|0` wins for the page load; otherwise the stored choice (`rs623-mobile`: auto/on/off, settable from More); auto = coarse
primary pointer with touch points (phones/tablets). Mobile forces the resizable top level (stored screen-size pref 2).

## 9. Assets
Committed parts draw nothing Jagex-made: stone buttons copy the live original stone pixels from the interface canvas; hotkey glyphs
are drawn in TS on canvas in the 623 stone palette. An **optional overlay sprite pack** replaces/extends them when present (never committed):

- **Where**: `local/mobile-assets/` (git-ignored via `local/`): flat PNG files + `manifest.json`
  `{version:1, sprites:{name:{file,w,h,id}}}`. The dev/preview server serves it at `/mobile-assets/` (vite plugin in `vite.config.ts`;
  `MOBILE_ASSETS_DIR` overrides the directory; never copied into `dist/`). Absent pack = 404 = every code-drawn fallback stays.
- **Import**: `bun tools/import-mobile-assets.ts <sourceDir> [--only <regex>] [--map aliases.json] [--clean] [--dry]` copies PNGs (read-only
  source, size-sniffed, max 1024 px), names them (alias table for RuneLite/Scorpia file names, else the file's own canonical name, else
  `import-<name>`), assigns ids and writes the manifest. Re-running adds to the pack and keeps ids. Output outside `local/` is refused.
- **Ids** (`src/cache/overlayManifest.ts`; ids >= 4000 are unused by the 623 cache): 4000-4011 `hotkey-{keyboard,chat,panel,drag,plugins,more,
  collapse,expand,fullscreen,settings,logout,world-switch}`; 4020-4025 `stone-bg`, `stone-bg-selected`, `tap-marker`, `long-press-ring`,
  `app-icon-192/512`; 4030-4040 `plugin-{config,config-edit,notes,search,hide,star,switcher,menu-swapper,tile-packs,open-rs,xp-overall}`;
  4100-4124 `skill-<name>` (623 skill order); everything else from 4300 up (stable across re-imports).
- **Lookup**: `src/cache/overlaySprites.ts`. `InterfaceAssets.sprite(id)` answers ids >= 4000 from the pack (one-frame `SpriteSheet`), so the
  UI painter, `ctx.ui.sprite(id)` and plugin overlays use the same path as cache sprites; `overlaySprites.canvas(name)` serves DOM code.
- **Wired**: mobile hotkeys (`hotkey-<glyph>`, fallbacks `plugin-config` for Plugins and `plugin-search` for the magnifier), side stones
  (`stone-bg`/`stone-bg-selected` backgrounds with the original stone icon centred; selected = the open panel's stone), plugin sidebar
  (configuration and hide buttons, `SidebarPanelSpec.packIcon` for panel buttons; the XP tracker uses `plugin-xp-overall`).
  Also wired: `tap-marker` (brief pulse at a tap) and `long-press-ring` (ring closing in while a finger is held; `src/mobile/feedback.ts`, hooked
  into `TouchInput`; absent pack = nothing drawn), and the More menu's icon row (`hotkey-fullscreen/settings/logout`; Settings taps the original Options
  stone, Logout the original Exit button = the Exit to Lobby/Login panel). `hotkey-world-switch` is imported but unused: 623 has no in-game world
  switcher (the lobby world list is reached through Exit to Lobby). Not wired: `app-icon-*` (PWA manifest uses our own committed icons).
- **Extracting the OSRS art (operator-local)**: `bun tools/extract-osrs-sprites.ts --mobile` reads the OSRS flat-file cache (default
  `~/Repositories/newserver/caches/osrs-243_2026-11-26`, read only) and writes named PNGs to ignored `local/mobile-assets-src/osrs/`; then
  `bun tools/import-mobile-assets.ts local/mobile-assets-src/osrs` imports them. `--list`, `--ids 1612-1621` (raw `<group>-<frame>.png`) and
  `--interfaces 601,892,897` (sprite ids used by OSRS interface components) help find more. Sources of the ids: interface 601 `TOPLEVEL_OSM`
  (stone backgrounds 5767 idle / 5769 open; side-tab icons 898-910, 168, 1709, 4795, 3560), 897/898 `ORBS_OSM` (round buttons 5794-5796),
  `CLICKCIRCLE_FILLED/OUTLINE` 1625/1626 (tap marker / long-press ring, first frame), 4795 keyboard, 5798 plug, 908 wrench, 1191 door, 3020 globe.
  Families imported as `tab-<group>`, `prayer-<group>` (100-154: prayer on/off/disabled variants, names not decoded), `status-<group>` (502-577,
  1059-1069: orb, poison/venom/status and similar icons). No OSRS sprite was found for chat, panel/enlarge, drag, more or collapse/expand
  (code-drawn glyphs stay); `OSM_*` 1615-1621 are tutorial overlays (large illustrations) and were not imported.
- **Sources searched (Dec 2026, read only)**: `~/Repositories/newserver/packages/client-web` (Scorpia web client: `public/runelite/` RuneLite sidebar
  + 24 skill icons incl. sailing, `build/gameframe317/` 317-era frame pieces, `mode-icons/` chat crowns), `~/Repositories/tsps/client/public/runelite`
  (same plus Quest Helper icons), `scorpia-web` (site logo/favicon/banners only), `2010scape-client-mobile-osrs` (PWA icons 192/512, docs
  screenshots), `rs2011-ts` (docs screenshots only). **None contains the OSRS-Mobile art as files**: the Scorpia client reads it at run time from the Jagex OSRS cache in `newserver/caches/`
  (`runelite/api/gameval/SpriteID.ts` names only a few ids); `tools/extract-osrs-sprites.ts` (above) decodes it from there.
- **Licence**: RuneLite icons are BSD-2-Clause (RuneLite contributors), but the art they depict (skills, notes, config) follows Jagex's look;
  OSRS cache sprites, `gameframe317` and all Jagex-derived art are Jagex property. Nothing from the pack is committed; each operator imports their
  own copy locally. Keep the RuneLite `LICENSE.md` next to any redistributed copy of those files. Our own PWA icons are project art.

## 10. Status (Phase 2, 2026-12-20)
Implemented: `src/mobile/{mode,gestures,touch,keyboard,icons,shell}.ts`, `src/layout/mobile.ts`, fill rule in `src/layout/display.ts`,
`PluginManager.nudgeCamera/typing/widgetApi`, `PluginSidebar.setDrawer`, viewport/PWA meta + `public/manifest.webmanifest`.
Implementation notes found while testing:
- Native key events whose target is the bridge input reach the window listeners of the login screen and the world view before the
  input's own handlers, so `installKeyGuard()` (window capture, installed in main.ts before any game listener) stops them and re-sends
  keys with an identity once; IME/Android 229 input goes through `beforeinput`. Without it Enter arrived twice.
- A magnifier's point mapping is frozen at the first finger's down: the copy hides while a menu is open, and an unmapped release
  left the gesture machine stuck.
- A touch outside an open menu is its own gesture context ('dismiss'): the first hover closes the menu, the rest is ignored.
- The landscape panel overlay sits under the minimap when that still enlarges it by >= 25 %, else it covers the right part of the
  stage (minimap included) while a panel is open; tap the active stone (or turn Enlarge off) to close it.
Verification: `bun test tests/mobile.test.ts` (gestures, mode, layout geometry, magnifier mapping, key identities);
`bun tests/mobile-flow.ts` (WebKit, Playwright devices iPhone 14 Pro landscape/portrait + iPad Pro 11 landscape, isMobile/hasTouch,
29 checks; `HEADED=1` for a visible window), screenshots `local/mobile-*.png` / `local/mobile-headed-*.png`. Not verified on a
physical iPhone/Android device (safe-area values, real soft keyboards, browser chrome, performance).

## 11. Phasing
Phase 2 (this change): mode/toggle, gestures, touch dispatch, camera nudge, mobile layout + fill scaling, rails with original stones,
panel/chat magnifier, keyboard bridge, sidebar drawer, viewport/PWA meta, unit tests, WebKit emulation screenshots.
Deferred: single-tap mode and tap-to-drop hotkeys, configurable hotkeys/loadouts, minimap collapse/zoom, haptics, landscape lock
prompt, orientation-change resume checks on real devices, real iOS/Android verification. Phase 3 added the overlay sprite loader (section 9).
