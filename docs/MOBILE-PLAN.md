# Mobile mode plan (W17)

Goal: a touch/phone mode of the 623 web client that plays like OSRS Mobile / Scorpia's mobile client while every game pixel, menu and
interface stays the original 623 one from the cache (CS2-driven). Shell code (a few buttons, gestures, keyboard bridge) is ours and
modular; nothing in the cache is replaced and no interface is re-implemented in HTML.

## 1. Research

### Scorpia (the design we follow, 2026-12-21)
Scorpia's web client (`<scorpia-repo>/packages/client-web`, read only) has a real mobile implementation. The earlier pass of
this plan missed it (it searched the web, not the repository). How it works:
- **The OSRS cache's own mobile top level** `toplevel_osm` (interface 601) replaces the desktop frame on phones; the server's mount table
  is redirected onto its 601 counterparts (`game/widgets/gameframePanes.ts`). The 3D view fills the screen; the chatbox (601:49) sits
  top-left with a column of round buttons left of it (logout door, chat toggle, keyboard: 601:40/41/131), the minimap with its orbs
  top-right, the tab rail (601:50) as **two columns of stones on the right edge**, the side panel (601:111) opening left of the rail only
  while a tab is open. Interfaces are drawn smaller than desktop, not larger: layout px per CSS px = `max(1.25 * 390 / shortest edge,
  820 / width)` in landscape (0.8 on an 852x393 phone), and a 534-wide layout upright (0.74 on 393 px), `render/render/quality.ts`.
- **Layout steps, not edits** (`widgets/layout/*.ts`): small functions run after the native layout and move computed boxes only (raw
  script values untouched): `mobilePortraitFrame.ts` (portrait: chat and its buttons to the bottom, rail and panel right above it),
  `mobileSafeArea.ts` (safe-area container), `mobileMainModal.ts` (main modals centred in the safe area, scaled down isotropically only if
  needed; in portrait resting on the side panel so the bank's inventory stays visible), `mobileSkillmulti.ts` (make-X fitted),
  `mobileTallModalPane.ts`, `mobileFullScreenModal.ts` (HUD hidden under the world map), `mobileDialogueOptions.ts` (taller option rows).
- **Touch** (`game/input/*`): pure gesture FSM (tap, 450 ms hold = right-click menu, 12 px drag threshold, drag = camera orbit, item
  drag only on drag sources, sideways-first swipe picks an item in scrolling lists), touch **hit-slop** (`touchHitSlop.ts`: a tap just
  outside a small actionable widget is moved onto it, targets grow toward 32 CSS px, at most 10 px per side) plus a per-interface fixup
  table (`phoneWidgetFixups.ts`: dialogue continue bars, make-X quantity buttons, bank/shop close and tab buttons up to 44 px).
- **Keyboard** (`game/chat/MobileChatKeyboard.ts`): near-invisible input focused under the tap; taps on the chat keep it, anything else
  hides it. Landscape lock prompt on Safari (`useSafariLandscapeLock.ts`).
- Evidence used: the code above, unit tests, and Scorpia's own headed phone screenshots (`newserver/local/qa/*phone*`, `docs/home-
  decoration/img/*-phone-*`), e.g. landscape 852x393 with chat top-left, minimap top-right and the two-column rail bottom-right.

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

## 2. What the 623 interface gives us (measured from the live cache, resizable top level 746)
623 has no mobile top level, so we compose one from 746 with the same kind of layout step. 746 children used (dump at 938x503):
| id | what | native place |
| --- | --- | --- |
| 1 (in 0) | 3D viewport (content type 1337) | whole canvas |
| 8 | main modal host 512x334 (bank 762, shop 620, ...; the 623 bank grows with the window height) | centred by script |
| 9 | minimap, compass, orbs (748-750, 747), world-map button, Exit | top right |
| 15 / 69 | chat bar 751 (519x23) / chatbox 752 (519x142; dialogues and make-X attach at 752:13) | bottom left |
| 16 | stone block 240x74: layers 17 (backgrounds 52..67), 18 (clickable stones 36..51, `options[0]` = tab name, sprite 1836 = open), 19 (icons 20..35); 2 x 8, or one row of 16 on wide windows | bottom right |
| 68 | stone-strip backdrop (48x48 frame pieces) | behind the stones |
| 70 / 75 | private-message split lines (754) / split-chat area | above the chat |
| 76 | side panel 200x271: 82 backdrop, 83 overlay host (bank/shop inventory 763/621), 85 tab hosts 86..101 | above the stones |
The scripts already open a tab on a stone click and close the panel when the open tab's stone is clicked again (82 and the host hidden).

## 3. Mobile gameframe (`src/mobile/frame.ts`, pure geometry `frameBoxes`/`fitModal`, unit tested)
The stage is the whole window; the 3D view fills it (notch areas included). `InterfaceState.setPresentation(frame)` installs the layout
step: after every native layout `adjust()` moves the computed box of the 746 children above, `hidden()` keeps a box from being painted.
Raw values are never changed, so CS2 keeps working; desktop installs nothing. Safe-area insets (CSS, `env(safe-area-inset-*)`, or
`?mobilesafe=t,r,b,l`) become interface pixels; every other small top-level child (orbs, XP counter, overlays) is pulled inside them.

**Density** (`mobileUiDensity`, `src/layout/display.ts`): Scorpia's rule plus a 503 px minimum height in landscape (our rail is 8 rows):
interface px per CSS px = 534 / width upright (< 600 px wide), else `max(1, 1.25 * 390 / shortest edge, 820 / width, 503 / height)`;
More > Interface size multiplies it (Large 0.85, Normal 1, Small 1.15). Pixel 7 landscape 915x412: 1117x503 (0.82 CSS px per interface
px); iPhone 17 Pro Max portrait 440x956: 534x1160 (0.82). The login/lobby screens keep the classic fill (765x503 minimum frame).

**Stone rail** (both orientations): the cells are sized in CSS px, independent of More > Interface size: 42 x 42 (`STONE_CSS`) where there
is room; the background and highlight fill the cell (the tiled open-tab highlight is stretched, `LayoutPresentation.stretch`), the icon is
scaled about its centre. Two columns of 8 when at least 38 px of height per row is free between the minimap (746:9, 239 x 186) and the rail's
floor, else 4 x 4 (rows 5-8 become a second pair of columns; landscape phones). In landscape the width may shrink to 34 px so a main modal
still fits beside the panel; if it cannot, an open modal gets the compact two-column 623-sized rail. In portrait, when a modal does not fit
between minimap and rail, the chat makes way and, if still needed, the rail turns 4 x 4.

**Stone order** (Scorpia's two columns, OSRS `toplevel_osm` 601:50, read from its phone screenshots; column 1 is next to the panel):
| row | column 1 (Scorpia -> 623) | column 2 (Scorpia -> 623) |
| --- | --- | --- |
| 1 | Inventory | Skills -> Stats |
| 2 | Worn Equipment | Emotes |
| 3 | Prayer | Music |
| 4 | Magic | Chat-channel -> Clan Chat |
| 5 | Combat -> Combat Styles | Friends |
| 6 | Character summary/quests -> Quest List | Account management (none) -> Ignore |
| 7 | collapse button (none) -> Achievements | Settings -> Options |
| 8 | (none) Objectives | (none) Notes |

**Landscape**: shell buttons (40 px, 44 px pitch) top-left; chat bar then chatbox right of them at the top; stone rail at the
bottom-right corner under the minimap; side panel left of the
rail, bottom-aligned; minimap/orbs top-right; split chat below the chat; main modal centred between the buttons and the panel (shrunk to
the screen height if the scripts made it taller). While a main modal is open the chatbox makes way (it is painted above the modal) unless
a dialogue lives in it.
**Interface size** never shrinks the layout below what fits (519 px wide upright, 503 px high otherwise), so Large has little or no
effect on phones (the chat, minimap and side panel already fill the screen); it still enlarges tablets.
**Portrait** (Scorpia `mobilePortraitFrame`): chat at the bottom (bar under the chatbox, as in 623), rail and panel right above it, shell
buttons bottom-left above the chat, minimap top-right, main modal resting on the rail below the minimap (bank shrunk to fit there).
**Side panel**: kept out of sight, with no stone highlighted, until the player's first stone tap of the session (the world starts with
Inventory selected; that first tap on the selected stone only reveals it); leaving the world starts over; from then on the 623 scripts' own open/closed state shows. Bank/shop/trade bring their panel
inventory with them.
**Chat**: the chat button collapses/expands the chatbox (the filter bar stays); a chat-modal (dialogue, make-X) always shows it. The
keyboard button enters the chat typing mode (the Enter the chat gate expects), shows the chat and raises the OS keyboard.
**Full-screen top levels** (character design 1028, world map 755, cutscenes) replace 746, so the frame steps aside (only the keyboard
and More buttons stay). Their interface space covers the safe area only (`computeScreenLayout`, `src/layout/display.ts`) at the
gameframe's scale; one with a fixed size (1028: a 765x503 layer) that does not fit is scaled down uniformly (0.51 CSS px per interface
px on a 390 px wide phone held upright). Taps map through the canvas rectangle as usual; the old 3D view is hidden meanwhile.

## 4. Gesture map (`src/mobile/gestures.ts`, pure state machine, unit tested; `src/mobile/touch.ts` dispatches)
| Gesture | Over | Result (synthetic desktop events at the original coordinates) |
| --- | --- | --- |
| tap (< 10 px, < 450 ms) | anything | mousemove + left mousedown/mouseup at the start point (moved onto a small widget within reach, hit-slop); hover cleared afterwards |
| tap while a menu is open | outside the menu | mousemove only (closes it, no world click) |
| touch & hold 450 ms | anything | mousemove + right mousedown/contextmenu/mouseup: the original menu |
| hold, slide, release (> 10 px) | open menu | hover follows the finger; release over the menu selects the row (left click); release off the menu closes it, nothing is clicked |
| hold, release in place | open menu | menu stays; the next tap selects |
| one-finger drag | 3D view | camera yaw/pitch (screen width = half turn; finger right = Left arrow, finger down = Up arrow; More inverts) |
| one-finger drag | interface | left-button drag (item moves, scrollbars, sliders) |
| one-finger drag | scrollable list (CS2 1417) | wheel events (natural scrolling); More > Drag items in lists forces item dragging instead |
| two-finger pinch | 3D view | camera zoom (spread = closer), clamped to the camera limits |
| two-finger drag | interface | wheel scroll |
| second finger / cancel / blur | during a drag | the drag is released where it started (no accidental drop) |
**Hit-slop** (`src/mobile/hitslop.ts`, after Scorpia `touchHitSlop.ts`): actionable widgets (ops, pause bit, click listener) smaller than
32 CSS px grow toward it by at most 10 CSS px per side; a tap already on an actionable widget is never moved.

## 5. Keyboard
Tapping a text field raises the keyboard: the title-screen boxes, the chat line, an open chatbox prompt (names, amounts) and other short
widgets with an onKey hook such as the world-map search (`src/mobile/textFields.ts`; focus is taken in `touchend`, the only place iOS
accepts it). Any other tap or long press, another shell button, a new screen or top interface, sending or cancelling the chat line or
prompt, the OS dismissing the keyboard, or hiding the page gives the focus up again. The Keyboard button stays as the manual toggle.

The Keyboard button focuses an off-screen `<input>` (16 px font so iOS does not zoom, autocorrect/autocapitalize off). `beforeinput`
/ `keydown` are translated into window keydown/keypress/keyup events with AWT-compatible `keyCode`/`code` (Enter, Backspace, Tab,
characters); the input is cleared after every character and never stored. In the world the Keyboard button enters the chat typing mode (the Enter the
chat gate expects), expands the chat and opens the keyboard. The layout is not re-fitted while the keyboard is open (visual viewport changes are ignored).

## 6. Plugin sidebar
In mobile mode `PluginSidebar.setDrawer(true)`: it reserves no width (the shell owns the stage insets) and the toolbar + panel open
as a full-height overlay drawer from the right edge (Plugins hotkey; tapping outside closes it). Desktop behaviour is unchanged.

## 7. Input coordinate mapping
Shell elements are outside `#stage` (marked `data-mobile-shell`). Touches on the stage dispatch synthetic MouseEvents at the same client
point on the topmost game element (`elementsFromPoint` minus shell elements), so `Rs623Ui.toLogical`, scene picking and plugin `onMouse`
work unchanged. The frame moves interfaces in interface space, so painting, hit testing and input all use the same boxes: there is no
second mapping (the old magnifier copies are gone).

**Rotation (installed iOS web app).** The resize event can arrive before `innerWidth`/`innerHeight` and the safe-area insets change,
with none after it, and the page can be left scrolled. The shell re-reads them on every viewport event, again up to 1.5 s later and
from its 200 ms poll, and puts a scrolled page back while no field has focus (`src/mobile/viewport.ts`,
`tests/mobile-rotate-flow.ts`). Emulation cannot reproduce iOS's own hit-testing, so confirm on a phone.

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
- **Wired**: shell buttons (`hotkey-<glyph>`, fallback `plugin-config` for Plugins), plugin sidebar
  (configuration and hide buttons, `SidebarPanelSpec.packIcon` for panel buttons; the XP tracker uses `plugin-xp-overall`).
  Also wired: `tap-marker` (brief pulse at a tap) and `long-press-ring` (ring closing in while a finger is held; `src/mobile/feedback.ts`, hooked
  into `TouchInput`; absent pack = nothing drawn), and the More menu's icon row (`hotkey-fullscreen/settings/logout`; Settings taps the original Options
  stone, Logout the original Exit button = the Exit to Lobby/Login panel). `hotkey-world-switch` is imported but unused: 623 has no in-game world
  switcher (the lobby world list is reached through Exit to Lobby). Not wired: `app-icon-*` (PWA manifest uses our own committed icons); `stone-bg*` (the stones are the original
  623 widgets now, drawn by the interface painter, not shell copies).
- **Extracting the OSRS art (operator-local)**: `bun tools/extract-osrs-sprites.ts --mobile` reads the OSRS flat-file cache (default
  `<scorpia-repo>/caches/osrs-243_2026-11-26`, read only) and writes named PNGs to ignored `local/mobile-assets-src/osrs/`; then
  `bun tools/import-mobile-assets.ts local/mobile-assets-src/osrs` imports them. `--list`, `--ids 1612-1621` (raw `<group>-<frame>.png`) and
  `--interfaces 601,892,897` (sprite ids used by OSRS interface components) help find more. Sources of the ids: interface 601 `TOPLEVEL_OSM`
  (stone backgrounds 5767 idle / 5769 open; side-tab icons 898-910, 168, 1709, 4795, 3560), 897/898 `ORBS_OSM` (round buttons 5794-5796),
  `CLICKCIRCLE_FILLED/OUTLINE` 1625/1626 (tap marker / long-press ring, first frame), 4795 keyboard, 5798 plug, 908 wrench, 1191 door, 3020 globe.
  Families imported as `tab-<group>`, `prayer-<group>` (100-154: prayer on/off/disabled variants, names not decoded), `status-<group>` (502-577,
  1059-1069: orb, poison/venom/status and similar icons). No OSRS sprite was found for chat, panel/enlarge, drag, more or collapse/expand
  (code-drawn glyphs stay); `OSM_*` 1615-1621 are tutorial overlays (large illustrations) and were not imported.
- **Sources searched (Dec 2026, read only)**: `<scorpia-repo>/packages/client-web` (Scorpia web client: `public/runelite/` RuneLite sidebar
  + 24 skill icons incl. sailing, `build/gameframe317/` 317-era frame pieces, `mode-icons/` chat crowns), `<tsps-repo>/client/public/runelite`
  (same plus Quest Helper icons), `scorpia-web` (site logo/favicon/banners only), `2010scape-client-mobile-osrs` (PWA icons 192/512, docs
  screenshots), `rs2011-ts` (docs screenshots only). **None contains the OSRS-Mobile art as files**: the Scorpia client reads it at run time from the Jagex OSRS cache in `newserver/caches/`
  (`runelite/api/gameval/SpriteID.ts` names only a few ids); `tools/extract-osrs-sprites.ts` (above) decodes it from there.
- **Licence**: RuneLite icons are BSD-2-Clause (RuneLite contributors), but the art they depict (skills, notes, config) follows Jagex's look;
  OSRS cache sprites, `gameframe317` and all Jagex-derived art are Jagex property. Nothing from the pack is committed; each operator imports their
  own copy locally. Keep the RuneLite `LICENSE.md` next to any redistributed copy of those files. Our own PWA icons are project art.

### 9a. Hotkeys, left edge and side-stone collapse (2026-12-24)

OSRS Mobile's left edge replaces the old chat/keyboard/plugins/More strip in the world frame: logout, chat and keyboard at the top; a framed
rail of five assignable hotkeys; the "Hotkeys" button (tap: fold the rail, saved; hold: next of 3 saved layouts); the popout button (plugin
drawer; hold, or the drawer's "..." button, opens More, which has a picker per slot). Code: `src/mobile/hotkeys.ts` (slots, layouts, modes),
`leftColumn` in `src/layout/mobile.ts`, `shell.ts`. Stored under `rs623-mobile-hotkeys`.

- Defaults: Run (taps the original orb; lit from varp 173), Tap to drop (`shift-drop` forced; inventory tinted red; rune pouches "Empty",
  never "Drop"; kept across a logout shorter than 5 minutes), NPC highlight (long press: Tag / Tag-All; `npc-info` draws tagged NPCs' tile
  and name, only while on), Edit ground items (+ / - beside items within 8 tiles; `ground-items` highlighted / hidden lists), Tile markers
  (a tap marks / unmarks; `ground-markers`). Edit ground items and Tile markers exclude each other; all modes end on leaving the world.
- Also assignable: side panels, Special attack, Quick prayers, Keyboard, Logout, ground item labels, tile highlighting.
- Deviations from OSRS: every hotkey acts on tap (no per-feature long press); no Cure Poison, Entity Interactions, Single tap, Account or
  Socials (no 623 equivalent here); NPC highlight draws tile and name, not a model outline.
- Side stones: the arrow above them hides the second (laid-back) column (saved). The open tab's own stone closes the panel; Logout and
  scripts that select a tab after the first touch open it.
- Look: the column is composed from the original's own sprites in its sprite pixels (`src/mobile/skin.ts`; sizes `OSM` in
  `src/layout/mobile.ts`, 0.85 CSS px per sprite pixel, measured on an iPhone screenshot): stones 5767/5769 (hotkeys), 5773-5775 (top),
  5783 (Hotkeys), 5776 (popout), rail cap 5784, nine-slice frame 5814-5822, caption in p11 (494), run boot 1069/1070; icons tap to drop
  4799, NPC 5797, ground edit 4801, tiles 4800, ground labels 4817, special 4813, quick prayers 4811, popout 4797, logout 3560, chat
  664, keyboard 4794, arrows 4802/4803 and 4795/4796. The arrow points up while the rail is out. Code-drawn fallbacks without the
  pack. Side-panel hotkeys use the 623 stone icons. Extract with `tools/extract-osrs-sprites.ts --mobile`, then
  `tools/import-mobile-assets.ts local/mobile-assets-src`; `deploy/k8s/redeploy.sh` copies `local/mobile-assets/`.
- Check: `bun tests/mobile-hotkeys-flow.ts` (WebKit, iPhone landscape and portrait).

## 10. Status (2026-12-21: Scorpia-style gameframe)
Implemented: `src/mobile/{frame,hitslop,shell,touch,gestures,keyboard,mode,icons,feedback}.ts`, `src/layout/mobile.ts` (shell buttons,
logical insets), `mobileUiDensity` in `src/layout/display.ts`, `InterfaceState.setPresentation` (`src/ui/state.ts`) and the painter's
`presentation.hidden` check. The earlier phase (rails of copied stones, magnified panel/chat copies, docked portrait panel) was removed.
Verification: `bun test tests/mobile.test.ts` (density, landscape/portrait boxes, stone layers, no stone overlap over 11 screen sizes x 3
interface sizes,  shell buttons, hit-slop, gestures, keys);
`bun tests/mobile-flow.ts` (WebKit; also every interface size against painted minimap/orbs/panel/chat/buttons, every stone opening its own
tab, and two small phones 375x667 / 667x375; emulated Pixel 7 412x915 @2.625 and iPhone 17 Pro Max 440x956 @3, portrait and landscape, simulated
safe areas): touch login, idle, each main tab (inventory, stats, prayer, magic, equipment) opened and closed by its stone, chat collapse,
walk, camera drag, pinch, inventory Use (knife on logs -> make-X 905), long-press menu with a tapped row, NPC dialogue, shop (620/621)
and bank (762/763) opened and closed by touch: run per device 2026-12-21: 39/39 on the landscape devices,
32/33 on the two portrait ones (the flow did not find the wandering shop assistant, a known flake, so the shop steps were skipped; both
passed them in an earlier run of this layout), 13/13 stone checks on each small phone. Not verified on a physical phone.

**Still different from Scorpia** (gaps):
- No mobile top level in the 623 cache: the frame is composed from 746 by one layout step; the stones are the 623 art scaled up (42 CSS px
  cells; Scorpia's are about 32). Scorpia's collapse button and round orb buttons are not reproduced.
- Modals are moved and, if the scripts made them taller than the free space, shortened; they are never scaled down (Scorpia scales a
  modal isotropically when it does not fit). All 623 main modals fit 512x334 by design, so this has not been needed yet.
- No per-interface touch fixups (Scorpia `phoneWidgetFixups`: e.g. 44 px dialogue continue bars, make-X quantity buttons) and no taller
  dialogue option rows (`mobileDialogueOptions`); only the shared hit-slop.
- Chat keyboard: no "tap elsewhere hides the keyboard" rule, no native name-prompt handling (Scorpia `MobileNamePrompt`).
- No sideways-first item pickup in scrolling lists (the Drag items setting switches the whole list mode instead), no Safari landscape
  lock prompt, no mobile login/world-select layout (the login screens keep the classic 765x503 fill).
- Unknown 746:71 (a 20 px wide strip with sprite 2319 above the chat) is left where the scripts put it.

## 11. Phasing
Done: mode/toggle, gestures, touch dispatch, camera nudge, keyboard bridge, sidebar drawer, viewport/PWA meta, overlay sprite pack,
Scorpia-style gameframe (this change). Next candidates: per-interface touch fixups, modal down-scaling, mobile login layout,
haptics, configurable hotkeys, minimap zoom, physical iOS/Android verification.
