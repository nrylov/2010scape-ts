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
| 5 | Particles were drawn over every translucent model: the client draws actor / spot / projectile models with depth writes on, translucent faces included (`ji` -> `kga.j`, Ze 8 sets the depth mask), and each model's particle system right after it with depth test and no depth write (`kfa`/`is`/`vr` -> `cm.a`) | every emitter inside a translucent model; e.g. the quest point cape beam (spot 816) hides its own dust (type 101) | depth-only pass of the translucent actor / effect faces before the particles (`src/render/index.ts`, `particleOccluders`) |
| 6 | Particle colour ignored the GL state of `cm.a`: lighting stays on with lights 0/1 disabled, so colour = light-model ambient (`kga.k`: sun colour x `mf`) x vertex colour; `mf` = scene ambient `vi.I` for `kea.Q` (default) and 1.0 after op 32; material shader 6 (`cv`) disables lighting (`kga.a(true, true)`) | all 203 emitter types (shader-6 materials: 720, 723, 759, 777, 817, 719, 818, 858, 867, 868, 874) | `ParticleSystem.lightScale` (no visible change where sun x ambient >= 1, e.g. Lumbridge: ambient 1.15) |
| 7 | Kill limits: ground kill used bilinear height; the client compares with the tile's corner vertex height (`i.b` = `g[x][z]`); ops 12/13 (`kea.lb`/`kea.x`, plane floor / plane-above limits) were decoded and dropped | 101, 127 and other types with ops 12/13 | corner height; `floorPlane`/`ceilingPlane` kill rules of `a.a` (moving emitters use the player's plane) |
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
| Fire strike / wave (projectile with emitters 126, 127) | 2729, 2735 | geometry only | DIFF: fire + smoke present, ours smoke much fainter: over the black shirt the original adds ~+30 brightness, ours ~+6, although the simulated particles (count, size 32..83 client units, colour ramp to 0x999999) match the decompiled maths (`local/fx2/pair-fs-zoom.png`: top ours, bottom original, `gfx 2729 100`) | see remaining |
| Quest point cape emote | spot 816 (emitters 101 dust, 102 sparkles) | no particles | OK after #5: dust hidden inside the beam, white sparkles at the beam edge; particle count 4 systems / ~190 in the original's debug overlay vs ~180 in ours at the same time (`local/fx/pair-qp-fixed.png`, top ours) | sparkles slightly dimmer/smaller in ours; beam itself less opaque in ours (model alpha, not particles) |
| Ice NPC in the Lumbridge courtyard (NPC model emitters) | emitter types 19-29 (texture 649) | none | DIFF: the original shows white snow bubbles around the base; ours shows a faint grey band, also with the texture disabled, so the particles stay hidden inside the body (`local/fx2/pillar.png`, `pil-view.png`) | see remaining |
| God halos, faithful shield, dungeoneering master cape | items 18744-18747, 19709/19710 | none | emitters wired (same path as NPCs) | n/c: needs equipping in both clients |
| Level-up fireworks | `xp attack 1200` (real stat packet) | | OK: small yellow/green firework bits above the head in both (`local/fx2/pair-lv.png`) | |
| Prayer head icons (Protect from X, Smite, Redemption, Retribution, curses deflects) | sprite group `headicons_prayer` | present (W09) | n/c side by side in this pass | |
| Loc effects: fountain spray, smoke | loc model emitters (archive 27) | present (W10) | unchanged; now also ground-killed | |
| Loc animations: fires, torches, candles | loc `seqId` | present (W09) | unchanged | |
| Material texture scroll (lava, fire cape, water) | archive 26 animU/animV | present | unchanged (shared world shader) | |

## Remaining gaps (not fixed)

- Some particle types are still fainter or less visible in ours: fire-strike smoke (127), the ice NPC's base snow (types 19-29) and, slightly, the
  quest-cape sparkles (102). Ruled out: spawn/motion/size/colour maths (checked against `wh.a`, `a.a`, `kea.a(byte)` and live particle dumps),
  texture choice and alpha (`id.a`: argb variant, box-filtered mips like `taa.a`), quad size (`cm.a` and the software `cb.a(mca, ..)` both use
  half-extent `G >> 12`), lighting (ambient >= 1 at the capture spots), the new depth pass (smoke unchanged with it off) and the depth test
  (unchanged with depth testing off). Not yet checked: the actor emitter placement (yaw / ground offset in `ActorSystem.emitParticles` vs the
  client's `ji.a(q)` world transform of the emitter vertices), which decides whether the snow and smoke leave the body.
- `cm.a`'s ambient branch decompiles as `if (!E || vi.I == mf) ra(1.0) else ra(vi.I)`; implemented as its evident intent (E -> scene ambient).
  Without a JVM in this environment the bytecode was not inspected.
- Not compared: prayer head icons, equipped halos/capes (items 18744-18747, 19709/19710; need equipping in both clients), skilling effects
  (fires, smelting, fishing spots), poison/freeze timers, loc emitters other than the Lumbridge ones. Float (HDR) textures for `ah.i` materials
  only apply when `kga.r()` (post-processing) is on; emitter drag (op 4) and local force fields (op 9) are still not simulated.
- Spot-animation ground-orientation modes (`lca.p`, opcodes 9/11-16) are still not applied (0 spot animations in the 623 cache set them, so no visible effect).
- Rapid Heal/Rigour/Augury and the other standard prayers have no client graphic in 623 (only head icons).
