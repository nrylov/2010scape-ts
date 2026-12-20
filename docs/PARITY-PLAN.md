# Parity plan: TypeScript web client vs the regular revision-623 client

Planner output, 2026-12-19. Read with `docs/WORKER-BRIEF.md`, `docs/REQUIREMENTS.md`, `README.md`, `docs/RENDERER.md`.
Model routing follows `~/Repositories/2010scape/docs/agent-efficiency.md` (haiku = mechanical/high volume, sonnet =
standard multi-step, opus = hard protocol/renderer reasoning for a narrow problem, fable = design questions only).
Everything below marked "measured" was counted with `rg`/`wc` on HEAD `ae39de4`; nothing was run.

## 0. Measured gap snapshot

| Area | Measured state | Source |
| --- | --- | --- |
| Server opcodes | Size table knows 118 (0-117). 67 are named in our `ServerOp`; the server's enum names 70. | `src/game/shared/packet-sizes.ts`, `src/game/shared/protocol.ts`, `~/Repositories/2010scape/packages/shared/src/protocol.ts` |
| Named but never handled (24) | CameraMove 24, CameraLookAt 67, CameraReset 21, CameraShake 0, ClanMember 46, ClanMembers 80, ClanMessage 109, GroundItemUpdate 68, IgnoreList 57, IgnoreUpdate 108, Jingle 85, Music 62, ObjectAnim 16, PlayerOption 11, PrivateMessageTo 103, PrivateStatus 89, PublicChat 61, PublicTradeStatus 44, SpotGraphic 101, SystemUpdate 5, Weight 14, WorldList 76; Logout 19 / LogoutToLobby 45 only close the socket (`src/game/session.ts:181`) | no `case ServerOp.X` in `src/game/world.ts`, absent from `PACKETS` in `src/ui/runtime.ts:23` |
| Sent by the server, not even named here (3) | IfSetAngle 66, IfSetPosition 91, MinimapState 13 | server enum; `docs/protocol-623.md` sections "Interface pixel position (opcode91)", "Interface model angle (opcode 66)" |
| Unnamed opcodes | 48 of 118 have a size but no name in either repo (the server never sends them today). | derive only when a feature needs one |
| Handled as state only | SoundEffect/VorbisSound, Projectile, HintArrow, GroundItemAdd/Remove, ObjectAdd/Remove, GrandExchangeSlot, hits (`recordHit`) are decoded in `world.ts` but nothing renders or plays them. | `src/game/world.ts:98-250` |
| Player masks | Read and discarded: 0x1 move type, 0x400 temp move type, 0x2000 force move (9 bytes), 0x800 force chat, 0x1000 and 0x8 graphics, 0x100, 0x200, 0x8000, 0x10000, 0x40000. Kept: appearance, animation, face direction/entity, hits. | `src/game/world.ts:414-454` |
| NPC masks | Read and discarded: 0x800 graphic, 0x20 force chat, others in 520-535. Kept: hits, animation, facing. | `src/game/world.ts:520-535` |
| Client opcodes | All 66 named `ClientOp` are referenced from `src/game/session.ts` / `src/ui/outgoing.ts`; component drag (46, 16 bytes) and 17 other sized opcodes are unnamed. | `packet-sizes.ts`, `protocol-623.md` "Component drag (46...)" |
| CS2 | The cache has 3,872 scripts using 573 distinct opcodes (`2010scape-client/docs/client-parity.md:57-59`). Our command files contain about 400 distinct opcode literals (upper bound, includes non-opcode numbers); 9 explicit STUB sites in `src/ui/hostCommands.ts`. `docs/interfaces-623.md`, cited by `hostCommands.ts:5`, does not exist. No per-opcode audit is committed. | `src/ui/*.ts`, `src/login/loginCommands.ts` |
| 2D UI | Canvas2D (`src/ui/Rs623Ui.ts:100`, `src/ui/painter.ts`), its own rAF loop separate from the scene's (`src/render/index.ts:167`). | two canvases, two loops |
| Interface media | `src/ui/itemIcons.ts` 4 lines, `itemIconsImpl.ts` 19, `modelHost.ts` 18, `audio.ts` 12: placeholders. | `wc -l` |
| Scene | Plane 0 + bridges only, no dynamic regions (RebuildDynamic is parsed at `world.ts:128` but the renderer cannot build it), locs static, no sky/shadows/particles, water is a tint. | `docs/RENDERER.md` "Known gaps" |
| Plugins | 3 files, 176 lines; hooks for keys, tick, camera, menu, packets (read only), login. No render, widget, overlay or config-UI hooks. | `src/plugins/api.ts` |
| Tests | 7 files, 207 lines; one unit test (`tests/plugins.test.ts`), the rest are Playwright flows. No packet-decoder or CS2 unit tests. | `tests/` |

## 1. Parity definition and verification

**Definition.** For every feature the regular 623 client exposes, the web client (a) accepts the same server bytes and
emits the same client bytes, (b) shows the same pixels within a stated tolerance at the same game state, and (c) has the
same timing (20 ms client cycle, 600 ms server tick, animation frame lengths from the cache). "Recreated" panels, guessed
ids and custom layouts never count. A feature is "at parity" only when all applicable evidence types below exist.

**Evidence types (none needs the owner's server; all use the scratch stack 59310/59320/59331 or ports 59340-59399).**

1. **Byte-level tests (`tests/unit/*.test.ts`, `bun test tests/unit/<file>`).** Each packet/mask decoder is fed fixtures
   captured from the scratch server through the relay (W00 adds a capture switch to `tools/relay.ts` writing to ignored
   `local/captures/`), and each outgoing packet is compared with the layout in `protocol-623.md`. Agreement between our
   decoder and the server encoder is not proof: every new layout cites the decompiled-client method (as
   `protocol.ts` comments already do, e.g. "client ii.java opcode 90").
2. **Coverage audits (deterministic, committed as tables).** `tools/audit-packets.ts` prints named/handled/rendered per
   opcode and per mask bit; `tools/audit-cs2.ts` decodes every script in the cache and prints opcodes used vs
   `NativeInterfaces.supports()` (`src/ui/runtime.ts:232`) vs STUB, grouped by interface. Both write
   `docs/coverage/*.md`. Target: 0 unsupported opcodes, 0 stubs, 0 named-unhandled packets.
3. **Side-by-side reference shots.** The reference is the shipped original engine in `~/Repositories/2010scape-client`
   (TeaVM build of the 623 gamepack), run read-only from that repo on a port in 59340-59399 against the *scratch*
   server (never the owner's world or pods). `tools/parity/shot.ts` (W00) logs the same scratch account into both
   clients at the same tile, plane and camera (console `tele x y`; fixed yaw/pitch/zoom), freezes on a tick
   boundary and writes `local/parity/<case>/{ref,web,diff}.png` plus a per-region mismatch ratio. Cases live in
   `tests/parity/cases.json` (tile, camera, interface to open, mask region). If the reference client cannot be run
   headless in WebKit, fall back to owner-supplied reference screenshots per case (open question Q1).
4. **Timing traces.** `tests/parity/timing.ts` records per-frame actor position/orientation/animation frame for a
   scripted walk/run/turn and compares against values computed from the cache seq/BAS data and the original
   client's movement rules (decompiled method cited in the test).
5. **Performance.** `tests/fps.ts` extended: frame-time p50/p95/p99 over 30 s at 1280x800 and 1920x1080 for five fixed
   scenes (Lumbridge, Varrock square, GE, Falador, bank interface open), high and safe, plus a CPU-throttled run and
   a forced low-power/integrated-GPU run where the browser allows it. Pass: p95 <= 16.7 ms high on the dev machine,
   p95 <= 16.7 ms safe under 4x CPU throttle, no single frame > 50 ms after load. Phone/low-end claims need hardware.
6. **Flow tests (Playwright WebKit).** One scripted flow per workstream under `tests/flows/`, asserting client state
   and server-visible effects (e.g. item moved, dialogue advanced), with screenshots under `local/`.

A workstream is done when: its acceptance list passes, its audit rows are green, `bunx tsc --noEmit` passes, and its
report states what was *not* verified.

## 2. File ownership rules (one checkout, parallel workers)

- Each workstream owns the path set in its table row. Paths marked (new) do not exist yet. Nobody else edits them.
- **Integration seams** `src/game-view.ts`, `src/main.ts`, `src/ui/Rs623Ui.ts`, `src/game/world.ts`,
  `src/render/index.ts`, `src/game/shared/protocol.ts`, `index.html`, `README.md` are owned by the coordinator. A
  worker may add at most one import line and one registration call per seam with a surgical Edit (WORKER-BRIEF rule),
  or append enum members to `protocol.ts`. Anything larger goes in the report as a requested seam change.
- W00 creates the registries that make this possible: `src/game/handlers/index.ts` (opcode -> handler; `world.ts`
  becomes a dispatcher), `src/game/masks/index.ts` (mask bit -> decoder callback), `src/render/passes/index.ts`
  (ordered render passes sharing the one GL context), `src/overlay/index.ts` (2D-over-3D draw list).
- Tests: each workstream owns `tests/unit/<ws>*.test.ts`, `tests/flows/<ws>*.ts`, and its rows in `cases.json`
  (append only). Docs: each owns `docs/parity/<ws>.md`; the coordinator folds results into README.

## 3. Workstreams

Size: S <= 1 day of agent work, M = 2-4, L = 5+. "Tier" is the default worker; escalate only the named hard part.

### P0: blocks daily play

| ID | Scope | Owns | Tier | Size | Depends |
| --- | --- | --- | --- | --- | --- |
| W00 | Seams and harness: handler/mask/pass/overlay registries, relay capture, `audit-packets`, `audit-cs2`, parity shot tool, unit-test layout, first coverage tables | `src/game/handlers/index.ts` (new), `src/game/masks/index.ts` (new), `src/render/passes/index.ts` (new), `src/overlay/index.ts` (new), `tools/audit-*.ts`, `tools/parity/**`, `tools/relay.ts`, `tests/unit/harness*`, `tests/parity/**`, `docs/coverage/**`; temporary sole owner of all seams | sonnet (opus review of the registry API) | M | none |
| **WM** | **Right-click menus and targeting (owner top priority; full spec and tasks in section 3a)** | `src/ui/menu.ts`, `src/ui/input.ts` (until hand-over to W05), `src/picking.ts`, `src/menu/**` (new), `src/game/handlers/options.ts` (new), `docs/parity/MENUS.md` (new), `tests/unit/menu*.test.ts`, `tests/flows/menu*.ts` | opus for the spec (M0), sonnet for implementation | L | W00 for M2+; M0 starts now |
| W01 | Actor motion and animation: original movement queue (walk/run/crawl speeds, catch-up, teleport snap), turn rate and facing (face entity, face direction, face while moving), BAS turn/walk-back/sidestep sequences, move-type and temp-move-type masks, force move, layered/interleaved sequences (walk + attack), seq priorities, per-frame normals, face priorities, NPC multi-form transforms, equipment animation offsets | `src/render/actors/**`, `src/game/masks/movement.ts` (new), `src/game/masks/animation.ts` (new), `src/game/actors/**` (new) | opus | L | W00 |
| W02 | Camera: original follow camera (smoothing, pitch/zoom limits, terrain/roof pitch clamp), mouse-drag/arrow input rates, scripted camera packets 24/67/21/0, CS2 camera ops used by the title scene kept working | `src/render/camera.ts`, `src/game/handlers/camera.ts` (new), `src/login/cutsceneCamera.ts`, `src/plugins/wasd-camera.ts` | sonnet | M | W00 |
| W03 | GPU 2D painter and frame loop: WebGL2 painter replacing Canvas2D (sprites atlas, glyph atlas with the cache fonts, clip rects, alpha/gradients, lines, rotated sprites), one canvas / one context / one rAF loop with the scene, dirty-region or retained batches, text cursor/caret rendering, chat name prefix rendering | `src/ui/painter.ts`, `src/ui/gl/**` (new), `src/ui/font.ts`, `src/ui/sprite.ts`, `src/ui/assets.ts`, `tests/fps.ts` | opus | L | W00 |
| W04 | Interface media: item icons (model -> sprite with outline/shadow/stack count/noted template, exact original icon camera), model widgets (type 6) incl. IfSetModel/NpcHead/PlayerHead/IfSetAnim/IfSetAngle, chatheads with animation, minimap widget dots | `src/ui/itemIcons.ts`, `src/ui/itemIconsImpl.ts`, `src/ui/modelHost.ts`, `src/ui/items.ts`, `src/ui/media/**` (new), `src/game/handlers/ifmedia.ts` (new) | sonnet (opus for icon projection match) | M | W00; W03 texture API (can start on an ImageBitmap interface) |
| W05 | Interaction: dialogue end to end (continue, options, make-X, enter amount/name, item search), examine for all entity kinds and items, inventory ops 1-10, item-on-item/object/npc/player/ground, component drag/drop (client 46) incl. bank and inventory swap/insert, CloseInterface, text-entry fields. Menus, targeting and Examine are WM's, not W05's | `src/ui/outgoing.ts`, `src/ui/events.ts`, `src/interact/**` (new); `src/ui/input.ts` only after WM hands it over | sonnet (opus for drag packet 46 if the layout is disputed) | M | W00, WM |
| W06 | CS2 completeness: implement every opcode the audit lists, remove all STUBs, Java int/overflow semantics, arrays, long/string ops, enum/struct/param queries, hook/listener kinds (resize, var/inv/stat transmit, timer, drag, key), script 42 branches; write the missing `docs/interfaces-623.md` | `src/ui/vm.ts`, `src/ui/script.ts`, `src/ui/hostCommands.ts`, `src/ui/widget-commands.ts`, `src/ui/queries.ts`, `src/ui/item-queries.ts`, `src/ui/strings.ts`, `src/ui/math.ts`, `src/ui/config.ts`, `src/ui/state.ts`, `src/ui/widget.ts`, `src/ui/runtime.ts`, `docs/interfaces-623.md` (new) | sonnet lead; haiku for batches of same-shaped opcodes from a prepared table; opcode semantics come from decompiled `ot.java`, not guesses | L | W00 audit |
| W07 | Scene completeness: all four planes, roof hiding by player position, bridge/link-below flags, region streaming while walking (load ring, unload), RebuildDynamic (instanced chunks with rotation), ObjectAdd/Remove/ObjectAnim applied to the mesh, animated locs, varbit multi-state locs fed from `world.varbits`, contour types 2-5, cross-square large locs | `src/scene/**` except `minimap.ts`, `src/render/passes/scene*.ts` (new), `src/game/handlers/zone-locs.ts` (new), `src/login/scene.ts` | opus | L | W00 |
| W08 | World overlays: overhead public chat with colours/effects (PublicChat 61, force chat masks), hit splats and health bars with original timing and stacking, head icons (prayer/skull/hint), HintArrow 69, player/NPC name-less overlays per original, ground items (model piles, stacking, GroundItemUpdate 68, menu order), minimap dots (players/NPCs/items/friends), map-function icons, map-scene sprites, destination flag, compass, MinimapState 13 | `src/overlay/**` except `index.ts`, `src/game/masks/chat.ts` (new), `src/game/masks/hits.ts` (new), `src/game/handlers/zone-items.ts` (new), `src/game/handlers/hint.ts` (new), `src/scene/minimap.ts`, `src/ui/minimapHost.ts`, `src/ui/viewport.ts` | sonnet | L | W00; W03 for final draw path (start on the overlay list API) |

### P1: required for parity, not for a basic session

| ID | Scope | Owns | Tier | Size | Depends |
| --- | --- | --- | --- | --- | --- |
| W09 | Effects: spot animations on actors (both graphic masks, height/delay/rotation) and tiles (SpotGraphic 101), projectiles 86 (arc, start/end height, tracking targets, delay), particle emitters/effectors from model data | `src/render/effects/**` (new), `src/game/masks/graphics.ts` (new), `src/game/handlers/effects.ts` (new) | sonnet; opus for particles | M-L | W01 |
| W10 | HD fidelity and Safe mode: environment/sun/fog exactly as the original GL path, sky box and sky colour transitions, water shader (incl. underwater/depth overlay opcodes 13/14), material animation (animU/V), blanch/brightness, terrain blending, dynamic shadows, bloom, point lights from locs, draw distance; Safe = same passes with switches off; low-end GPU profile | `src/render/shaders.ts`, `src/render/textures.ts`, `src/render/hd/**` (new), `src/scene/materials.ts` (transferred from W07 by agreement), `src/render/texgen/**` | opus | L | W07 pass API; reference shots (Q1) |
| W11 | Lobby and session lifecycle: lobby login + lobby interfaces, WorldList 76, world select, lobby -> game, Logout 19 vs LogoutToLobby 45, reconnect (login type 18, `protocol-623.md` "Game reconnect"), SystemUpdate 5 timer, idle logout, connection-lost overlay | `src/login/Login623.ts`, `src/login/session.ts`, `src/login/loginCommands.ts`, `src/login/keyTable.ts`, `src/lobby/**` (new), `src/game/connect.ts`, `src/game/session.ts`, `src/game/handlers/session.ts` (new) | sonnet (opus for reconnect/ISAAC edge cases) | M | W00, W06 for lobby scripts |
| W12 | Audio: music (archive 6 MIDI + instrument/patch archives, fades, Music 62), jingles 85, synth effects (archive 4, SoundEffect 92 incl. rate/repeat/delay), vorbis (archive 14, VorbisSound 37), area/ambient loc sounds, CS2 audio ops, volume varps, WebAudio unlock/suspend | `src/audio/**` (new), `src/ui/audio.ts`, `src/game/handlers/audio.ts` (new) | opus for the synth/MIDI port, sonnet for wiring | L | W00 |
| W13 | Social and chat state: friends/ignore/clan packets (2, 57, 108, 80, 46, 109), PM to/from (103, 56), PrivateStatus 89, PublicTradeStatus 44, chat filters, chat history types, quick chat, Weight 14 and RunEnergy 7 into the UI, Message 4 all types (trade/duel/assist requests, clickable) | `src/ui/chat.ts`, `src/game/handlers/social.ts` (new), `src/game/handlers/chat.ts` (new), `src/social/**` (new) | sonnet | M | W00, W06 for the host ops it feeds |
| W14 | Layout modes and settings: fixed / resizable / fullscreen top-level interfaces (548/746), DisplayMode 58, resize listeners, IfSetPosition 91, graphics/audio/control options interfaces driving real settings, persistence in localStorage with the original preference fields, cursors from the cache | `src/ui/layout.ts`, `src/settings/**` (new), `src/game/handlers/ifpos.ts` (new) | sonnet | M | W03, W06 |
| W15 | Packet remainder: for each still-unnamed server/client opcode, decide from the decompiled client and server source whether any 623 feature needs it; name, document and implement those; mark the rest "not sent by this server" in `docs/coverage/packets.md` | `src/game/handlers/misc.ts` (new), `docs/coverage/packets.md` (after W00) | haiku for the table sweep, sonnet for implementations | S-M | W00; runs last among packet work |

### P2: after P0/P1

| ID | Scope | Owns | Tier | Size | Depends |
| --- | --- | --- | --- | --- | --- |
| W16 | Plugin API breadth: render/overlay hooks, widget tree read access, menu entry mutation with ids, packet interception policy (read-only stays default), config UI panel, plugin loading/enable list, API docs, 3 reference plugins | `src/plugins/**`, `docs/PLUGINS.md` (new), `tests/plugins.test.ts` | sonnet (fable only for the API shape decision) | M | W03, W05, W08 |
| W17 | Mobile/touch: touch state machine, long-press menu, pinch zoom, on-screen keyboard bridge, `/mobile` layout using the same engine | `src/mobile/**` (new) | sonnet | L | W14; owner go-ahead |
| W18 | World map (interface + map data), Grand Exchange slot rendering from GrandExchangeSlot 36, remaining minigame/camera-shake polish found by audits | `src/worldmap/**` (new), `src/game/handlers/ge.ts` (new) | sonnet | M | W06, W04 |

### 3a. WM: right-click menus and targeting (top priority)

The owner reports that in-game menus are wrong. Plan first, then implement completely; nothing is coded before
`docs/parity/MENUS.md` (M0) is reviewed.

**Measured state.** Two unrelated entry models exist: widget menus in `src/ui/menu.ts` + `src/ui/input.ts:103-149`
(read from client `ag.a`/`uba.a`) and scene menus as `{option,target,run}` closures in `src/picking.ts:53-104` +
`src/game-view.ts:110-118`. The scene path has no Examine entries, no combat levels, no varbit transforms, no
"Use X -> Y"/spell-target entries, picks actors by a screen-space radius and locs/items by ground tile, sorts by
distance instead of the client's rules, and reads `playerOptions` that nothing fills (PlayerOption 11 is unhandled).
There is no code that sends ObjectExamine 16, NpcExamine 75 or GroundItemExamine 68 (`rg -i examine src` finds only the
enum). `menu.ts:17` declares `Cancel: 1006`, while the decompiled client adds Cancel with action 1003 (`nr.java:124`)
and uses 1006 for NPC Examine (`fe.java:124`): M0 must settle this before anything keys on those numbers.

**Authority** (read-only): `~/Repositories/2010scape/local/reference/623-clean-cfr/` and
`local/reference/notes/client-packets.md`. Entry add = `oca.a` (entry class `rm`); builders: `uv.java` (scene walk:
Walk here 60, selected-item/spell on tile 57/17, ground items 58 + ops + Examine 1009, locs 44 + ops + Examine 1011),
`fe.java` (NPCs: use-on 20, ops, Examine 1006), `mga.java` (players: use-on 16, self 50, ops from the server option
table `pca.K`, greyed non-interactive name line), `rw.java` (inventory-style widget ops 1002/1008/1012/1010/1004),
`ag.java` (widget ops, `"X -> Y"` at line 123), `client.java:1550-1558`; dispatch `uba.java` (1,154 lines); layout
`ir.java`; hover text `eh.java:59`; draw `fg.java`; level colours `rn.java:107-131`; strings `wr.java:283-291`
("Examine", "Choose Option", " more options", "Walk here", "level: ", "rating: "). The shipped client in
`~/Repositories/2010scape-client` runs this same code compiled, so it is the visual reference, not a second spec.

**Tasks**

| ID | Task | Tier | Size | Output |
| --- | --- | --- | --- | --- |
| M0 | Spec: read the files above end to end and write `docs/parity/MENUS.md` with one numbered rule per behaviour in the checklist below, each citing class.method/line; an action-code table (code -> meaning -> packet -> byte layout -> `CLIENT_PACKET_SIZES` entry); the insertion-order algorithm as pseudocode; open contradictions with our code | opus | M | spec doc only, read-only on `src/` |
| M1 | Unified entry model in `src/menu/`: one `MenuEntry` (option, target, action code, params, priority flag, cursor), one builder pipeline for scene + widgets + minimap, one dispatcher; `plugins/api.ts` `MenuEntry` becomes a view of it (seam change via coordinator); pure functions, unit-tested without a browser | sonnet | M | `src/menu/**`, `tests/unit/menu-model.test.ts` |
| M2 | Scene builders: NPC (transform by varbit/varp, combat level suffix and colour vs local combat level, option gating), player (PlayerOption 11 table incl. the "below Walk here" priority byte, cursor id, own-player handling, team/clan colouring if present in 623), loc (transform, ops, hidden ops), ground items (stack order on a tile, ops, amounts), Walk here, Examine for all four | sonnet | L | `src/menu/scene/**`, `src/game/handlers/options.ts` |
| M3 | Model-accurate picking: per-entity hit test equivalent to the client's (rendered model bounds/face test, not tile or radius), draw-order depth for overlap, entities under roofs/other planes excluded as in the client | sonnet; opus if the client test must be reverse-engineered from the GL path | M | `src/picking.ts` |
| M4 | Target modes: selected item ("Use X -> Y") and selected spell/component ("Cast S -> Y") against NPC, player, loc, ground item, widget, tile; target-mask filtering (which entity kinds a component accepts); what the menu contains while a target is active; cancel by right-click/Esc/interface close; correct packets (ItemOn*/InterfaceOn*) | sonnet | M | `src/menu/target.ts`, edits in `src/ui/input.ts` |
| M5 | Widget menus: ops 1-10 ordering around the target verb, inventory/equipment/bank/shop item ops (Wear/Wield/Drop/Use/Examine and server-set ops from IfSetEvents), "Continue", component Examine, minimap click + compass ("Face North"), orbs (run/prayer/summoning/XP/world map), chatbox name menus (Add friend/ignore/Report/Message), friends/ignore/clan list menus | sonnet | L | `src/menu/widget/**`, edits in `src/ui/input.ts` |
| M6 | Presentation and input: header/rows/outline/colours for SD and HD variants, width from widest entry, positioning and clamping in fixed and resizable frames, hover highlight, close when the pointer leaves by the client's margin, "option target / N more options" top-left text and its colours, left-click = top entry, one-button-mouse setting, shift/ctrl modifiers exactly as the client applies them (ctrl-run on walk, any modifier-gated ops), drag threshold vs click, right-click while dragging, menu open while a modal or target is active, cursor sprite per top entry | sonnet | M | `src/ui/menu.ts`, `src/ui/input.ts` |
| M7 | Examine and packet confirmation: byte-exact senders for 16/75/68 and item examine, each layout proved from `uba.java` and checked against `CLIENT_PACKET_SIZES` and the server decoder in `local/server-src`; unit tests assert bytes | sonnet (opus only if client and server disagree) | S | `src/menu/dispatch.ts`, `tests/unit/menu-packets.test.ts` |

M0 is first and alone. M1 follows; then M2+M3 and M4+M5 as two parallel pairs (disjoint subdirectories), then M6, M7.
WM occupies at most two of the four worker slots.

**Spec checklist for M0** (every item becomes a rule or an explicit "not in 623"): entry insertion order and how it
maps to display order (last added = top = left-click default; Cancel always bottom); order across kinds under one
pointer (actors, locs, ground items, widgets, Walk here) and within a kind (op index, priority-flagged ops such as
low-priority "Attack" on higher-level NPCs, player options flagged "below Walk here"); the `oca.a` boolean arguments
(the Examine calls pass a cross-plane comparison, the player name line passes a different flag pair); target colour
tags (ffff00 NPC, ffffff player, 00ffff loc, ff9040 item, cccccc inert) and nested tags; `(level-N)` / "level: " /
"rating: " suffix text and the `rn` colour thresholds; NPC/loc transforms and what happens when the transform is
null; ground-item default ops when the definition has none; menu geometry constants in `ir.a`/`fg.a` (already
partly in `menu.ts`, to be re-verified incl. the HD variant); hover text rules in `eh.a` (when "N more options" shows,
count = entries - 2); mouse-button mode; modifier keys; drag vs click; cancel semantics; behaviour with an open
modal, a selected target, or the world map; cursors; every action code handled in `uba.a` with its packet.

**Verification**

1. *Rule tests (`bun test tests/unit/menu*.test.ts`).* A fixture describes a pointer situation (entities with
   definitions pulled from the cache by id, varbits, local combat level, server player-option table, selected
   item/spell, modifier keys); the expected value is the ordered list of `option | target-with-tags | action code |
   params`, written by hand from the MENUS.md rules and citing the rule numbers. At least 60 fixtures: each entity
   kind alone, every pairwise overlap, each target mode on each kind, level colours at each threshold boundary, each
   player-option priority combination, transforms on/off, empty ops, inventory/equipment/bank items, minimap, orbs,
   chat names.
2. *Packet tests.* Every action code's bytes asserted against the layout table in MENUS.md.
3. *Menu snapshots in WebKit (`tests/flows/menu-*.ts`).* On the scratch world, teleport to fixed spots (Lumbridge
   castle NPCs, a door, a ground item dropped by the test account, a second logged-in test account as the other
   player), right-click at computed screen points, dump the live entry list as JSON and compare with committed
   expectations; also assert the server received the expected action for the top entry and for Examine (chat line).
4. *Screenshot checks.* Crop of the open menu and of the top-left hover text for 12 cases, diffed against the
   reference client at the same state (section 1.3; owner screenshots if Q1 is refused), tolerance 0 on text rows.
5. *Audit.* `tools/audit-packets.ts` shows PlayerOption 11 handled and client 16/75/68 sent; a table in MENUS.md
   maps every rule to its test ids, with no untested rule.

**Done when** all rules in MENUS.md have passing tests, the 12 screenshot cases match, no menu path uses closures
outside the dispatcher, and the report lists any rule that could not be confirmed in the decompiled client.

### Acceptance criteria per workstream

- **W00:** `bun tools/audit-packets.ts` and `bun tools/audit-cs2.ts` run offline against the local cache and write tables
  matching section 0; `world.ts` dispatches through the registry with unchanged behaviour (`tests/demo-flow.ts`,
  `tests/ui-flow.ts` still pass); one parity case (Lumbridge castle yard, fixed camera) produces ref/web/diff images or
  a documented blocker for Q1; relay capture replays one login session into a unit test.
- **W01:** timing trace for walk, run, run-then-stop, 90/180 degree turns, follow-NPC facing and force-move matches
  computed expectations within one client cycle; walk+emote layering matches the reference shot sequence; no mask bit
  in `world.ts:414-454` movement/animation set is discarded; no visible sliding or snapping in a 60 s recorded walk.
- **W02:** camera position after a scripted 10 s input sequence equals the reference within 1 unit; packets
  24/67/21/0 drive the camera in a server-scripted cutscene on the scratch world; pitch/zoom limits match.
- **W03:** zero `getContext("2d")` in the frame path (`rg` check; offline atlas building may use it); login screen, game
  frame, every side tab, chatbox and one modal (bank) diff < 0.5% against the Canvas2D baseline and the reference;
  caret blinks at the original rate; perf criteria of section 1.5 met with all tabs open.
- **W04:** inventory, equipment, bank and shop icons match reference sprites pixel-for-pixel for 50 sampled items
  incl. stacks and notes; NPC and player chatheads animate in dialogue; skill-guide and quest-reward models render.
- **WM:** see section 3a.
- **W05:** scripted flows pass: talk-to with options to completion, shop buy, bank deposit-X and tab drag, inventory
  swap, make-X and enter-amount prompts; every sent packet's bytes are asserted in unit tests against
  `protocol-623.md`.
- **W06:** audit shows 573/573 opcodes supported, 0 STUB hits while opening every interface id the server can open
  (list taken from the server's `content/*.json` and gameplay sources by `rg`), VM unit tests for arithmetic edge cases.
- **W07:** parity shots at Lumbridge castle upper floors, Varrock (roofs), a bridge, a dungeon, and one instanced
  area; walking 200 tiles in a line never shows unloaded terrain or a hitch > 50 ms; a server-opened door visibly
  changes; a fountain/fire loc animates.
- **W08:** reference shots for overhead chat (all colour/effect codes), each splat type, health bar decay, head icons,
  ground item pile, minimap with dots/icons/flag; `audit-packets` shows 61, 68, 69, 13 rendered.
- **W09-W15:** each has an equivalent list in its `docs/parity/<ws>.md` written by the worker *before* coding and
  approved by the coordinator; minimum bar is one flow test, the audit rows green, and reference shots for visuals.
  W10 additionally: per-region diff < 2% on five outdoor cases in HD and the Safe preset meeting the throttled budget.
  W12: PCM RMS/onset comparison against a recording of the reference for 5 tracks and 20 effects (or owner listening
  sign-off if capture is impossible).

## 4. Order and concurrency (max 4 workers)

```
W00 ──┬─> W01 ──> W09
      ├─> W02
      ├─> W03 ──┬─> W04 (may start early) ──> W18
      │         ├─> W14 ──> W17
      │         └─> W16
      ├─> WM (M0 starts before W00 ends) ──> W05 ──> W16
      ├─> W06 ──┬─> W11, W13, W14, W18
      ├─> W07 ──> W10
      ├─> W08
      ├─> W12
      └─> W15 (last)
```

| Wave | Concurrent | Notes |
| --- | --- | --- |
| 0 | W00 alone on `src/`, plus read-only prep: WM-M0 menu spec (opus), W06 opcode table (haiku), W03 design note | seams are rewritten here; nobody else edits src |
| 1 | WM (M1, then two sub-workers), W03, W06 | WM takes two slots once M1 lands; W01 or W07 takes the fourth slot until then |
| 1b | W01, W07 join as WM slots free | actors / scene, disjoint from WM except `src/picking.ts` (WM's) |
| 2 | W02, W05, W08, W04 | start each as a wave-1 slot frees; W05 and W06 both live in `src/ui` but on disjoint files |
| 3 | W09, W10, W11, W13 | |
| 4 | W12, W14, W15, W16 | W12 has no code dependencies and can be pulled forward whenever a slot is idle |
| 5 | W17, W18 | |

Same-directory pairs that must not overlap in time unless file lists are re-checked: WM/W03/W04/W05/W06 (`src/ui`;
WM and W03 both touch menu drawing: WM owns `menu.ts` and emits painter calls, W03 owns the painter),
W07/W10 (`src/scene/materials.ts` hand-over), W08/W13 (chat masks vs chat history).

## 5. Risks

1. **No reference pipeline.** Parity "judged side by side" needs the original engine running against the scratch server
   under automation. If that fails, every visual criterion degrades to manual owner review. Resolve in W00.
2. **Two canvases, two loops.** Canvas2D UI over a WebGL scene cannot reach a stable 60 fps on weak GPUs and makes
   model/item widgets awkward. W03 changes the frame architecture; W04/W08/W14 build on it, so its API must be fixed
   early (design note before code).
3. **Seam contention.** `world.ts` (542 lines) and `game-view.ts` (204) are touched by nearly every feature. Without
   W00's registries, parallel workers will overwrite each other.
4. **CS2 semantics.** Around 170 opcodes are missing or stubbed, and the only authority is obfuscated decompiled
   Java. Wrong stack effects corrupt scripts silently. Mitigation: the audit plus stack-balance checks per script.
5. **Mask and packet meanings unverified against the jar** (also flagged in the research report, line 61). Several
   discarded mask bits have no name here; W01/W08/W09 must cite client methods, not server encoders.
6. **HD fidelity has no written spec**; current constants come from tsps notes and look too bright
   (`docs/RENDERER.md`). W10 is research-heavy and may need the original GLSL/ARB programs extracted from the gamepack.
7. **Audio is a full synth + MIDI port** with no TS source in this repo; the shipped client plays PCM produced by
   the Java engine, so there is nothing to copy except the decompiled code.
8. **Performance targets beyond the dev machine** cannot be proven without hardware; texture generation on the CPU
   (2.7 s region load) and region streaming hitches are the likely offenders.
9. **Scratch server drift**: `local/server-src` is a snapshot of 2010scape HEAD; new server packets (e.g. the three
   in section 0) appear without notice. `audit-packets` should diff against the server enum on every run.

## 6. Open owner questions

- Q0. Menus: which specific menus look wrong today (scene entities, inventory, player options, ordering, colours)?
  A few annotated screenshots would let M0 confirm it covers the reported defects first.
- Q1. May workers run the shipped `2010scape-client` build (read-only, own port 59340-59399, scratch server only) as the
  automated reference? If not, will the owner supply reference screenshots for the case list?
- Q2. Is the 60 fps target tied to named hardware (which "slower GPU"), and is 50 Hz game logic with 60 Hz rendering
  and interpolation the accepted model?
- Q3. Safe mode: must it match the original client's Safe Mode look, or is "HD with features switched off" enough
  (REQUIREMENTS 3 implies the latter)?
- Q4. Lobby: must login always pass through the lobby as in the original, or stay optional?
- Q5. Are members-only interfaces and instanced content in scope for the first parity bar, or F2P surfaces first (as
  on the server roadmap)?
- Q6. Plugins: may plugins modify or drop packets, or read only (current API)?
- Q7. Is unit-test fixture capture of scratch-server traffic under ignored `local/captures/` acceptable, given no
  Jagex assets enter git?

## 7. Launch now

1. **WM-M0 Menu and targeting spec** (opus, M, read-only on `src/`): section 3a; writes only
   `docs/parity/MENUS.md`. Top priority; M1 starts the moment it is reviewed.
2. **W00 Seams and harness** (sonnet, M), alone on `src/`. Brief: sections 1, 2 and the W00 row and criteria.
3. **W03-design GPU UI frame architecture** (opus, S, read-only on `src/`): write `docs/parity/W03.md` covering
   the single-context design, painter API, glyph/sprite atlases, how W04 model widgets and W08 overlays submit draws,
   and the perf test list. Owns only that file. W03 implementation starts in wave 1 from this note.

Fourth slot if available: W06-prep CS2 opcode table (haiku, S, read-only): `docs/coverage/cs2-opcodes.md` listing each
opcode literal in `src/ui/*.ts` and `src/login/loginCommands.ts` with file:line and STUB flag.

As soon as W00 and M0 land: launch WM-M1, W03, W06 and one of W01/W07.

## 8. Status log (2026-12-19, coordinator)

Done and committed (details in each worker's doc/commit): WM menus (M0-M7 except entry cursors, R71 param check, R12 drag-right-click),
W01 motion/animation/facing, W02 camera, W04 item icons (pixel-exact vs reference) + chat heads/model widgets (approximate),
W05 interaction/dialogue (client bug fixed; inventory-drag and NPC retaliation timing are SERVER issues), W06 CS2 (573/573 opcodes
handled, 109 seam-only), W07 scene (planes, roofs, streaming, dynamic regions, live loc updates), W08 overhead chat + hit splats +
health bars + click cross + minimap flag (head icons, force-chat chat line missing), W09 effects (no particles for Lumbridge), W10
fidelity pass 1+2 (lighting, shadows, blend, water, particles, atlas paging), W11 lobby/session/reconnect, W12 audio (not judged by
ear; no animation/ambient sounds), W13 social, W14 layout/settings, W16 plugin API, shared NPC decoder.
Open: W03 GPU 2D painter (deferred: Canvas2D UI measured at ~0.45 ms/frame), W15 packet remainder, W17 mobile, W18 world map/GE slots,
head icons (prayer/skull), entry cursors, minimap icons/dots polish, particles for non-Lumbridge verified only by eye, spec fixture F37
correction, quick chat packets, server-side fixes (combat tick timing, inventory drag slot>=28).

### Boot loading screen (2026-12-20)
`src/loading/`: the original boot sequence. `progress.ts` is the `fc` stage table run by `cr.a` with `fp.g`'s label rule
("Checking for updates - N%" stages 0-10, "Fetching Updates - N%" 11-21); `overlay.ts` draws the applet's AWT bar (`hp.a`) until the
cache loading screens (`screens.ts`, archive 33 definitions + archive 32 4-component JPEG images + archive 13/32 fonts, slideshow and
cross-fades per `fp.g`/`raa.run`; the news element is skipped: no news server) are ready. Real work per stage (`src/main.ts`): master
index, loading screens, every reference table (stage 8), then the login interface, audio and the whole first title view (9 squares x 4
planes, map NPC models, atlas layers, 4 warm frames) under "Fetching Updates" 0-92%. The login screen fades in only when that is done
(20 s budget, then the static picture and the old cross-fade; 45 s scene timeout kept). Deviation: the original drops to a black
"Loading - please wait." box and then the 2D picture while its title map loads; ours loads the map under the loading screen so the
title is complete when shown. Measured (`bun tests/loading-flow.ts`, cold WebKit profile, scratch stack): reveal 4.2-4.5 s (was 0.6 s
with ~45 load changes over the next 5 s: squares, atlas layers, NPC models, picture/scene cross-fade), 0 changes after the reveal;
static/fault modes 1.6 s. Lobby entry: the picture shown for ~1.3 s and the black layer fading out are the 906 scripts' own camera-cut
transition (kept); world entry keeps the existing loading gate (`login-world-frames`: 0 hole frames).
