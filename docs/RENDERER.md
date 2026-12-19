# World renderer (src/scene, src/render)

WebGL2 renderer for revision-623 map regions. Harness page: `render.html` (dev server: `/render.html?actors&quality=high|safe&x=&y=&yaw=&pitch=&dist=&rx=&ry=&radius=`; the dev-only
route `/__dev/623keys.json` in `vite.config.ts` serves the map XTEA keys from `~/Repositories/2010scape/local/assets/623keys.json`, never committed).
Screenshots/timing: `bun tests/render-shot.ts out.png "query"` (local WebKit via Playwright; `MINIMAP=file.png` also dumps the minimap; `SETTLE_MS` lets actors move first).

## API (`src/render/index.ts`)
```ts
const r = new SceneRenderer(canvas, cache /* {table(a), files(a,g,key?)} */, { quality: 'high'|'safe', keys, materials });
await r.loadRegion(regionX, regionY, { radius: 1, plane: 0 });   // 3x3 map squares, centre first
r.setCamera({ x, y, height, yaw, pitch, distance, fov }); r.getCamera(); r.setFollow(() => ({x, y}));  // tile coords; yaw 0 = looking north
r.start() | r.render(t); r.resize(w, h, dpr); r.setQuality('safe');
r.screenToTile(px, py) -> { x, y, plane, fx, fy } | undefined;  r.tileToScreen(tileX, tileY, height?) -> {x, y} | undefined   // canvas CSS px
r.setActors(list) | r.setActorProvider(fn)           // ActorInput[]: players (appearance block) and NPCs, absolute tiles
r.renderMinimap(cx, cy, sizePx, pxPerTile = 4) -> Promise<HTMLCanvasElement>   // north-up
r.heightAt(tileX, tileY), r.environment, r.stats, r.onFrame
```

## What is implemented (all data from the cache, no guessed ids)
- Terrain: heights incl. native procedural base height, underlay 5-tile blend, overlay tile shapes/rotations (tables from tsps SceneTileModel), classic tile light + wall/object occlusion, bridges (plane-1 deck drawn at plane 0), floor textures (underlay textures normalised around their mean colour, overlay textures x overlay colour).
- Locs: all shapes (walls 0-3, wall decorations 4-8 incl. displacement/mirroring, diagonal 9, objects 10/11, roofs 12+, floor decoration 22), recolour/retexture, scale/offset, multi-state locs at var state 0, classic vertex lighting, contour-ground type 1, render-type 2/3 faces hidden, alpha faces in a second pass.
- Textures: the 623 procedural material graphs (archive 9 + sprites archive 8) generated on the CPU with the tsps port in `src/render/texgen` (BSD, see `TSPS-LICENSE.txt`), 128x128 into one TEXTURE_2D_ARRAY, mipmapped + anisotropic, only for materials that are on screen.
- Presets from one code path (`QUALITY` in index.ts): high = 4x MSAA, GL-toolkit lighting, fog, scenery shadows, water tint, 29-tile far plane; safe = no MSAA, baked classic vertex light, no fog/shadows, 22 tiles.
- GL look (W10, from 623-clean-cfr): vertex colours from the 0.7-gamma palette `aj.n` (am.a) at lightness x (64 + loc ambient)/128 for models
  (fga.a/ji.a) and x (74 - blurred loc occlusion)/128 for terrain (sm.BA), material blanch/brightness on textured faces (ji.a, ut.a), lit as
  kga fixed function (ambient = sun colour x ambient, light 0 = sun x sun colour along L, light 1 = -back x sun colour along -L, x 768/(850 +
  contrast) for models), then texture modulate. Fog (kga.A, ms.b, wca.a): eye-depth linear, ends at the far plane (29 tiles), band (256 +
  density) scene units. Floor textures use world x/z / texture scale (rl op 3, qm op 9). Ground blending (ks HD tile path + sm/ut multi-material
  triangles): underlay vertices take the texture of the tile at their nearest corner, blendable overlays (qm op 12, priority op 11) give their
  colour/texture to neighbouring underlay edge/corner vertices; one base + one blend material per triangle. Scenery shadows (cu/ki/ji.S):
  shadow-casting locs (not op 88) rasterised along the sun at 16 texels/tile, alpha 68 / 17 per covered neighbour, linear, plane 0 ground.
  `tests/fidelity.ts` captures ours vs the reference client (title scene x3, spawn) plus renderer poses (courtyard, tree).
- Actors: players (kits, worn items, colour palettes, NPC disguises) and NPCs; idle/walk/run from the BAS set (archive 2 group 32), server animation masks, 623 frame/base/seq decoding, movement interpolated over the 600 ms tick, facing from movement or `faceDirection` (RS 0..2047, 0 = south).
- Minimap: underlay/overlay colours at light 96 with the 0.95 minimap palette, overlay shapes, wall lines.
- Picking: ray vs terrain height field (bisection), inverse of the last frame's view-projection.

## Known gaps / unverified
- Compared against the reference client by eye + region stats only (no pose-matched capture: the original has no pose API). No sky box (clear colour = fog colour, or a stand-in blue when the fog colour is black), no bloom, no particles; ground blending keeps 2 of up to 4 materials per triangle and skips the original's extra corner triangles (np.z/blArray); upper planes/roofs not drawn (title-scene huts appear roofless).
- Water is a flat tint + shimmer, not the original shader; material animation (animU/animV, fountain scroll) and material blanch/brightness are not applied. Overlay opcode 14/13 (depth/underwater colour) unused.
- Actors: no face priorities (possible z-fighting between layered clothing), no interleaved/masked animations (e.g. attack while walking), no equipment animation offsets, actor normals are from the rest pose, no head icons/hit splats/names, projectiles/spot animations missing, NPC multi-form transforms not resolved.
- Locs: animated locs (seq) are drawn in rest pose; contour types 2-5 ignored; multi-state locs use var 0 (no varbit feed yet); only plane 0 + bridges (no upper floors / roof toggling); dynamic (instanced) regions not supported; neighbour squares' large objects overhanging into a square are drawn by the owning square only.
- Minimap: no map-scene icons (trees, etc.), no dots; black where terrain is not loaded.
- Performance numbers are from headless WebKit on an Apple GPU (1280x800, gl.finish + readPixels): ~1-2 ms/frame high and safe with 3x3 squares (~2.4M vertices, 2 visible batches); load ~2.7 s for 9 squares including texture generation. No phone/low-end measurements; no real 60 fps claim beyond this machine.
