# W09 effects (spot animations, projectiles, ground items, animated locs, hint arrows)

Code: `src/effects/**` (system, defs, motion, gpu, library, locs, hintarrow). Hooks: `ClientWorld` events (`src/game/world.ts`), `SceneRenderer.effects`
(`src/render/index.ts`), `ActorSystem.placementOf`, `SceneData.animLocs/animForce` (`src/scene/region.ts`), `GameView`. Tests: `bun test tests/effects.test.ts`
(flight math, sequence loops, definition decoders), WebKit `tests/effects-flow.ts [spell,ground,locs,fire,gfx,hint]`, reference capture `tests/effects-ref.ts`.

## Client facts used (decompiled 623, class names are the obfuscated ones)
- Spot animation definition `lca`: cache **archive 21**, group `id >> 8`, file `id & 255` (the 634 layout "archive 2 group 13" does not exist in 623).
  Opcodes 1 model, 2 seq, 4/5 scale xz / y, 6 rotation (0/90/180/270), 7/8 ambient/contrast added to 64/850, 40/41 recolour/retexture, 9-16 ground-orientation flags (not applied).
- Actor graphics `ec.a(IIIIZ)`: value `height << 16 | delay` (delay in 20 ms cycles), rotation byte (x 45 degrees, `M(rot*2048)`), two slots (player 0x8 slot 0 and
  0x1000 slot 1, NPC 0x800); drawn raised by `height` model units with the actor's transform; plays once through the sequence (no sequence = static until replaced).
- Tile graphics `es.J` / `vr`: height byte is in *client* units (4 per model unit), delay cycles, ends with the sequence, no sequence = removed at once.
- Projectile packet 86 `rca.a` / `kh` / `le.a`: flag bit 7 of the position byte = ground-following, dx/dy signed bytes, heights byte*4 model units, start/end cycle
  = now + delay / now + arrival, slope 255 = straight, offset moves the start along the flight direction. Parabola `kh.a(IIIII)`: initial climb `eb*tan(pi/128*slope)`, constant
  acceleration to hit the end point; re-aimed at the tracked actor every cycle (target > 0 NPC index+1, < 0 -(player index+1)); yaw `atan2(vx,-vz)`, pitch `atan2(vh, speed)`.
- Ground items `kga` / `nj.a` / `k`: per tile the three most valuable *distinct* item ids (value, x(amount+1) when stackable), drawn at the tile centre, 2.5 units above the
  ground and tilted onto the terrain under the footprint (+-V). Model = item `oba`: opcode 1 model, stack variants 100-109 name other *item ids*, notes draw the note-paper
  template, resize 110-112, recolour/retexture, ambient 113, contrast 114 * 5. GroundItemUpdate 68 changes an amount in place.
- Animated locs: `LocType.seqId` loops (`wt` loop offset: back to frame `length - loopOffset`, else 0). ObjectAnim 16 (`bga.a`) replaces the loc's animation.
- Hint arrows 69 (`ii.java`, `rg.java`, `aj.java`): sprite group `hint_headicons` frame `sprite`; entity types 1 (NPC, blinking) / 10 (player), tile types 2-6 (centre / W / E / S / N edge), blink `cycle % 20 < 10`.

## Verified (WebKit, scratch stack, original client side by side where noted)
- Wind Strike on an imp: cast graphic 457 on the player, projectile 458 (visible 5 cycles, slope/offset from the packet), impact graphic on the NPC; frames in `local/w09/spell-*.png`.
- Spot animation 457 against the original client: same swirl at the same place and delay (first frame lasts 50 cycles), `local/w09/ref-gfx0-*.png` vs `gfx0-*.png`.
- Ground items: dropped bronze axe at the player's feet, existing Lumbridge piles; fire (obj 2732) flames animate (`fire-*.png`); ObjectAnim on a static crate rebuilds it animated.
- Hint arrows: tile and NPC arrows drawn (`hint-0.png`).

## Known gaps
- Particles: loc emitters (W10) and, since the effects audit, emitters on spot-animation, projectile and actor models plus animated face
  transparency of spot and actor models are implemented; see `docs/parity/EFFECTS-AUDIT.md` for what still differs (particle appearance).
- Spot-animation / item textures need atlas layers: the shared atlas was full (256) after a few regions, so effect textures rendered untextured; `LAYERS` raised to 512 in `src/render/textures.ts`
  (W10 should replace this with eviction). Translucent textured effects look somewhat darker/greyer than the original (blend / brightness not matched).
- Spot-animation ground orientation modes (`lca.p`), graphic replacement priority rules of `ec.a`, bridge adjustment (`lt.a`) of tile graphics: not implemented.
- Graphic rotation sign (`M(rot*2048)`) and projectile model front direction follow the actor convention but are unverified (server sends rotation 0; arrow models untested).
- Hint arrows are not placed in the overhead stack (name / prayer icons) and the hint model of the packet is ignored.
- Ground piles are not hidden under bridges / on other planes than the player's; pickup boxes in `src/pick` unchanged.

## Head icons (overlays/headicons.ts)
- Client rg.a stack: bar slot always reserved (max(b12 ascent, bar h) + 2); NPC opcode 102 -> `headicons_prayer` frame, centred, 27 px pitch; player skull (appearance byte 2, `headicons_pk`) then prayer (byte 3), left edge x-12, skull below prayer. Shots: `local/overlays-sheet.png` (WebKit, synthetic appearance bytes via `tests/overlays-headicons-flow.ts`). Not compared side by side with the reference client; prayer index numbering is whatever the server sends.
