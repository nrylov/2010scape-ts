# Client-side visual effects audit (ours vs the original 623 client)

Method: the same dev-console commands (`anim`, `gfx`, `npc`, backtick console in the original, `__session.command` in ours) on fresh
accounts of the scratch server, captured in WebKit in both clients (original = `tools/ref-client.sh`, port 59340). Frame strips
(ours top, original bottom) are under `local/fx/pair-*.png` (ignored); single-client strips `local/fx/ours-*`, `local/fx/ref-*`.
The cache-wide counts come from decoding every spot animation (archive 21), NPC (18), item (19) and named sequence (`content/anims.json`
of the server) with our decoders. Timing between the two strips is not frame-synchronised (console typing, first-use cache loads),
so compare shapes/colours, not phase.

## Root causes found and fixed

| # | Root cause | Scope in the 623 cache | Fix |
|---|---|---|---|
| 1 | Spot models whose sequence animates face transparency (client `daa.a` type 5) put every face in the blended range, but the world shader discards alpha >= 0.999 in pass 1, so faces a frame makes opaque were never drawn | 2180 of 2837 spot animations have alpha frames; e.g. Turmoil 2226 (model 50778, seq 12566: bolts go from transparency 255 to 0) was invisible | `48b983d`: animated-alpha range drawn in both passes (`src/effects/gpu.ts`) |
| 2 | Particle emitters were simulated for static locs only | 87 spot animations (skill-cape emotes 812-835, 907, 1515, 1656, 2442, 2745, Dungeoneering master emotes 2779-2783; water/earth/fire strike..surge 2701-2736; strykewyrm attacks 2311-2318; ...), 21 NPCs (Pest Queen 6358-6360, strykewyrms 9463/9465/9467, Flesh-Spoiler 11925-11939), 6 wearables (god halos 18744-18746, faithful shield 18747, dungeoneering master cape 19709/19710) | `8325885` spot/projectile models, `d571416` actor models: moving emitters fed every frame like the client's `au` systems of `ec`/`kh`/`vr`, no warm-up, stop when not refreshed (`wh.q`), trail between the previous and current triangle (`wh.C`/`wh.n`) |
| 3 | Actor (player/NPC) posing ignored face-transparency frames | 1164 of 3687 named sequences have alpha frames and 10204 of 11332 NPC types / 4493 of 4741 wearables have face skins: modern/ancient/lunar/jewellery teleports, impling catch, agility moves, spawn/despawn fades | `32ca1c9`: alpha frames posed into the actor vertex buffer, whole range drawn in both passes while live |
| 4 | Collapsed emitter faces spawned (point triangles while the sequence scales a part away) and particles kept falling under the ground | every animated emitter model; every particle type with `kea.c` (default) | `3ae6c53`: `wh.K` collapsed check, `a.a` level-0 ground kill unless op 34 |

## Effect table

Status: OK = same shape/colour/placement as the original in the captured frames; DIFF = visible difference; n/c = not compared in this pass.

| Effect | Cache source (spot anim / seq / emitter) | Before | Now vs original | Notes |
|---|---|---|---|---|
| Turmoil activation lightning between the hands | anim 12565, spot 2226 (model 50778, seq 12566) | missing | OK (`local/fx/ours-fix-sheet.png` vs `ref-x-sheet.png`) | fixed by #1; the effect is the activation graphic, there is no persistent Turmoil aura in 623 |
| Berserker / Protect Item (curses) | 12589 + 2266, 12567 + 2213 | partly | OK (`pair-bers`, `pair-protitem`) | |
| Modern teleport | anim 8939, spot 1576 | player stayed opaque | OK, player fades out (`ours-tele2-sheet` vs `ref-tele-sheet`) | fixed by #3 |
| Ancient / lunar / jewellery teleport | 9599 + 1681, 9606 + 1685, 9603 + 1684 | | OK (`pair-ancient`, `pair-lunar`, `pair-jewel`) | |
| Dragon dagger special (Puncture) | spot 252 (seq 1063) | | OK (`ours-dds2-sheet`, `pair-dds`) | |
| Dragon claws (Slice and Dice) | spot 1950 | | OK (`pair-claws`) | |
| Godsword specials | AGS 2113, SGS 2109, BGS 2114 | | OK (`pair-ags`, `pair-sgs`, `pair-bgs`) | |
| Ice / blood / shadow barrage impacts | 369, 377, 383 | | OK (`pair-icebar`, `pair-bloodbar`, `pair-shadowbar`) | |
| Vengeance, Redemption | 726, 436 | | OK (`pair-veng`, `pair-redemp`) | |
| Dragonfire shield | 1166 | | OK (`pair-dfs`) | |
| Bind / stun | 178, 174 | | OK (`pair-bind`, `pair-stun`) | |
| God spells | Saradomin strike 76, Claws of Guthix 77, Flames of Zamorak 78 | | OK (`pair-sarastrike`, `pair-claws_g`, `pair-zammy`) | |
| Elemental cast graphics (water/earth) | 2701, 2713 (emitter types 129, 128) | geometry only | geometry OK (`pair-earth2`); particles present | particle look: see remaining |
| Fire strike / wave (projectile with emitters 126, 127) | 2729, 2735 | geometry only | fire + smoke present, ours darker (`pair-firewave`, `zoom-fs.png`) | see remaining |
| Quest point cape emote | spot 816 (emitters 101 dust, 102 sparkles) | no particles | DIFF: ours shows a dark dust haze, the original shows none; the original shows white sparkles falling at the beam edge, ours does not (`z-qp8.png`, `pair-qpf.png`) | see remaining |
| Strykewyrm (NPC model emitters) | npc 9463 (emitter type 21) | none | emitters live (6, ~640 particles); no obvious visual in either client at the capture distance | |
| God halos, faithful shield, dungeoneering master cape | items 18744-18747, 19709/19710 | none | emitters wired (same path as NPCs) | n/c: needs equipping in both clients |
| Level-up graphic | spot 199 | | nothing visible in either client with `gfx 199` at height 0 | n/c with the real level-up packet |
| Prayer head icons (Protect from X, Smite, Redemption, Retribution, curses deflects) | sprite group `headicons_prayer` | present (W09) | n/c side by side in this pass | |
| Loc effects: fountain spray, smoke | loc model emitters (archive 27) | present (W10) | unchanged; now also ground-killed | |
| Loc animations: fires, torches, candles | loc `seqId` | present (W09) | unchanged | |
| Material texture scroll (lava, fire cape, water) | archive 26 animU/animV | present | unchanged (shared world shader) | |

## Remaining gaps (not fixed)

- Particle appearance does not match the original for some types. Quest-point emote dust (type 101: colour `0x144a3c2f..0x28362201`, texture 717,
  ops 12/13 = -1) is a dark haze in ours and not visible in the original; sparkles (type 102, texture 817 = material shader 6) are visible in the
  original and not in ours; fire-strike smoke (127) looks darker in ours. The spawn maths (normal, yaw/pitch window, speed, size, colour ramps) was checked
  against `wh.a` / `a.a` / `kea.a(byte)` and matches. Not yet reproduced: the GL state the client draws particles with (`cm.a`: material
  binding `kga.a(boolean, int)` incl. the material shader id/params `ah.n/ah.c/ah.a`, the light-model ambient `kga.ra` per particle `E` flag), float
  (HDR) textures for materials with `ah.i` (718, 813) when `ifa.r()`, emitter drag (op 4, `kea.z/n`), local force fields (op 9) and per-plane
  kill limits (ops 12/13, `kea.k/lb/x`). Particle quality gate: we show all emitters on the high preset and none on safe; the client gates by
  `kea.y` (op 19, min detail) against its particle setting 0..2 and the per-level budget `vc.y`.
- Spot-animation ground-orientation modes (`lca.p`, opcodes 9/11-16) are still not applied (0 spot animations in the 623 cache set them, so no visible effect).
- Not compared in this pass: prayer head icons side by side, equipped halos/capes particles, level-up fireworks from the real stat packet,
  skilling spot animations and NPC skilling spots, poison/freeze timer visuals, Rapid Heal/Rigour/Augury (no client graphic in 623 for the
  standard prayers; only head icons).
