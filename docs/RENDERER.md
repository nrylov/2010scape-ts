# World renderer (src/scene, src/render)

WebGL2 renderer for revision-623 map regions. Harness page: `render.html` (dev server: `/render.html?actors&quality=high|safe&x=&y=&yaw=&pitch=&dist=&rx=&ry=&radius=`; the dev-only
route `/__dev/623keys.json` in `vite.config.ts` serves the map XTEA keys from `<server-repo>/local/assets/623keys.json`, never committed).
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

## Point lights (src/scene/lights.ts, src/render/lights.ts)
- Records: opcode 1 after the terrain of `m<x>_<y>` (js.a): flags, x, z, height above the tile, reach, span table, colour, waveform / phase (type 31: config archive 2
  group 31). Instanced chunks carry their lights with them, turned.
- Ground (`ag.a`, `np`): per light the covered ground triangles are redrawn once (depth `EQUAL`, so hidden roofs stay dark), blended `DST_COLOR, ONE`:
  screen *= 1 + light x min(1, 2 N.L (1 - d^2/r^2)) x flicker. r = reach x 128 + 64.
- Models (`kga`): up to four lights of the tile as fixed-function lights: added to the vertex colour before the clamp, attenuation r^2 / d^2. Static locs bake
  `kind | factor` per vertex (8 bytes at most); actors, spot animations and animated locs get uniforms from the tile under them.
- Only the colour table (one entry per colour / waveform / phase, at most 53 per square in the cache) changes per frame. Off in the safe preset and on
  low-memory devices. Cost measured on a desktop: baking about 14 ms per square level (time-sliced), about 12 % more vertex memory near lit places, frame
  time not measurably changed.
- Not ported: the half-tile ground masks beside diagonal walls, the wall-side filter of a wall's lights (`na.a` / `rh.a`), and patched tiles (changed locs)
  are unlit until their level is meshed again.

## World streaming and scene completeness (W07)
- `src/scene/stream.ts` `RegionStreamer`: the server's RebuildNormal/RebuildDynamic packet (`world.lastRebuild`) is the loaded window (the squares it sent keys for).
  Squares entering get every render level meshed (ground level first, nearest first, levels near the player's plane before the rest); squares leaving are
  evicted (`SceneRenderer.removeSquare`: vertex/index buffers, VAO, shadow map, terrain/placement/pick/loc caches). One priority queue; one build per scene worker in flight
  (see "Scene workers"), else serial and time-sliced (`sched.ts`).
  Squares whose landscape file has no key or does not decode (the scratch server's keyless squares) are empty squares, never fatal (`SceneData.placements`).
- Render levels (`SceneData.levelOf`, client `dda.b`): a tile/loc of plane p draws at level 0 if its flag has bit 8, one level lower if plane 1 has a bridge flag
  (bit 2), else at p. Batches are keyed `level << 16 | sx << 8 | sy` (`batchKey`); level 0 keys are the old plain keys.
- Loading screen (`src/scene/gate.ts`, `src/loading/box.ts`; original `ld.c` -> `kv.a`, client state 11, `dd.a`): the first scene after entering the world is black
  with the message box until every square in reach is built; a teleport or an instance change holds the last picture (`SceneRenderer.frozen`: the canvas is simply not
  drawn, overlays stay too) with the box; a region rebuild while walking shows nothing and the new squares appear when built. The original redraws the box over a still
  picture on every rebuild; we keep running. The box returns over the running world only if ground within 6 tiles is missing. The box is the cache's (login interface 744,
  script 1172 -> 2708, op 3115: sprites 3791/3792/297, font 3793, at 4,3); on phones it is centred, the corner belongs to the touch buttons.
  Counters: `__view.gate.stats` (full, freeze, live, timeouts). The server sends a new region 16 tiles before the edge of the old one and we draw up to 33 tiles, so far
  ground can still appear late for about a second on a cold cache (reported by the benchmark as "uncovered with squares missing").
- Loading ahead: map files (`m`, `l`) of the 5x5 squares around the player go into the persistent store undecoded (`SceneData.warmMapFiles`; loc keys only come with the
  region packet). Lean mode builds squares up to 14 tiles ahead in the walking direction and keeps at most `RegionStreamer.leanMaxSquares` (4): the farthest square out of
  view is dropped first, its changed locs are remembered because the server does not send them again inside the window.
- Benchmark: `bun tests/load-bench.ts --dist=<build> --relay=<host:port> [--mobile] [--again]` walks Lumbridge -> Draynor -> Falador, teleports, and times the interface
  after entry with 40 ms of added round trip; `--trace --route=none` lists cache groups the interface preloader missed. Tests: `tests/loading-gate.test.ts`.
- Roof removal (`src/scene/roofs.ts`, client `mn.a` + `hw.a`): flood fill over flag-4 tiles from the player's tile (and, with camera pitch < 320/2048 turn, from the first
  flagged tile on the camera -> player line) hides those tiles plus a 1-tile fringe on every level above the player's plane. Every triangle carries its tile tag
  (`VertexWriter.tag`), cells containing hidden tiles draw from a filtered element buffer (`MeshCell.idx`), brought up to date before the frame draws when the set, the plane or a
  level mesh changes (never later: a deferred update flashed the ceiling for one frame at the flour bin, hopper controls and stairs).
  `SceneRenderer.roofRemoval` toggles it. `groundHeight` follows `data.viewPlane` (player plane) so actors/picking/camera stand on upper floors.
- Bridges (`SceneData.groundHeight`, client `tda.a`): the plane-1 flag 2 of the tile a point is ON picks one heightmap (plane + 1) for all four corners; neighbour flags are
  never mixed in (that sank everything on the outer row of a deck half way to the river bed). Actors, spot animations, projectiles, overlays (`tileToScreen`), picking and
  camera all go through it. Points on a tile's far edge belong to the next tile: outlines pass the tile (`tileToScreen(x, y, h, tile)`). Item piles sample their whole
  footprint on the pile tile's plane (`surfacePlane` / `surfaceHeight`, client `k.w`). Loc and terrain meshing (main thread and workers) uses raw plane heights.
  Tests: `tests/bridge-height.test.ts`, `tests/bridge-flow.ts` (Lumbridge and Barbarian Village).
- Instanced regions (`src/scene/dynamic.ts`): the 4x13x13 chunk templates (plane<<24 | chunkX<<14 | chunkY<<3 | rotation<<1, index (plane*13+cx)*13+cy) compose terrain
  (rotation-aware tile copy, overlay rotation + chunk rotation) and loc placements (footprint-aware rotation) per destination square; squares are rebuilt in place when
  their template signature changes (Dungeoneering room reveals do not flicker). Outside the composed squares the instanced scene is void (`SceneData.dynamicMode`).
- Live state: `world.onObject` (ObjectAdd/Remove) -> `SceneData.setLive` replaces/removes the static loc of the same class on that tile and re-meshes only that
  level of that square; `world.onZoneClear` restores the static map; `world.onVar` -> multi-state locs (`resolveLoc`: varbit via the server's varbit packet or the
  varbit definition (archive 22) over the varp, else varp) re-mesh only squares whose resolved state changed.
- Changed locs show at once (`SceneRenderer.patchTile`): a changed tile's locs are meshed on their own on the main thread (`SceneData.buildTile`, the
  same per-loc code as `buildSquare`) and drawn as a small batch, while the level's mesh leaves out that tile's own loc triangles (`TAG_LOC` in the
  triangle tags; `cutTiles` draws the affected cells as the runs between them, no buffer is touched). Picking entries, animated locs, particle emitters
  and the ground-shadow map (a count of silhouettes per texel, so one loc can be taken out) change in the same step (`replaceTileSide`,
  `SquareShadows.change`); textures and animated models are loaded before it, so the old loc stays until the new one can be drawn. The level is still
  meshed again after that (`RegionStreamer.showNow`), and its mesh replaces the patches it already includes; a change made while a build was running
  keeps its patch until the next one. More than 64 pending tiles, and levels not built yet, go through the level build only.
  `bun tests/loc-change-bench.ts --dist=<build> --relay=<scratch relay>` measures it from the drawn frames (WebKit): about 205-220 ms before, 8-15 ms (the next frame) after.
- Diagnostics: `window.__stream.stats` (window, built, evicted, rebuilt, composed, queue), `__scene.memory()` (batches, squares, vertices, GPU bytes, decode-cache sizes), `stats.hiddenRoofTiles`.
- Not done: loc animations (ObjectAnim, seq locs draw in rest pose), contour types 2-5, large locs overhanging into neighbour squares, exact fringe/overhang rules of the original roof removal (`hw.a` also keeps wall pieces of the building).

## Scene workers (src/workers)
- `ScenePool` (`pool.ts`): `navigator.hardwareConcurrency - 1` workers, at most 4, created with the first renderer; `?noworkers` (or a failed Worker) keeps every
  build on the main thread, the old path, unchanged. Each worker (`scene-worker.ts`) runs the very same `SceneData.buildSquare` + `bucketIntoCells`; the main thread
  sends the state a build reads (`BuildState`: XTEA key, live locs, var maps, composed terrain/placements, ObjectAnim forced locs, shadow light, flags) and gets the
  cell-ordered vertex buffer transferred (recycled back after the GPU upload), cells, triangle tags, shadow map, material ids, and the side outputs `installBuild`
  (`scene-wire.ts`) writes into the main `SceneData` (picking entries with their loc meshes, sent once per key in ~1 MB messages; animated locs; loc deps; contour
  specs travel as numbers + height plane and get main-thread height closures back).
- Cache in the workers: a `CacheRepository` of their own (verification, XTEA, gzip/bzip2, definitions, models), raw containers from their own JS5 connection to the
  relay (fallback: the page's connection via `CacheRepository.remote()`; `CacheConnection` shares in-flight requests), the IndexedDB group store opened per worker;
  while the store keeps missing, the network request is sent together with the lookup. The main repository's bzip2 containers >= 2 KB are decompressed in the
  workers too (`setBzip2Offload`). Procedural material textures are generated in the workers (`render/texture-source.ts`, the atlas' GL-free half); the main thread
  only uploads them.
- Main thread per build: install side outputs, atlas prepare (waits for its own textures; prepares of concurrent builds overlap), GPU upload in 1 MB `bufferSubData`
  chunks with a 2 ms slice budget (`SceneRenderer.uploadSliceMs`), then the level's batch is swapped atomically. Scheduling: one build per worker, the newest renderer
  first (game scene before a title scene still loading).
- Memory: past 6000 main-thread loc meshes the unreferenced ones are dropped (held until in-flight builds answered, workers resend on demand); workers drop their
  model/loc-mesh caches past 6000/12000 between builds. `tests/perf.ts soak` (5 min teleport loop): batches, vertices, caches bounded per place.
- Parity: `tests/worker-parity.test.ts` (bun, real Worker, scratch JS5 59310): vertex buffer, cells, tags, shadow, emitters, picking meshes, animated locs, deps and
  material textures byte-identical to the main-thread path; `tests/worker-pixels.ts` (dev server): rendered frames of three places pixel-identical.
- Timing counters: `__scene.workerStats` (build/worker/io/tex/upload ms), `__scene.pool.stats`, `pool.prof` (per worker prof.ts buckets).

## Frame hitches (world entry and teleports)
Rules that came out of profiling (`tests/popin-bench.ts --hitches`; Chromium's CPU profiler names the functions, WebKit is what counts):
- Interface layout is a whole-tree pass: queued interface events lay out once when the queue drains (`InterfaceState.deferLayout`), not once
  per server packet (a login was ~3900 passes, ~1.8 s of CPU).
- The water noise volume (~100 ms) is computed one z slice per time slice, once per page (`waterLumVolumeSliced`).
- Minimap tiles are read back through a pixel buffer after a fence; a direct `readPixels` waited for the whole GPU queue.
- Work that resumes from many promise continuations at once (animated locs whose shared model just arrived) must use `turn()`, not
  `await slice()`: with `slice()` every continuation checks the clock before any has worked, so none yields.
popin-bench at 60 ms round trip, three runs each, frames over 50 ms: cold 7 / 5 / 11 (worst 238 ms) -> 3 / 3 / 6 (worst 109 ms), warm
4 / 5 / 9 (worst 211 ms) -> 3 / 3 / 5 (worst 121 ms). What is left is mostly GPU upload and first-time decoding at entry.

### Measured 2026-12-28 (`tests/fps.ts`, `tests/load-bench.ts`; shared Mac at load 15-25, so compare runs only)
- Standing at the Grand Exchange / Varrock square with 40 extra actors: 60 fps; main thread 1.7-2.5 ms per frame desktop WebKit, 1.3-1.8 ms
  phone profile. The interface is the largest share (tick every 30 ms plus a repaint after each), not actors (~0.1 ms).
- Character shadows cost ~0.22 ms per frame with 40 actors (300-frame render + readPixels, shadows on 0.80 / off 0.59 ms), almost none of it JS.
- Teleport ready time 1-2.7 s (localhost): WebKit meshes on one worker (see `pool.ts`), so it equals the summed worker build time.
- The 16 s+ teleports and permanent freezes seen in these runs had one cause, fixed: next section.

### WebKit hang (fixed 2026-12-28)
- Cause: `ReadableStreamDefaultReader.releaseLock()`, called after every gzip group in `src/cache/container.ts`. WebKit creates a TypeError in it
  while holding the reader's internal lock; if that allocation starts a garbage collection, the collector waits for the same lock
  (`JSReadableStreamDefaultReaderOwner::isReachableFromOpaqueRoots` or the output constraint) and the thread deadlocks with itself. In the
  worker: the build times out, and the page freezes too once it collects (`JITWorklist::suspendAllThreads`: those threads are victims, not the
  cause). More workers only meant more chances. Current WebKit source no longer holds the lock there; which iOS versions do is not known.
- Rule: no `releaseLock()`, `pipeThrough()` or `Blob.stream()` in client code; drop the stream instead.
- Tests: `bun tests/gzip-gc-hang.ts [--old]` (no server; old code 4 of 4 hung within 1.3 s, new 0 of 4 in 3.4 M decodes) and
  `bun tests/teleport-loop.ts` (sessions of back-to-back teleports, saves a `sample` of a stuck page).

| teleport-loop, WebKit desktop | before | after |
|---|---|---|
| sessions that lost the worker or hung | 2 of 8 | 0 of 16 (phone profile: 0 of 3) |
| teleports: median / p95 / max | 1585 / 3208 / 22416 ms (200) | 1476 / 2673 / 3681 ms (400) |
| `&workers=4`: sessions hung; median / max | 1 of 4 at boot; 989 / 2148 ms | 0 of 6; 845 / 1661 ms |

- `ScenePool` recovery: a build overdue after 15 s retires its worker only when that does not answer a probe within 3 s (else it is waiting for
  data and has 60 s in all); a retired worker is replaced, at most 3 times per page. Before, all later squares were meshed on the main thread.

## What is implemented (all data from the cache, no guessed ids)
- Terrain: heights incl. native procedural base height, underlay 5-tile blend, overlay tile shapes/rotations (tables from tsps SceneTileModel), classic tile light + wall/object occlusion, bridges (plane-1 deck drawn at plane 0), floor textures (underlay textures normalised around their mean colour, overlay textures x overlay colour).
- Locs: all shapes (walls 0-3, wall decorations 4-8 incl. displacement/mirroring, diagonal 9, objects 10/11, roofs 12+, floor decoration 22), recolour/retexture, scale/offset, multi-state locs at var state 0, classic vertex lighting, contour-ground type 1, render-type 2/3 faces hidden, alpha faces in a second pass.
- Textures: the 623 procedural material graphs (archive 9 + sprites archive 8) generated on the CPU with the tsps port in `src/render/texgen` (BSD, see `TSPS-LICENSE.txt`), 128x128 into one TEXTURE_2D_ARRAY, mipmapped (trilinear, no anisotropy: jf/mga use LINEAR_MIPMAP_LINEAR only), only for materials that are on screen. As id.a/ve.a: generation is mirrored in x, transposed by the material flag ah.d, 64 texels for small materials (ah.o; kept in mip level 1 of the layer), REPEAT or CLAMP_TO_EDGE per axis (ah.h/ah.e), no mipmaps when ah.q = 0, truncating box-filter mips (taa.a); shader `sampleMat` applies these per layer.
- Model lighting (ji.<init>, ji.a bl4/bl5): vertex normals are the summed 256-length face normals / count, NOT renormalised (kga has no GL_NORMALIZE), flat faces x 2/3; lit per vertex in WORLD_VERT (Gouraud, clamped). Textured faces without a mapping use ji's fixed corners a (0,1), b (1,1), c (0,0).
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
- Actors: players (kits, worn items, colour palettes, NPC disguises) and NPCs; all stand / walk / run / crawl / turn / back / sidestep sequences of the BAS set (archive 2 group 32), server animation masks merged over them, 623 frame/base/seq decoding. Paths, speed, turning and sequence timing run in the client's 20 ms cycles (`render/actors/motion.ts`) and are interpolated for display. A pose that merges an action with the walk cycle is streamed, never put in the pose cache (it hardly ever repeats).
- Minimap: each square's ground is rendered top-down, then overlay opcode 7 colours and wall lines are added (`src/scene/minimap.ts`). The painter puts the 3x3 squares
  around the player and the map-scene sprites on one canvas and rotates that; rotating squares separately leaves dark seams.
- Picking: ray vs terrain height field (bisection), inverse of the last frame's view-projection.

## W10 fidelity pass 2 (2026-12-19; tests: `bun tests/w10-ref.ts` reference captures, harness poses via `tests/render-shot.ts`)
- Sky / fog: the 623 GL path draws NO sky backdrop; the clear colour is the fog colour (kga.ja). A region without a lighting record, or a record without
  the fog flag, uses the default fog 0xC8C0A8 (`gba` / `wj.O`). The lighting record changes linearly over 5000 ms when the player crosses into another
  square (`uba.a`, `ii.b(5000, ..)`; `SceneRenderer.setEnvironment`). The six sky materials of a record (`gba.l`, kga.a(IIIIII) -> hg/sa) only form the
  reflection cube of water and environment-mapped materials; the cache's sky sprites 1734-1739 are byte-identical, so the cube is one texture on all faces.
- Ground (`SceneData.emitTile`, tables in `scene/tiletables.ts`, decompiled `ks`): the HD tile builder: 13 local points, the ring/priority/source-mask
  blend logic (`buildRing`), simple / fan / fan-blend triangle tables with side-split triangles and corner-cut shapes 13/14, plain-tile diagonal chosen from
  the surrounding underlay ids, vertex material = the texture of the tile owning the corner / quadrant. Layers (`SceneData.emitGround`, sm.BA + ut):
  ground vertices with the same position and colour are one scene vertex (all 13 points lie on sm.R = 128 client units) owned by the smallest
  (scale, texture) key; every key is a ut layer whose per-vertex alpha is 255 where it owns the vertex or is the base (smallest key) of any
  triangle using it (ut.a(byte,int)), else 0; a triangle is drawn by the layers of its 3 vertices in key order with SRC_ALPHA blending, so up to
  3 materials (base + 2 blended, v_baked.a / a_normal.w carry the two alphas). A 1-tile ring around the square takes part in the assignment.
  Ground uvs are derived in the shader from the position / layer scale (ut texture matrix glScalef(1 / q)); the uv floats of a ground vertex
  carry the 3 scales and the third material (`packGroundWord`, floatBitsToUint), `u_groundOrigin` keeps them small. Verified against the
  reference: material textures are byte-identical to the uploads of the original engine (captured texImage2D, `MATERIAL_BRIGHTNESS` 0.7,
  x-mirrored), texture scale/position and mip filtering (9987, no anisotropy) match (screen cross-correlation of the courtyard/Varrock paving:
  peak at scale 1.00, no mirror, a few px offset from the camera drift). The claim that the original only blends where neighbouring tiles share
  the exact colour was not found in `ks` (blending is gated by the overlay blend flag, shape coverage and priority, never by colour equality).
- Ground comparison (`bun tests/loc-compare.ts ground`, crops in `GROUND`): mean RGB, saturation, luminance std, local contrast, spectrum per crop.
  Default camera: player/fountain at the same pixels in ours and the reference at 1024x768 and 1400x900 (SIZE=WxH), no zoom change needed.
  Still different (2026-12-20): tree/roof shadows on the ground (Lumbridge signpost path: ref luminance 64 vs ours 91: the reference tree is a
  different, larger model; the shadow raster itself matches ji.a(tm) / ki), darker ref road along Draynor's houses (shadow/occlusion), grass
  local contrast ~20 % lower in ours (tufts), and a raised textured mound beside the Draynor road (around 3106-3110, 3257-3266) that the
  reference does not draw; the decoded plane-0 heights there contain isolated -480 spikes between -240 neighbours (cause not found yet).
- Ground occlusion (`SceneData.locOcclusion`, js.a / sm.a): one grid for the whole scene in the original, so a square also reads the static locs of its
  neighbours in the window (`borderOccluders`; the main thread sends them to the workers), and `RegionStreamer.relight` re-meshes a square whose
  neighbour enters later. Without it the ground colour jumped along map-square edges (x = 3072 beside the Draynor market).
- Atlas paging (`render/textures.ts`): vertices carry the global material id (+1); an R32F map texture (`u_layerMap`) resolves id -> layer in the shader.
  512 layers, per-batch pins (`prepare(data, batchKey)` / `release`), least-recently-prepared unpinned layers are evicted when a new material needs one,
  a full atlas of pinned layers leaves the material untextured (counter `overflow`). Generation stays time-sliced through the atlas queue.
- Water (high preset; 2026-12-20 rework, `render/waterNoise.ts`, `waterGpu.ts`, `scene/region.ts` bed*): as the 623 GL client draws it.
  Underwater scene (vr: `cs.c = new js(1, ..)`): `um<x>_<y>` (one plane, opcode 1 = depth below the surface ground, added to the surface
  heights as `cs.c.a(.., fca.d.t[0], ..)`) and `ul<x>_<y>` (unencrypted underwater locs: bridge pillars, sea weed, rocks), meshed into
  the surface square's level-0 buffers under HD water tiles only; tinted per pixel as the sda programs: f = clamp(depth / (32 op14) +
  op16 / 255), t = clamp(2f - 0.5), lit colour -> op13 water colour (per-overlay table, unit 6); near the far plane the bed rises to
  the surface (sda waterPlane lift). Surface: material shader 4 and 8 (dca.b() is false, ls falls back to ap) = ap fixed function:
  rgb = 2 (lit vertex colour + L), alpha = A + eye-linear ramp across the fog band, fog pulled in by one band, L/A from hi.A (bs ridged
  noise 128x128x16, 4 s period, uv / 4), no material texture; shader 2 (nn) = material texture x colour + L at uv / 8, opaque
  (texcoord turbulence not done). dca/em (reflection cube, `water.ts` normal volume) are not used by the 623 client. Bed vertices are
  pushed behind coplanar bank ground (shore z-fight). Measured vs reference (loc-compare mean |diff|): Lumbridge river 34 -> 7.6,
  Port Sarim 34 -> 12.8, Draynor 18 -> 13.3, Falador pond 37 -> 19.2. Open: um shore tiles' magenta overlay drawn as underlay (sm
  behaviour for a -1 vertex colour unverified), underwater animated locs untinted.
- Particles (`render/particles`): emitter types (archive 27 group 0), forces (group 1), emitters attached to model faces (Type 1 model footer flag 2,
  `scene/model.ts`; 152 emitter models used to fail to decode), spawned per 20 ms tick at random points of the face, normal +- yaw/pitch window, constant
  forces (gravity 8, wind 9), colour/alpha/size/speed ramps, billboards sorted far to near, SRC_ALPHA, no depth write, scene fog; high preset only. Not
  done: positional fields, per-particle loc collision (op 33), particles of interfaces (drag, ground kill, moving emitters and detail gating are done). Lumbridge's courtyard fountain (loc 36781) has no emitter: its models carry none; test cases are Falador 3038,3353 and Varrock 3212,3428.
- Bloom / post effects: none in the 623 GL path (searched `kga`, `dda`, the shader sources dca/em/mea/or): no HDR or post-processing pass exists.

## Flicker pass (2026-12-20; detector `bun tests/flicker.ts [renderUrl] [location]`, `GAME=<url>` for the live client)
- Detector: consecutive frames of fixed / slowly turning / drifting poses (harness) or the live game camera (`live-orbit`, `live-pan`,
  `live-walk`); luminance spikes (A->B->A) per pixel, attributed with debug renders `u_debug` 2 (material/flags), 4 (eye depth) and 5
  (ground world point, for per-texel stability). Helpers: `flicker-probe.ts` (coplanar overlapping triangles of a square, all levels),
  `flicker-alpha.ts` (atlas alpha per material), `flicker-model.ts`, `flicker-texdet.ts` (texture generation determinism: deterministic).
- Fixed: 8x anisotropic filtering (the 623 GL textures, jf/mga, use LINEAR_MIPMAP_LINEAR only) made fine leaf/gravel textures shimmer
  under motion (tree spikes -80 %); hard 0.5 alpha cut -> MSAA alpha-to-coverage with kga's alpha test > 0; per-material alpha as in
  bj.a/ls: shaders 1 (fh) and 7 (mea) take fragment alpha from the vertex colour (solid: Varrock shields, material 91), materials with
  the argb flag (ah.s, last material-table column) keep the generated alpha, all others are opaque with black texels cut;
  camera-relative world rendering (no float32 rounding of ~400 000-unit coordinates); small ground uvs; mipmapped water normal slices
  with a Toksvig-limited sun glint; floor decorations (shape 22, vertex flag bit 15) drawn with a small depth bias towards the eye (no
  depth bias exists in kga/dda; the software client paints them after the tile, so they always cover the ground).
- Live-game path runs (`TELE="name:x:y;..." GAME=url SCEN=live-pan,live-orbit,live-walk`): paths themselves show little flicker; what
  is left is grass tufts, thin trims and moving actors (walk runs are noisy: NPCs and the click path differ per run).
- Remaining (measured): sub-pixel geometry at a distance (grass tuft blades, thin trims; 4x MSAA) is the bulk of what is left; the
  frozen/time scenarios are flicker-free everywhere (no paging, no rebuild toggling). Fountain jets of Varrock (animated loc) still missing.

## Memory budget on mobile (2026-12-21; `bun tests/mem-probe.ts [url] [--landscape] [--warm] [--vmmap]`, `bun tests/mem-flow.ts [url]`)
Real-device report: iPhone 17 Pro Max Safari showed the character for a moment after world entry, then "A problem repeatedly occurred" (WebContent
process killed). Measured in Playwright WebKit with the iPhone 17 Pro Max profile (440x763 @3, cold cache, macOS `footprint` of this run's
WebContent / GPU processes; macOS has no jetsam, so compare runs, not absolutes):

| | WebContent settled | WebContent peak | page GPU estimate (`__memReport`) |
|---|---|---|---|
| before (HEAD 08e7dbe) | 1142-1197 MB | 1263-1504 MB | 834 MB (title 375 + game 460) |
| after | 720-830 MB | 1080-1186 MB | 451 MB (game only) |

What held it: the stopped title scene (its whole GL context, ~265 MB of vertex buffers, atlas, MSAA, shadows, plus its SceneData and its worker
client) stayed resident behind the world; the worker's square-build vertex pool kept ~200 MB of idle stores; the main thread kept full loc
meshes (~105 MB) for picking, which only reads corner positions; the 3D canvas ran at DPR 3. Changes:
- `src/render/budget.ts` low-memory budget (mobile, `?lowmem=1|0`): vertex pool 64 MB per thread and dropped after 4 s idle, worker decode
  caches 1500 models / 3000 loc meshes, main pick meshes 3000, 3D canvases at DPR <= 2. Desktop keeps the old values; presets are unchanged.
- `LoginScene.release()` (mobile): world entry disposes the title renderer (`SceneRenderer.dispose()`: batches, context loss, pool client,
  decode caches) and swaps in a fresh canvas; `resume()` rebuilds it, main.ts reloads it with the static picture until it is ready.
  `GameView.dispose()` now disposes its renderer too (it only stopped it before).
- Workers send pick-only loc meshes (positions, `pickOnlyMesh`); a main-thread build rebuilds a full mesh for a pick-only cache entry.
- `src/debug/memory.ts` (`__memReport()`, `__memReportFull()` with worker counters) and `src/debug/crumb.ts`: localStorage `rs623-crumb` with
  the phase (boot, login-screen, lobby, world-login, world-entered, world-rendering, logout) and a sample every second for 40 s after world entry
  (then 10 s): GPU estimate, squares, vertex MB, pick-mesh MB, worker pool / mesh MB. A next load after a session that died in the world
  (not closed, not in the background) shows a notice on the stage (also ?debug status line, `__crumbPrev`, `rs623-crumb-prev`), and a crash
  with high detail switches the persisted preference to the existing Safe preset (Options switch it back).
The macOS GPU process does not shrink when buffers are deleted or the context is lost (ANGLE pools freed memory and reuses it), so its
footprint (~2.3 GB here, ~400 MB of it the first context) is not a useful before/after number; iOS was not measured. Unverified on a device.

Follow-up (same day): the device still crashed with 2cb28db. No Xcode on this Mac, so no iOS Simulator. Added:
- **Remote diagnostics** (`src/debug/remote.ts`, mobile by default, `?diag=1|0`): sendBeacon JSON to `/__diag` on the serving origin
  (`tools/official-proxy.ts` -> `local/official/logs/diag.log`, plus `access.log` of page / bundle / socket requests, both capped at 4 MB):
  load (UA, viewport, DPR, profile, build chunk), the previous load's crumb, every crumb phase (with the memory report) and sample, JS errors,
  unhandled rejections, WebGL context loss / restore, worker failures, page hide / show. No credentials, names or chat.
- **Lean profile** (`?lean=1|0`, default on iOS WebKit in mobile mode): near squares only (`RegionStreamer.nearOnly`: the window's squares
  within the visible radius and those ahead of the player, at most four), the Safe preset for the session (not stored), no animated title scene,
  3D canvas DPR <= 1.5, smaller pools / caches. Bisect a retest with `?lean=0` (previous low-memory build), `?lean=0&lowmem=0` (desktop
  budget), `?noworkers`, `?quality=high`. Assumption behind the default: iOS attributes the GPU process' WebGL allocations of a page to its
  WebContent jetsam footprint, so GPU bytes (here ~350 MB of vertex buffers for 9 squares) count toward the kill limit; not verified.

Retest 2026-12-21 (phone <phone-ip>, `sid us47kzog` in diag.log, lean level 1): stayed in the world (~1 min, logout normal) at 4 squares,
GPU est. 252 MB (vertices 192 MB, pick meshes 22 MB, worker pool 0, worker meshes 7 MB). The crashing builds held 9 squares / ~450-480 MB
(no device crumb of those crashes reached diag.log: the phone's saved crumb was overwritten by loads in between). So the device limit lies
between ~250 and ~450 MB of GPU estimate on this page. One `"Script error."` at t=55.8 s (`:0:0`, no stack, 36 s into the world) is WebKit's
opaque cross-origin report: no script of ours is cross-origin, so most likely an extension / browser-injected script; the handler now records
the error type, file/line, phase and visibility, resource load failures (capture phase), rejection types, CSP violations and worker
error positions / message errors, so the next one can be attributed.

**Lean level 2** (iOS default now; `?lean=1` = level 1, `?lean=0` = off): the same square budget (draw distance capped at the Safe preset's
22 tiles, so the near radius and squares are unchanged) with the user's own preset (HD lighting, fog, water, particles, shadows, MSAA).
Emulated: GPU est. 213 -> 238 MB (MSAA 24 MB, back buffer 6 MB; vertices unchanged at 164 MB / 3 squares); WebContent peak 1218-1296 MB
vs 997-1353 MB at level 1 (noisy; not clearly larger). On the phone expect ~280-300 MB at 4 squares. `profile` values are in every `load`
line, and a `profile-world` line (preset, reach, canvas sizes) follows the first world frame: compare `sid`s by these.
The ~1 GB WebContent spike at world load is present at every level and with `?noworkers`, so it is not the scene size or the worker's
build buffers alone; not found yet.

Time-based device deaths (2026-12-21, sid xbfv0u5w, level 1: 117 s in the world with flat samples, an opaque "Script error." as the last event,
next load 0.6 s later without a pagehide): an 8-minute soak (`bun tests/mem-soak.ts [url] --query=&lean=1 --min=8`: walk, camera drag, pinch,
tab switches every 10 s, page counters + `footprint` + vmmap) shows nothing growing on macOS (WebContent 800 -> 763 MB, GPU 1519 -> 1588 MB, GL
objects / canvases / DOM / intervals flat). The regular 2010scape-client and Scorpia on the same phone never crash; the structural difference
the soak found is **IOSurface backing store**: the GPU process held 320 MB of IOSurfaces (~580 surfaces) in the world, 227 MB of them for the
seven full-viewport 2D overlay canvases (hit splats, head icons, overhead text, click cross, hint arrows, plugin overlay, ...: ~30 MB each at
DPR 3, drawn or not) - the other clients draw everything into one canvas. iOS attributes such GPU-process memory to the page.
`src/overlays/autohide.ts` sets an overlay `visibility: hidden` (releases the layer) after 30 whole clears without a draw and shows it on the
first draw call; the plugin overlay hides while no plugin render hook exists. World IOSurface 320 -> 141 MB, GPU process 1550 -> 1340 MB
(lean 2, emulated). Glyph canvas caches (painter, overhead text) are capped at 1500 on mobile (6000 desktop; one IOSurface each).
diag samples now carry `c` counters (`src/debug/counters.ts`): live GL textures / buffers / VAOs / FBOs / programs, GL uploads per s and KB/s,
canvases created / live / Mpx in the DOM, ImageBitmaps, object URLs, intervals, timeouts / rAF / WebSocket messages / worker posts per s, DOM
nodes, audio state / chunks / underruns, mean and max frame interval; samples every 5 s after the first 40 s.

Per-frame uploads (phone sid 0cse61e9: `upS` 550-585/s, `upKBs` 60-68 MB/s while standing). Tallied by call site (dev server, 10 s standing
in Lumbridge, iPhone profile): actor poses 517/s 40 MB/s, animated locs 778/s 30 MB/s, particles 60/s (the counter over-counted these: it took
the whole source array of `bufferSubData(..., srcOffset, length)`; fixed). Poses were already uploaded only when the animation frame changes;
what changed: actors and animated-loc instances keep positions in their own buffer (attribute 0, 12 of the 36 bytes per vertex) and upload
the interleaved buffer only when normals (`mat`) or the animated alpha byte change; actors beyond the draw reach of the followed player and
animated locs beyond the (lean-capped) draw distance are not re-posed; particle views/corners are no longer allocated per frame. Result:
mobile 96 -> 26 MB/s, desktop ~70 -> 30 MB/s (about 1000 small uploads/s remain: CPU skinning of every animation frame change, as the
original GL client does; GPU skinning would remove them). rAF: the hidden login interface kept its own loop in the world (Rs623Ui.setPaused,
Login623.setVisible), and the counters' own loop is gone: 180 -> 120 rAF callbacks/s (3D view + game interface). Canvas creations while
playing are glyph/sprite cache misses (painter glyphs per colour, click-cross sprites), ~1-2/s when interacting.

Pose cache (2026-12-21, `src/render/poseCache.ts`): instead of streaming every animation-frame change, each distinct pose is computed once
(the same integer `poseModel`) into its own small static buffer, and repeats only re-point vertex attribute 0 of the model's VAO (no upload).
GPU skinning was rejected: `poseModel` truncates to integers after every transform step, which per-label float matrices cannot reproduce
bit-exactly. Owners: per decoded actor model (actors sharing an NPC type / appearance share poses), per uncontoured animated-loc type /
shape / rotation (now drawn model-local with their placement as the draw origin, so identical locs share), per contoured loc instance.
`budget.poseCacheBytes` (desktop 96 MB, mobile 40 MB; `?posecache=<MB>` for tests): poses idle 4 s are evicted; while the budget is full of
live poses, new ones stream through the owner's buffer (no LRU thrash on loops larger than the budget). Particles are drawn instanced (one
24-byte instance per particle, corners from gl_VertexID; was six 28-byte vertices). Idle Lumbridge, iPhone profile, 10 s: 26 -> 1.2 MB/s,
uploads 960 -> 75/s (60 of them the particle instance stream); working set ~41 MB of poses (`c.pcKB`). `bun tests/pose-cache.ts [url]
[--mobile]` reads back every actor's bound position buffer and compares it with a fresh CPU pose: 36-37 actors, ~100k vertices, 0 diff.
diag counters add `pcHit` / `pcMiss` / `pcEvict` / `pcKB`.

## Known gaps / unverified
- Compared against the reference client by eye + region stats only (no pose-matched capture: the original has no pose API). The title scene (`loadRegion`, ground level only) still shows roofless huts; the login UI currently paints the static artwork over the 3D title canvas (W11).
- Actors: no face priorities (possible z-fighting between layered clothing), no lean or ground tilt, no tweening, actor normals are from the rest pose.
- Minimap: empty in instanced regions.
- Neighbour squares' large objects overhanging into a square are drawn by the owning square only.
- Material animation, blanch and brightness, animated locs, contour types, multi-state and live locs, NPC multi-forms, projectiles and spot
  animations, hit splats, head icons and minimap icons / dots are implemented. Full ranked list: docs/PARITY-STATUS.md.
- Performance numbers are from headless WebKit on an Apple GPU (1280x800, gl.finish + readPixels): ~1-2 ms/frame high and safe with 3x3 squares (~2.4M vertices, 2 visible batches); load ~2.7 s for 9 squares including texture generation. No phone/low-end measurements; no real 60 fps claim beyond this machine.

- Fog options (2026-12-20, `render/fog.ts`, plugin `view-distance`): uniforms `u_fogCurve` (0 linear = original, 1 smoothstep, 2 exponential) and `u_fogSmooth` (water keeps the original pulled-in band only when 0); `ViewSettings.fogOptions` (mode original/smooth/edge, start/edge %, end tiles, colour, extend) feeds `fogRange`, whose defaults reproduce the original ramp exactly. Actors/effects share the world program; particles take `curve` in their fog argument. Custom colour changes the clear (sky) colour with the fog colour. Not done: per-square fade-in at the loaded-scene edge (hide it with the fog end <= ~52 tiles).
