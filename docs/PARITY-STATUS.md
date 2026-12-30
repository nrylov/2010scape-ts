# Parity status against the regular revision-623 client

Checked 2026-12-22 against the current code and a private scratch stack (ports 59700-59732, Playwright WebKit).
It replaces the gap lists in `PARITY-PLAN.md` section 0 and `RENDERER.md`, which predate most of the work.

Evidence key: **live** = seen in the scratch client; **flow** = a `tests/*-flow.ts` run; **code** = read in the source
only. Nothing here is a pixel comparison with the original client, and no phone was used.
Size: S <= 1 day of agent work, M = 2-4, L = 5+.

## Open, ranked by player impact

| # | Item | Status | Size | Evidence |
| --- | --- | --- | --- | --- |
| 5 | Actor lean while turning and per-body-part turning / animations | NOT REACHABLE | - | no 623 render animation sets opcodes 27 / 31 / 33 / 34 / 36 / 55, and this server sends no per-part mask |
| 6 | Quick chat: menus (CS2 5050-5073), sending and incoming public/private/channel lines are implemented (`src/social/quickchat.ts`); driven in WebKit with two players (`tests/quickchat-flow.ts`, 6/6); number hotkeys are ignored in the menu opened from the friends list; item-search phrases not driven; report abuse (CS2 5002) sends client opcode 14, unit tested and filed once end to end in WebKit | PARTLY VERIFIED | - | `tests/quickchat.test.ts`; server `test/quickchat.test.ts` |
| 12 | Scenery and terrain differences from the original: some tree shadows, grass contrast, a mound by the Draynor road, um-shore tiles | PARTIAL | M | `RENDERER.md`, earlier side-by-side; not re-measured |
| 13 | Server opcodes 33, 60, 102 | VERIFIED MISSING | S | `coverage/packets.md`; skipped safely, the server does not send them |

Particle loc collision and positional force fields are not listed: no content reaches them (cache scan of the 203 emitter types and
61044 models). Emitter opcode 33 (`kea.A`, the only switch of the loc collision in `a.a`) is set by no emitter. The model force fields
(`kea` opcode 9 with effector vertices) exist only on the Christmas cupboards 47763-47765, which none of the 1512 decodable map squares places.

## Fixed in this pass

| Item | Before | Evidence now |
| --- | --- | --- |
| Map point lights and the Flickering effects option | No point lights were drawn | `jq` records of the map files (39714 lights, 1614 squares decode), `ag.a` / `np` ground pass, four tile lights on models, `jq.a` waveforms. See RENDERER.md "Point lights". Unit test `tests/lights.test.ts`; live WebKit harness `tests/lights-shot.ts` (Lumbridge castle, a Varrock house, an actor). Not compared side by side with the original; instanced regions by code only |
| Camera operations of the interface scripts (5500-5512) | Stack effect only in the game; 5505 / 5506 were documented the wrong way round (5505 is pitch, 5506 yaw) | `camera/scripts.ts`, `GameCamera` (`rs.b`, `tn.b` / `qp.b` / `vl.b` / `jc.e`, look-at mode 4, `oo.a`). Unit test `tests/camera-scripts.test.ts`; live WebKit: cache script 2618 turns and tilts the camera for arguments 1-4, 5511 / 5512 enter and leave the look-at mode. 5500 / 5501 / 5503 by code only. The step mode of command 6600 is not ported (no cache script calls it) |
| Website requests of the scripts (5400) | Stack effect only | Sends client packet 59 and opens the address of server packet 49. Reached by hooks on interfaces 801:18 and 907:15; this server ignores packet 59, so those links do nothing here, as with the original client. 5421 (login 596 / 673 / 910, game 767:39), 3107 and 3109 were already handled. Unit test `tests/website.test.ts`; live WebKit: script 1867 sends the packet, script 1666 calls `window.open`. A real click through a popup blocker, and packet 49 from a server, were not exercised |
| Particle drag (emitter opcode 4, 61 of 203 emitters) | Not applied | `a.a`; unit test `tests/particle-drag.test.ts`. Not compared side by side |
| Ground tilt, tweened frames, spot animations that hold an actor still | Not ported | Render animation opcodes 26 / 54 tilt 146 sets on slopes (`ec.a`); sequences with opcode 15 (3851) are tweened per client cycle (`da.a`), except on phones (low-memory profile: re-posing every cycle costs too much); spot animations with opcode 10 stop the path under a precedence-0 sequence (`pu.a`). Unit test `tests/actor-details.test.ts`; live WebKit: tilted cows, `tests/moving-anim-flow.ts` passes. Tilt is applied to the drawn model only (not picking or particle emitters). Not compared side by side |
| Ground decoration, idle animations, character shadows options | No effect | See `SETTINGS.md`. Unit test `tests/actor-details.test.ts` (shadow geometry); live WebKit: tufts disappear and the shadow disc draws. Idle animations not exercised with 50+ players |
| Actor face priorities | Priorities were not decoded; faces were drawn in model order | Ported the sort of the original GL model (`ji` constructor, `render/actors/faceOrder.ts`): material groups, blended faces last by priority; a transparency-animated model sorts every face by priority. Finding: the original HD renderer does not reorder opaque faces by priority, so this only changes blended and coplanar faces. Unit test `tests/face-order.test.ts`; live WebKit emote 8939 fade, no GL error. Not compared side by side with the original |
| Character design / makeover preview follows gender, style, colour and hair | CS2 403 / 404 / 410 / 411 had no backing state; female identity kits above 255 were not drawn | unit tests `tests/appearance-edit.test.ts`; live WebKit `::tutorialdesign`: preview and cards change. Confirm saves the female appearance. Server bug (2010scape, not fixed here): `creation.ts` maps style buttons to 18..37 but the cards are components 17..36, so the server saves a different style than previewed (Warrior is saved as Adventurer) |
| Minimap: broken fences and diagonal walls, dark lines across the map, missing bridge rails and decks, brown windmill floor | Diagonal walls were mirrored; every map square was rotated as its own image, so antialiased edges showed as lines; locs of bridge / ground-level planes, map-scene ground decorations and overlay opcode 7 colours were skipped | `gw.a`, `vi.a`, `g.a`, `eu.a`, `qm.q`. Unit test `tests/minimap-walls.test.ts`; live WebKit against the original client at seven places. Left out: the original moves icons up to 3 tiles at random per region load, varies the light on opcode 7 floors, and draws quest-area polygons and text elements |
| Minimap in instanced regions (player house) | Tiles were only built from level-0 meshes (the house is on level 1) and walls were skipped (server key test) | unit test `tests/stream-minimap.test.ts`; live WebKit `::house`: all four squares have tiles. Other instances not checked |
| Built-in key bindings (F1-F5 side tabs, arrow bindings) | The decoder read the 12-bit repeat rate as the key code, and CS2 1312 / 1313 stored (key, modifier) as (modifier, rate) | unit tests `tests/key-bindings.test.ts`; live: with the hotkeys plugin off, F1 sends the stone click; with it on the plugin consumes the key first (one click). As in the client, a binding sends a click only for an enabled op. A bound F-key no longer also runs the browser's action |
| Grand Exchange offers showed as six empty slots | Packet 36 was stored but CS2 3903-3913 answered 0 and `onStockTransmit` never ran | unit test; live: injected buy and sell offers draw with item, price and progress. A real offer placed through the server was not exercised |
| Attack and other action animations show while the actor moves | An action played only while standing; sequence opcode 3 was skipped | per-cycle port of the client (`render/actors/motion.ts`): interleave mask, priority, walk / stand precedence. Unit tests `tests/actor-motion.test.ts`; live WebKit `tests/moving-anim-flow.ts`: punch over the walk for the player, goblin attack over its walk |
| Turning, walking backwards and sidestepping | Only stand, walk and run were read from the render animation | same tests; live WebKit: an NPC with an injected path facing the player plays 820 / 822 / 821. Run / crawl variants by unit test only |
| NPCs frozen mid-step after walking (Ilona 9640 in The Blood Pact, giant rats, Lumbridge Sage, about 200 more) | Their render animation lists weighted stand sequences (opcode 52), which were ignored, so the last walk frame stayed | unit test; live WebKit before / after with an injected NPC 9640. The cutscene itself was not replayed |
| Selected card hidden under its neighbours (character design) | CS2 202 / 203 did nothing | unit test; live |
| Ambient sounds: looping and random loc sounds, NPC stand / walk / run / crawl sounds | Loc opcodes 78 / 79 / 104 / 168 / 169 / 173 were skipped and the NPC fields unused | port of `qn` / `cc.a` / `kga.a` / `qs.a` (`audio/ambient.ts`, `audio/ambientScene.ts`): distance to the footprint, linear fall-off, area volume, other planes, multi-state forms. Unit tests `tests/ambient.test.ts`; live WebKit `tests/ambient-flow.ts` (music and effects muted): non-zero samples at a Varrock fountain, a random emitter and an NPC, silence out of range, at area volume 0 and on a hidden page; every emitter gone after logout. Desktop and emulated iPhone (lean profile, audio started by a tap). See "Ambient sounds" below |
| Yellow minimap dots of invisible NPCs (Xenia and Ilona in the Lumbridge graveyard during The Blood Pact), fishing spots and other unlisted NPCs | Every NPC got a dot. Varbit packets were also ignored by the menu definitions, overhead text / bars / scene hint arrows were drawn for invisible forms, and a form that started invisible never came back | client `eu.a` / `client.java:225` / `rg.a`: dot only for a current form with opcodes 93 and 107 unset on the player's plane, opcode 142 icon instead of the dot; the minimap hint marker stays. Unit test `tests/menu-scene.test.ts`; live WebKit `tests/hidden-npc-flow.ts`. Opcode 142 icons by code only |
| Area sound packets 43 / 71 | The tile was converted to fine units twice, so every one was out of range | unit test; not heard live |

## Works (checked)

| Area | Evidence |
| --- | --- |
| Title, login, lobby, world entry, logout, display modes (fixed / resizable) | flows `login-boot`, `core-login`, `lobby-flow`, `layout-modes` |
| Walking, right-click menus, chat, a fight, examine, console | flows `movement`, `menu-flow`, `chat-gating`, `fight-double`, `examine-flow`, `console-flow` |
| Dialogue (continue, options, number / space keys), make-X, bank, shop, equip, item drag | `interaction-flow` passes (2026-12-24) |
| Spell and item selection outline | `spell-select-flow` except one stale coordinate; the highlighted component is the one clicked |
| Autocast, projectiles / spot animations, journal, make-X | flows `autocast-flow`, `effects-flow`, `journal-flow`, `makex-flow` |
| Friends / private messages, chat UI | flows `social-flow`, `social-ui` |
| World map (open, close, elements, marker, minimap walk, compass) | `worldmap-flow` (run on a copy with the scratch port; the marker double-click failed once in three runs) |
| Music and interface / game sounds, ambient sounds | flows `audio-flow`, `ambient-flow` |
| Instanced regions render (player house, building mode); live loc changes | live; `scene/dynamic.ts` |
| Animated textures and water scroll, animated locs, loc contour types 1-5, roofs, planes | code: `render/shaders.ts`, `effects/locs.ts`, `scene/contour.ts` |
| NPC multi-forms, sequence hand overrides, hit splats, head icons, overhead chat | code |
| Minimap map-scene icons, function icons, dots, flag, hints (normal regions) | live: icons and dots in Lumbridge / Varrock |
| Smithing, bank, shop, spellbooks, quest list, Grand Exchange overview open and draw | live |

## Ambient sounds: known differences

- The original drops and restarts every loc sound when it rebuilds the region; here a map square that stays loaded keeps playing.
- At most 48 ambient streams (the original has no limit; at most 14 loc emitters with a range up to 40 tiles overlap anywhere on the 623 map) and two
  samples loading at a time. Decoded samples share the 32 MB cache of the music samples (12 MB in low-memory mode).
- On phones with the lean profile only the near squares are loaded, so a source further away than that starts later than in the original.
- Not done: the sounds a player's appearance block can carry (client `rda.ed` / `bd` / `Dd` / `Fd` / `wd` / `Pd`), and ambience in the title scenes
  (whether the original plays it there was not traced).
- Not compared by ear with the original client; no physical phone was used.

## Not checked

Player-to-player trade, duel and assist; clan chat join / talk / kick; placing and collecting a real Grand Exchange
offer; each skilling animation; quest journal contents beyond `journal-flow`; phones and touch (see `MOBILE-PLAN.md`);
audio by ear. A world right-click menu once seen over the character design window was not reproduced: with the window open no point of the frame
reaches the scene (checked every 8 px). A menu already open when a window appears was not compared with the original.

## CS2 coverage note

`coverage/cs2-missing.md` (regenerated) lists 80 "seam-only" opcodes, but the list overstates the gap: the audio
operations (3200-3209) and part of the world-map family (52xx) are answered at runtime and still classified as
seam-only by `clientCoverage`. The visible gaps among the rest are rows 1 and 6 above. The remainder
(3324-3343, 4600, 6140-6406, 6800, 70xx) are queries answered with the client's "no result" value; their screens were
not traced.

## Test reliability

On 2026-12-22 these flows did not pass cleanly, both on a build from before this pass and after it:

- `ground-item-flow`: "diagonal 6 NE: picked up" failed; cause not diagnosed (only run on the old build).
- `menu-flow`: fixed 2026-12-28 (test side: it expected wandering rats and patrolling Hans at fixed places); the imp check is still skipped when the imp is out of reach.
- `spell-select-flow`: the fixed click position now lands on Confuse (component 26), the flow expects component 25.
- `worldmap-flow` and `interfaces-audit-lib.ts` hardcode port 59331.
