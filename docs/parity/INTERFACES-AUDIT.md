# Interface parity audit (ours vs original 623 client)

Harness: `tests/interfaces-audit.ts <ref|ours> [regex|group:x]` (cases may also drag, right-click and hover); world map: `tests/interfaces-audit-worldmap.ts` (cases in `tests/interfaces-audit-cases.ts`), `python3 tests/interfaces-audit-diff.py` (masked diff, writes `local/audit/diff/<case>.png` = REF | OURS | heat, and `local/audit/results.json`).
Both clients: 1024x768 WebKit, resizable display mode, fresh account on the scratch server, identical console preamble (`master`, `tele 3226 3218 3` = quiet roof tile so the 3D backdrop is static), then per case the backtick-console commands in the case list (`iface N`, `bank`, `shop`, `guide N`, ...), Escape to close. Reference = `tools/ref-client.sh` (:59340).

Metric: mean absolute RGB difference (0-255) over the interface mask (pixels that changed vs the client's own base shot in BOTH clients, eroded/dilated); `bad` = share of masked pixels differing by more than 40. The 3D backdrop behind translucent panels differs between the clients (separate workstream), so panels sitting on the scene carry a noise floor of about 2-4 (tabs) and moving actors can add more; numbers are only comparable within one run. Masks differ between runs, so compare before/after with a fixed mask (see below).

## Fixed in this pass
- Type-6 widget models: bright materials (wood/metal/mushroom) draw flat in the face colour like the reference (report-abuse 80 -> 10, fairy ring 29 -> 19, glider map 61 -> 35). Models containing the dark-average paper material (373) stay textured (flattening them made scrolls worse: letter-scroll/charter-map/spirit-tree); the reference parchment is brighter (about 1.3-1.5x) with softer texel contrast, derivation open. Before/after for 5 cases: `local/audit/ba-*.png` (REF | before | after).
- CS2 op 3326 (local combat level) returned the constant 3; now the own appearance combat level (combat tab "Combat Lvl: 126" after `master`).
- onMiscTransmit (hook 1422) now fires on RunEnergy/Weight packets (settings run-energy "%1%" showed instead of "100%").

## Type-6 models: GL interface light rig (2026-12-20)
Root cause of the parchment/wood/doll diffs: ours lit widget models with the software item-sprite lighting (daa), but in HD mode ei.java type 6
calls `fga.b(-1)` before every model widget, which sets the GL toolkit's fixed interface rig: global ambient `(0.7 + 0.1 * brightness) * 1.1523438`,
light 0 diffuse 0.69921875 along L, light 1 diffuse -1.2 along -L, L = (-200, -240, -200) positioned with the identity widget camera (view space).
The model is a `ji` (ambient 64, contrast 768: n.a), i.e. the world's vertex colours/normals/uvs (litMesh), modulated by the GL material texture
(64/128, mirrored, LINEAR_MIPMAP_LINEAR, alpha test > 0). `src/media/glModel.ts` emulates this per vertex/pixel; the empirical
"bright materials draw flat" rule is removed. Checked numerically: letter-scroll parchment centre ours 183/156/111 (std 5.0/4.5/3.8) vs reference
185/158/113 (std 5.0/4.5/3.8).
The previous reference shots of many scroll cases were taken while the reference drew those models UNTEXTURED (transient state of the original
client: the same case in a fresh session draws the paper texture; old ref letter-scroll 229/201/153 flat vs fresh 183/157/111 textured), which is
why flattening had looked right. Those cases were recaptured (`local/audit/ref`, SUFFIX=7 run). Content type 328 (lt.a: equipment-stats doll
667:14) now draws the local player, pitch 150, yaw `0x7FF & sin(cycle / 40) * 256`, BAS stand sequence.

Before/after against the recaptured reference, mask from the reference only (`local/wm/ba.py`, crops REF | before | after in `local/wm/ba/`):

| case | before | after | bad before | bad after |
|---|---|---|---|---|
| letter-scroll | 43.78 | 1.65 | 0.686 | 0.007 |
| skill-details-741 | 40.64 | 1.07 | 0.633 | 0.004 |
| spirit-tree | 39.49 | 1.14 | 0.614 | 0.005 |
| message-scroll | 29.63 | 1.88 | 0.101 | 0.006 |
| charter-map | 30.70 | 3.93 | 0.264 | 0.010 |
| guide-00 | 40.68 | 2.11 | 0.633 | 0.010 |
| guide-12 | 41.70 | 2.13 | 0.646 | 0.010 |
| quest-complete | 15.32 | 3.11 | 0.036 | 0.018 |
| quest-journal-scroll | 12.83 | 2.19 | 0.028 | 0.010 |
| glider-map | 18.20 | 2.62 | 0.044 | 0.018 |
| fairy-ring | 7.65 | 1.49 | 0.009 | 0.010 |
| report-abuse-instr | 10.37 | 7.90 | 0.045 | 0.047 |
| book | 17.70 | 2.16 | 0.013 | 0.008 |
| tanner | 9.94 | 2.48 | 0.102 | 0.017 |
| equipment-stats | 7.68 | 4.25 | 0.095 | 0.033 |
| hairdresser / item-info / player-spy | 17.8 / 14.5 / 10.1 | 17.6 / 14.6 / 10.1 | | (layout/text, not models) |

## Chat heads, orthographic models, equipment stats (2026-12-20)
**Chat heads** (type-6 widgets, model types 2/3; interfaces 241-244 / 64-65). Harness: `tests/interfaces-audit-heads.ts <ref|ours>` spawns an NPC
(`npc <id>`) on a fresh plane-3 tile, talks to it and captures every dialogue page (NPC head, option menu, player head, NPC reply; `WEAR=x,y`
equips an item first); `tests/interfaces-audit-heads-diff.py` (REF | OURS sheets, masked diff), `-ratio.py` (mean colour ratio ref/ours, skin vs
other), `-fit.ts/.py` (rig calibration through `window.__glRig`). Crops REF | before | after: `local/heads/final-ref-before-after.png`.
Causes found, all in `src/media`:
1. **`mergeParts` dropped every texture field** (material ids, texCoords, texP/M/N, faceUv, faceSkins). Multi-part heads (every NPC head, every
   player head) therefore drew all textured faces flat in the face colour: Wise Old Man's beard white with no strands, Doric's helmet and beard,
   Cook's hat, Hans' hair, the iron full helm. Now merged like the client's `kk(kk[], int)` (regression test `tests/media-merge.test.ts`).
2. **Opaque textured pixels were demoted to the blended path**: the bilinear weights of an alpha-255 texel sum to 0.99999, so `a >= 1` failed, no
   depth was written and whatever was drawn later (a skull under a helmet shell) showed through in orange speckles. Fixed for every type-6 model.
3. Head lighting is `r.a(kk, flags, light, 64, 768)` (rb.a / jaa head variant); the head path used the body contrast 850. NPC heads also ignore the
   body resize (opcodes 97/98) and use the current form of a multi-form NPC (`ActorModels.resolveNpcId` with the live varps/varbits through
   `createMedia({ runtime })`; implemented from rb.a, NOT exercised: the two multi-form NPCs tried (Doric 697, 'null'-named bases) did not open a
   dialogue in either client).
4. GL depth is interpolated as 1/z in screen space (perspective-correct), not linear view z.
Head-only numbers (mean abs RGB over our head pixels, 100x130 crop; the translucent chat box shows the scene in the reference, ours is opaque, so
only model pixels are compared): Hans NPC page 5.9 (before: not drawn textured, 77), Cook 10.8 (95 before: click missed), Wise Old Man 21.6 -> 11.4
(player page 17.3 -> 10.3), Doric 12.7 -> 6.4, Ug 14.4 -> 8.7, Fenkenstrain 5.4 -> 6.0, player head Hans page 2 4.9, Cook page 2 6.7, iron full helm
player head 4.4 (speckled before). Mean colour ratio ref/ours over 7 NPCs: skin 0.965, hair/metal/cloth 1.01 (ours skin about 3% brighter).
Not verified: female player head (no console path to change the appearance), mouth animation phase (random per capture), Gypsy Aris (alpha hair,
capture missed in the final run; before/after 6.1 earlier). The multi-form head path is untested (no dialogue-capable multi-form NPC found).
**Orthographic widget models (flag 2)**: `src/media/widgetModels.ts` keeps not drawing them. Scan of all 6996 type-6 widget definitions in cache
623: none sets the flag (n.java reads it only from the definition, CS2 has no op for it; op 1111 sets the unrelated flag 4). Nothing to compare;
the original path (ei.java: `pu.l.oa/ZA/AA/U` camera rotations + translation, no projection-centre shift) is unused data.
**Equipment stats (667)**: the extra empty slot sprites and the missing weight text came from the painter bug fixed in f51a6e2 (cc children
painted inside every sibling hid/duplicated script 787's dynamic slots); re-audited with that build: 3.01/0.031 -> 1.51/0.015 (mean/bad).
Other model cases re-run after the glModel changes (letter-scroll 1.65, skill-details-741 1.05, spirit-tree 1.10, charter-map 3.84, book 2.13,
tanner 2.91, quest-complete 2.96, guide-00 2.02, fairy-ring 1.57, glider-map 2.67, message-scroll 1.80): unchanged or better than the table below.
Still open: chat box transparency (reference shows the scene through the dialogue panel).

## Make-X chooser "null" slots (905), varc default -1 (2026-12-20)
Symptom: cooking/fletching make-X showed the real product(s) followed by slots labelled `null` with a placeholder icon (the reference hides them and centres the row).
Root cause (client): the original client fills every client varc with -1 (`cr.java`: `qd.i[n] = -1`, again for non-persistent varcs on world entry in `ld`), never 0.
The 905 onLoad (CS2 711) reads varcs 755-760/1139-1142 plus four more (120/185/87/90) and hands each to CS2 1883, which hides the slot when the item is -1.
The server only fills the first N slots, so slots 24-27 (varcs 120/185/87/90) were never written; our VM read them as 0 (`getVarc ?? 0`) and showed a visible item-0 slot, with the unset varcstr pushing "null" (`ot.java` op 47 does the same in the original, so the label was correct, the item id was not). Fixed in `src/ui/runtime.ts` (`getVarc ?? -1`); no server change needed (the server sends -1 for unused slots 6-10 and never touches 24-27, which is what the original expects).
Verified: `tests/makex-flow.ts` opens 905 with 1/2/3/5/10 products and asserts N visible slots, no `null` label, row centred on the panel; `makex` audit case now matches the reference (3 centred products). Other skill choosers audited (`skillmenu` group: smithing 300 bronze/rune, `iface 300`, dung-smith) show no null/placeholder slots. The login/world-entry reset of non-persistent varcs to -1 is not ported (needs the varc definitions); defaults cover the observed case.

## Open defects (largest first)
1. FIXED (see above): parchment scroll models darker / bumpier than the reference.
2. ~~World map (755)~~ done, see above. Open: raw `iface 755` (console) loads the surface in ours while the reference stays on "Loading..." (-1%) until the real globe flow runs; hover menus on map elements.
3. Equipment stats (667): FIXED (doll: content type 328; slot sprites/weight: painter fix f51a6e2).
4. ~~Chat setup (982)~~ fixed (painter duplicate children).
5. Chat input idle text: ours shows "Press Enter to Chat..." (intentional, chatGate plugin), reference shows "<name>:".
6. Still not covered: scrolling interactions, real NPC dialogues driven by an actual conversation, trade/duel with a partner, make-X with real recipes, Magic spell hover. All `iface N` cases are the raw cache layout without the server's content (identical packets to both clients).

## World map parity (`tests/interfaces-audit-worldmap.ts <ref|ours>` then `... diff`)
Real flow: teleport, click the minimap globe, wait for the loading bar to disappear (reference needs about 40 s for the surface), shoot; then a 200x100 px drag pan and one zoom-in click. Mean abs RGB difference over the map view (bottom bar excluded), reference vs ours; both clients tint the map with a different random hue/lightness per load (rj.s/rj.j), which alone costs about 5-10 points (forcing the same tint gave floor pixels within 2/255):

| spot | static | after pan | after zoom |
|---|---|---|---|
| Lumbridge (3226,3218) | 10.5 | 16.8 | 15.7 |
| Varrock (3213,3424) | 11.4 | 18.2 | 25.8 (label placement at 100 %) |
| Taverley dungeon (2887,9800) | 3.5 | 5.8 | 6.8 |

Pan displacement measured by cross-correlation: reference (-181,-91) px, ours (-181,-91) px for the same scripted drag (the client samples the pointer at the next 20 ms cycle, so the press position is the position one cycle later).

## Interaction cases (group `interact`; hover text, context menus, drag and drop, settings sub-pages)
`hover-tab-skills`, `hover-inv-slot`: identical mouse-over text ("Stats", "Wield Bronze hatchet / 3 more options"); `menu-inv-item` 0.25, `menu-tab-stone` 0.09 (identical right-click menus); `drag-inv-swap`: identical inventory after the drag (panel crop differs only by the 3D backdrop); `set-graphics` / `set-audio`: identical windows except the preset highlight (reference MID, ours CUSTOM: graphics state) and the fullscreen box (reference "N/A", ours lists 1024x768); `bank-menu-item` 6.1, `bank-tab-click` 6.1 (scene noise). The `set-chat` / `set-house` click targets did not open anything in either client (coordinates need checking). Per-case numbers of this group are dominated by the 3D backdrop and by state left behind by earlier cases (windows opened from the settings tab stay open in the reference); run a case alone for a clean number.

## Table (current run)

| case | group | mean diff | bad | note |
|---|---|---|---|---|
| letter-scroll | misc | 85.66 | 0.9464 | parchment type-6 model: ours darker / more bumpy than the reference (open, lighting of textured faces not derived; metric inflated by the small shared mask) |
| skill-details-741 | misc | 73.18 | 0.8059 | parchment scroll model: darker/bumpier than reference |
| spirit-tree | misc | 70.83 | 0.7773 | parchment scroll model: darker than reference |
| message-scroll | misc | 60.99 | 0.9252 | parchment scroll model: darker than reference |
| charter-map | misc | 54.87 | 0.906 | parchment scroll model: darker than reference (same as letter-scroll) |
| world-map | misc | - | - | FIXED: see the world map parity section (the raw `iface 755` flow is not comparable) |
| guide-12 |  | 41.38 | 0.6368 |  |
| guide-00 |  | 39.25 | 0.6101 |  |
| guide-06 |  | 39.02 | 0.6029 |  |
| guide-07 |  | 38.98 | 0.6039 |  |
| guide-21 |  | 38.95 | 0.6045 |  |
| guide-19 |  | 38.86 | 0.6033 |  |
| guide-10 |  | 38.7 | 0.6001 |  |
| guide-09 |  | 38.56 | 0.595 |  |
| guide-04 |  | 38.43 | 0.5911 |  |
| guide-13 |  | 38.37 | 0.5954 |  |
| guide-01 |  | 38.36 | 0.5966 |  |
| guide-22 |  | 38.35 | 0.5947 |  |
| guide-02 |  | 38.29 | 0.5926 |  |
| guide-11 |  | 38.28 | 0.5878 |  |
| guide-03 |  | 38.01 | 0.5908 |  |
| guide-08 |  | 37.96 | 0.5872 |  |
| guide-14 |  | 37.93 | 0.5858 |  |
| guide-24 |  | 37.84 | 0.5847 |  |
| guide-05 |  | 37.76 | 0.5865 |  |
| guide-16 |  | 37.43 | 0.5756 |  |
| guide-17 |  | 37.36 | 0.576 |  |
| guide-15 |  | 37.33 | 0.576 |  |
| guide-18 |  | 37.18 | 0.5745 |  |
| guide-20 |  | 37.03 | 0.5721 |  |
| guide-23 |  | 35.31 | 0.5423 |  |
| glider-map | misc | 34.89 | 0.1939 | parchment scroll model + flat-shaded map sprites lighter in ours |
| fairy-ring | misc | 23.83 | 0.3398 | wood/mushroom models: ours brighter before the flat-texture fix |
| player-spy | misc | 19.56 | 0.2112 |  |
| hairdresser | misc | 17.46 | 0.1528 |  |
| item-info | misc | 16.99 | 0.1799 |  |
| notes-34 | misc | 15.74 | 0.1449 | "Delete" label position differs (raw iface open; real tab flow not compared) |
| quest-complete-wide | quest | 14.74 | 0.0353 | parchment scroll model (see letter-scroll) |
| quest-complete | quest | 14.74 | 0.0351 | parchment scroll model (see letter-scroll) |
| quest-journal-scroll | quest | 12.34 | 0.0262 |  |
| tanner | misc | 11.29 | 0.1131 |  |
| chat-setup-982 | misc | 1.19 | 0.002 | FIXED: duplicated dynamic children (painter) |
| attack-style-664 | misc | 10.3 | 0.1038 | raw-open state; background scene noise |
| report-abuse-instr | misc | 10.23 | 0.0334 | FIXED (flat wood faces): 80 -> 10 |
| monster-spy | misc | 10.15 | 0.1174 |  |
| familiar-details | misc | 9.26 | 0.084 |  |
| book | misc | 8.28 | 0.0151 |  |
| ge-collection | ge | 8.12 | 0.0761 |  |
| diaries | quest | 7.82 | 0.0782 |  |
| combat-styles-884 | misc | 7.31 | 0.0767 | text/state differences only in raw-open state |
| house-options | misc | 6.8 | 0.0643 |  |
| makex | skillmenu | 5.99 | 0.0503 | FIXED: 'null' slots (varc default -1); diff above predates the fix |
| clan-setup | misc | 5.96 | 0.0356 |  |
| barb-rewards | misc | 5.25 | 0.0289 |  |
| skin-colour | misc | 4.49 | 0.0123 |  |
| character-creation | misc | 4.27 | 0.0293 |  |
| tab-magic-ancient | tab | 4.09 | 0.0053 |  |
| tab-04-inventory |  | 3.99 | 0.0049 |  |
| tab-12-settings |  | 3.86 | 0.0077 | FIXED: run energy text "%1%" -> "100%" (onMiscTransmit 1422 on RunEnergy/Weight packets) |
| dung-rewards | misc | 3.59 | 0.0304 |  |
| tab-14-music |  | 3.58 | 0.0032 |  |
| tab-magic-lunar | tab | 3.53 | 0.0053 |  |
| tab-03-diary |  | 3.52 | 0.0048 |  |
| tab-11-clan |  | 3.43 | 0.0047 |  |
| tab-07-magic |  | 3.41 | 0.0053 |  |
| tab-15-logout |  | 3.38 | 0.0048 |  |
| tab-09-friends |  | 3.36 | 0.0052 |  |
| tab-10-ignore |  | 3.35 | 0.0047 |  |
| tab-magic-modern-back | tab | 3.34 | 0.0054 |  |
| tab-06-prayer |  | 3.28 | 0.0053 |  |
| tab-13-emotes |  | 3.28 | 0.0052 |  |
| tab-00-combat |  | 3.27 | 0.0048 | FIXED: Combat Lvl read constant 3 (op 3326) -> own appearance level |
| tab-02-quests |  | 3.25 | 0.0045 |  |
| tab-05-equipment |  | 3.09 | 0.005 |  |
| equipment-stats | misc | 1.51 | 0.0150 | fixed (doll content type 328; slots/weight after painter fix f51a6e2) |
| soul-wars-rewards | misc | 2.99 | 0.0243 |  |
| stake-victory | misc | 2.91 | 0.0316 |  |
| graphics-options-742 | misc | 2.87 | 0.0126 |  |
| teleport-other | misc | 2.31 | 0.0167 |  |
| slayer-rewards | misc | 2.27 | 0.0129 |  |
| duel-stake | trade | 2.26 | 0.0217 |  |
| ge | ge | 2.15 | 0.0075 |  |
| price-checker | misc | 2.02 | 0.0096 |  |
| poh-room-creation | misc | 2.01 | 0.0166 |  |
| rc-guild-rewards | misc | 1.79 | 0.0102 |  |
| dlg-skill-creation | dialogue | 1.65 | 0.0135 |  |
| summoning-scroll | misc | 1.64 | 0.0072 |  |
| tab-08-summoning |  | 1.59 | 0.0047 |  |
| summoning-pouch | misc | 1.54 | 0.0062 |  |
| dung-party | misc | 1.4 | 0.0075 |  |
| ge-history | ge | 1.4 | 0.0051 |  |
| audio-options-743 | misc | 1.36 | 0.005 |  |
| pest-rewards | misc | 1.35 | 0.0027 |  |
| report-abuse | misc | 1.23 | 0.0106 |  |
| bank-pin | bank | 1.21 | 0.0079 |  |
| tab-01-skills |  | 1.2 | 0.0046 |  |
| items-kept-on-death | misc | 1.13 | 0.0004 |  |
| dung-book | misc | 1.06 | 0.0038 |  |
| summoning-creation | misc | 1.05 | 0.0072 |  |
| duel-confirm | trade | 0.9 | 0.0045 |  |
| dung-complexity | misc | 0.81 | 0.0054 |  |
| shop | shop | 0.81 | 0.0057 |  |
| ge-sets | ge | 0.8 | 0.0052 |  |
| kinship-993 | misc | 0.75 | 0.0048 |  |
| smithing-bronze | skillmenu | 0.69 | 0.0092 |  |
| poh-furniture | misc | 0.62 | 0.0022 |  |
| smithing-rune | skillmenu | 0.57 | 0.0071 |  |
| dlg-make-amount | dialogue | 0.53 | 0.0023 |  |
| dung-smith | misc | 0.41 | 0.0022 |  |
| quest-intro | quest | 0.41 | 0.004 |  |
| duel-rules | trade | 0.31 | 0.0037 |  |
| trade-main | trade | 0.31 | 0.0024 |  |
| bank-help | bank | 0.29 | 0.0033 |  |
| report-abuse-security | misc | 0.29 | 0.0 |  |
| duel-request | trade | 0.28 | 0.0035 |  |
| smithing-iface300 | skillmenu | 0.26 | 0.0021 |  |
| trade-confirm | trade | 0.26 | 0.0029 |  |
| bank-deposit-box | bank | 0.22 | 0.002 |  |
| bank | bank | 0.11 | 0.0012 |  |
| dlg-confirm-destroy | dialogue | 0.0 | 0.0 |  |
| dlg-double-obj | dialogue | 0.0 | 0.0 |  |
| dlg-level-up | dialogue | 0.0 | 0.0 |  |
| dlg-message1 | dialogue | 0.0 | 0.0 |  |
| dlg-message3 | dialogue | 0.0 | 0.0 |  |
| dlg-message5 | dialogue | 0.0 | 0.0 |  |
| dlg-npc1 | dialogue | 0.0 | 0.0 |  |
| dlg-npc2 | dialogue | 0.0 | 0.0 |  |
| dlg-npc3 | dialogue | 0.0 | 0.0 |  |
| dlg-npc4 | dialogue | 0.0 | 0.0 |  |
| dlg-objbox | dialogue | 0.0 | 0.0 |  |
| dlg-open-url | dialogue | 0.0 | 0.0 |  |
| dlg-options2 | dialogue | 0.0 | 0.0 |  |
| dlg-options3 | dialogue | 0.0 | 0.0 |  |
| dlg-options4 | dialogue | 0.0 | 0.0 |  |
| dlg-options5 | dialogue | 0.0 | 0.0 |  |
| dlg-player1 | dialogue | 0.0 | 0.0 |  |
| dlg-player2 | dialogue | 0.0 | 0.0 |  |
| dlg-textbox-continue | dialogue | 0.0 | 0.0 |  |
| exchange-sets | ge | 0.0 | 0.0 |  |
| task-list | quest | 0.0 | 0.0 |  |
| task-system | quest | 0.0 | 0.0 |  |
| worn-equipment-387 | misc | 0.0 | 0.0 |  |
