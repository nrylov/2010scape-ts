/**
 * Builds static per-square meshes (terrain + locs) from the revision-623 cache.
 *
 * Terrain: underlay blending (5-tile window), overlay tile shapes, classic tile lighting. Tile shape tables and the
 * blending/lighting formulas come from 2010scape-tsps `client/rs/scene/{SceneTileModel,SceneBuilder,Scene}.ts`
 * (BSD 2-Clause, Copyright (c) 2022-2026 dennisdev, xrsps), which follow the original client.
 * Locs: model selection/rotation/mirroring/placement follow tsps `LocModelLoader`/`SceneBuilder.addLoc` for the 623 cache.
 */
import type { ReferenceTable } from '../cache/reference.ts';
import { nameHash } from '../cache/reference.ts';
import { INVALID_HSL, adjustOverlayLight, adjustUnderlayLight, hslPalette, mixHsl, packHsl, rgbToHsl } from './color.ts';
import { decodeLocType, decodeOverlay, decodePlacements, decodeTerrain, decodeUnderlay, decodeUnderwaterTerrain, generatedHeight, tileIndex, DEFAULT_ENV,
  type LocType, type Overlay, type Placement, type RegionEnvironment, type Terrain, type Underlay, isInteractive } from './defs.ts';
import { decodeModel, texMapIndex, type DecodedModel } from './model.ts';
import { SceneReader } from './binary.ts';
import { bilinearGround, boundsOf, makeContour, spec as contourSpec, type ContourHeights, type ContourSpec } from './contour.ts';
import { time } from './prof.ts';
import { slice } from './sched.ts';
import { COVER_POINT, FAN, FAN_BLEND, POINT_X, POINT_Z, SIMPLE, buildRing, type Neighbour, type TriTable } from './tiletables.ts';
import { VERTEX_STRIDE, FLAG_BLEND_SHIFT, FLAG_DECAL, FLAG_FLOOR_NORM, FLAG_GROUND, FLAG_UNDERWATER, FLAG_WATER, FLAG_WATER_TEX, TAG_LOC, VertexWriter, takeVertexBuffer, type SquareMesh } from './mesh.ts';
import type { Material, MaterialTable } from './materials.ts';

export interface SceneCache {
  table(archive: number): Promise<ReferenceTable>;
  files(archive: number, group: number, xteaKey?: readonly number[]): Promise<Map<number, Uint8Array>>;
  /** puts a group's raw container into the persistent store without decoding it (CacheRepository.prefetch) */
  prefetch?(archive: number, group: number): Promise<void>;
  /** the stored raw container, without keeping it in memory; undefined when nothing can be stored (CacheRepository.raw) */
  raw?(archive: number, group: number): Promise<Uint8Array | undefined>;
  /** raw-container transport for the scene workers (CacheRepository.remote); absent = meshing stays on the main thread */
  remote?(): { source: import('../cache/repository.ts').GroupSource; key: import('../cache/repository.ts').PublicKey; store?: import('../cache/store.ts').GroupStore };
}

const TILE = 128;
/** Drops a memoised load that failed (connection lost) once its promise is stored, so the next use fetches it again. */
const uncache = <K>(map: Map<K, unknown>, key: K) => queueMicrotask(() => map.delete(key));
/** overlay id without a definition: the legacy grey the classic builder used */
const MISSING_OVERLAY: Overlay = { rgb: 0, textureId: -1, secondaryRgb: -1, hideUnderlay: true, waterColor: 0, waterOpacity: 16, waterBias: 127, hsl: 0x421, hidden: false, textureScale: 128, blend: false, priority: 8 };
const BLEND = 5;
/**
 * Gamma of the GL toolkit's HSL palette `aj.n` (623-clean-cfr am.a(1333): pow(channel, 0.7 + random(-0.015, 0.015))), which every GL
 * vertex colour is read from (models ji.a, terrain sm.BA). The baked/safe path keeps the software palette at 0.8.
 */
export const UNLIT_BRIGHTNESS = 0.7;
/** sm.BA: GL terrain vertex lightness factor n24 = 74 - blurred loc occlusion (palette lightness * n24 >> 7). */
export const GL_TERRAIN_LIGHT = 74;
/** fga.a(int,int,int,r,int): loc models are created with ambient (hc) 64 + opcode 29 and contrast (rb) 850 + 5 * opcode 39. */
export const GL_CONTRAST_BASE = 850;
/** ki.a(boolean): shadow texel alpha 68 when covered, else 17 per covered 4-neighbour. cu: 32 client units (8 scene units) per texel. */
export const SHADOW_TEXELS_PER_TILE = 16;
const SHADOW_MARGIN_TILES = 8;
export const SHADOW_SIZE = (64 + 2 * SHADOW_MARGIN_TILES) * SHADOW_TEXELS_PER_TILE;

/**
 * GL vertex colour of a face (ji.a(short,int,int,byte,byte) for models, ut.a(int,int,boolean,float,int) for floors): palette colour of
 * the HSL with lightness * light >> 7 (clamped 2..126), then for textured faces the material's blanch (mix towards the grey 2 * light by
 * blanch/256, unsigned byte) and brightness (x (256 + brightness) / 256, unsigned byte). Floors skip blanch for shader-4 water.
 */
export function glFaceColour(hsl: number, light: number, material: number, materials?: MaterialTable, floor = false): number {
  let l = ((hsl & 127) * light) >> 7; l = l < 2 ? 2 : l > 126 ? 126 : l;
  const c = hslPalette(UNLIT_BRIGHTNESS)[((hsl & 0xff80) + l) & 0xffff];
  const m = material >= 0 ? materials?.get(material) : undefined;
  return m ? applyMaterialTint(c, light, m, floor) : c;
}
export function applyMaterialTint(c: number, light: number, m: Material, floor = false): number {
  const blanch = m.blanch & 255;
  if (blanch && !(floor && m.shaderId === 4)) {
    const g = light < 0 ? 0 : light > 127 ? 255 : 2 * light, k = 256 - blanch;
    c = (((((c >> 16) & 255) * k + g * blanch) >> 8) << 16) | (((((c >> 8) & 255) * k + g * blanch) >> 8) << 8) | (((c & 255) * k + g * blanch) >> 8);
  }
  const bright = m.brightness & 255;
  if (bright) { const k = bright + 256, ch = (v: number) => Math.min(65535, v * k) >> 8; c = (ch((c >> 16) & 255) << 16) | (ch((c >> 8) & 255) << 8) | ch(c & 255); }
  return c;
}

/** One vertex of a ground triangle before the layer assignment (absolute scene units; `key` = its own (scale, texture) key, -1 untextured). */
interface GroundVertex { X: number; Y: number; Z: number; nx: number; ny: number; nz: number; unlit: number; baked: number; a: number; hsl: number; key: number; id: number; }
interface GroundTri { v: GroundVertex[]; w: VertexWriter; tag: number; tp: number; emit: boolean; water: boolean; flags: number; }
const packF32 = new Float32Array(1), packU32 = new Uint32Array(packF32.buffer);
/**
 * Ground vertices carry no uv: the shader derives each layer's uv from the position (world x/z / scale, like ut's texture matrix
 * glScalef(1 / q)), and the two uv floats hold two 10-bit fields each, read back with floatBitsToUint (bit 29 set: a normal float, never
 * a NaN or denormal that the attribute path could alter): u = base scale | layer-2 scale << 10, v = layer-3 scale | layer-3 material + 1 << 10.
 */
export function packGroundWord(lo: number, hi: number): number { packU32[0] = (1 << 29) | (lo & 1023) | ((hi & 1023) << 10); return packF32[0]; }

// Tile shape tables (tsps SceneTileModel): vertex lists and (isOverlay, a, b, c) faces per shape.
const SHAPE_VERTICES = [
  [1, 3, 5, 7], [1, 3, 5, 7], [1, 3, 5, 7], [1, 3, 5, 7, 6], [1, 3, 5, 7, 6], [1, 3, 5, 7, 6], [1, 3, 5, 7, 6],
  [1, 3, 5, 7, 2, 6], [1, 3, 5, 7, 2, 8], [1, 3, 5, 7, 2, 8], [1, 3, 5, 7, 11, 12], [1, 3, 5, 7, 11, 12], [1, 3, 5, 7, 13, 14],
];
const SHAPE_FACES = [
  [0, 1, 2, 3, 0, 0, 1, 3], [1, 1, 2, 3, 1, 0, 1, 3], [0, 1, 2, 3, 1, 0, 1, 3],
  [0, 0, 1, 2, 0, 0, 2, 4, 1, 0, 4, 3], [0, 0, 1, 4, 0, 0, 4, 3, 1, 1, 2, 4], [0, 0, 4, 3, 1, 0, 1, 2, 1, 0, 2, 4],
  [0, 1, 2, 4, 1, 0, 1, 4, 1, 0, 4, 3], [0, 4, 1, 2, 0, 4, 2, 5, 1, 0, 4, 5, 1, 0, 5, 3],
  [0, 4, 1, 2, 0, 4, 2, 3, 0, 4, 3, 5, 1, 0, 4, 5], [0, 0, 4, 5, 1, 4, 1, 2, 1, 4, 2, 3, 1, 4, 3, 5],
  [0, 0, 1, 5, 0, 1, 4, 5, 0, 1, 2, 4, 1, 0, 5, 3, 1, 5, 4, 3, 1, 4, 2, 3],
  [1, 0, 1, 5, 1, 1, 4, 5, 1, 1, 2, 4, 0, 0, 5, 3, 0, 5, 4, 3, 0, 4, 2, 3],
  [1, 0, 5, 4, 1, 0, 1, 5, 0, 0, 4, 3, 0, 4, 5, 3, 0, 5, 2, 3, 0, 1, 2, 5],
];

export interface RegionOptions {
  keys?: ReadonlyMap<number, readonly number[]>;
  materials?: MaterialTable;
  /** varbit state as last sent by the server (undefined = not sent: the value is derived from `varp`); defaults to 0 */
  varbit?: (id: number) => number | undefined;
  /** varp state for multi-state locs and for varbits the server never sent; defaults to 0 */
  varp?: (id: number) => number;
  /** the var maps behind `varp`/`varbit` (worker builds send them along) */
  vars?: () => { varps: ReadonlyMap<number, number>; varbits: ReadonlyMap<number, number> };
}

/** A multi-state loc placed in a built mesh and the variable that selects its current state (live transform updates, see SceneData.varChanged). */
export interface LocDep { x: number; y: number; plane: number; base: number; resolved: number; varbit: number; varp: number; }
/** Server-driven loc state change (ObjectAdd / ObjectRemove): replaces / removes the static loc of the same layer class on that tile. */
export interface LiveLoc { id: number; x: number; y: number; plane: number; shape: number; rotation: number; removed: boolean; }
/** Loc replacement classes: one wall, one decoration set, one diagonal, one object, one roof per shape, one floor decoration per tile (client loc layers). */
export const locClass = (shape: number): number => shape <= 3 ? 0 : shape <= 8 ? 1 : shape === 9 ? 2 : shape <= 11 ? 3 : shape;

/** loc shapes that darken the ground under them (walls 0, 1, 3 and scenery 10, 11) */
const occludes = (shape: number): boolean => shape === 0 || shape === 1 || shape === 3 || shape === 10 || shape === 11;
/** farthest origin tile west / south of a square whose footprint can still reach its edge */
const OCCLUDER_REACH = 17;

export interface LocMesh {
  // face corner arrays in RS coordinates (x east, y down, z north)
  x: Float32Array; y: Float32Array; z: Float32Array; // 3 per face
  nx: Float32Array; ny: Float32Array; nz: Float32Array;
  unlit: Int32Array; baked: Int32Array; // 3 per face, 0xRRGGBB
  alpha: Uint8Array; // per face
  material: Int16Array; // per face
  u: Float32Array; v: Float32Array; // 3 per face
  faces: number; radius: number;
  /** directional-light scale 768 / contrast of the model (ji CPU lighting f7/f8), <= 1 */
  lightScale: number;
  /** vertex index (into the source model) of each face corner, for re-posing animated models */
  corner: Int32Array;
  /** particle emitters of the loc's models: emitter type (archive 27 group 0) and the three vertices (relative to the placement, RS coordinates) of the face that spawns them */
  emitters?: { type: number; tri: number[] }[];
  /** positions only (pickOnlyMesh): a worker-built mesh kept on the main thread for picking; a main-thread build rebuilds the full mesh */
  pickOnly?: boolean;
}
const EMPTY_F = new Float32Array(0), EMPTY_I = new Int32Array(0);
/** The part of a loc mesh the main thread reads: corner positions (picking, src/pick) and face alphas (taking its shadow back out, shadeLoc); about a quarter of the full mesh's bytes. */
export function pickOnlyMesh(m: LocMesh): LocMesh {
  return { x: m.x, y: m.y, z: m.z, nx: EMPTY_F, ny: EMPTY_F, nz: EMPTY_F, unlit: EMPTY_I, baked: EMPTY_I, alpha: m.alpha, material: new Int16Array(0), u: EMPTY_F, v: EMPTY_F,
    faces: m.faces, radius: m.radius, lightScale: m.lightScale, corner: EMPTY_I, pickOnly: true };
}

function limited<T, R>(items: readonly T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length); let next = 0;
  return Promise.all(Array.from({ length: Math.min(items.length, n) }, async () => { for (;;) { const i = next++; if (i >= items.length) return; out[i] = await fn(items[i]); } })).then(() => out);
}

/** One model of a loc placement as it is drawn (a placement can draw two: corner walls, double wall decorations). */
interface LocDraw { p: Placement; lt: LocType; level: number; mesh: LocMesh | null; px: number; py: number; pz: number; modelType: number; rotation: number; contour: ContourSpec | null }
/** What a level build yields besides vertices: installed into the scene data (installSide) when the mesh goes on screen. */
export interface LevelSide { deps: LocDep[]; anim: import('../effects/types.ts').AnimLoc[]; pick: import('../pick/types.ts').PickLocRaw[] }
/** Composed inputs of one instanced build; `bed` is the same for the underwater scene. */
export interface DynamicInputs { terrains: [number, Terrain][]; placements?: Placement[]; bed?: DynamicInputs }

/** The locs of one tile of a level, meshed on their own (SceneData.buildTile): opaque triangles first; positions relative to the square's origin. */
export interface TileMesh { data: Uint8Array; opaqueVertices: number; totalVertices: number; wanted: number[]; side: LevelSide; emitters: NonNullable<SquareMesh['emitters']> }
const animLayer = (shape: number) => (shape <= 3 ? 0 : shape <= 8 ? 1 : shape <= 21 ? 2 : 3);

export class SceneData {
  private mapTable?: Promise<ReferenceTable>;
  private terrains = new Map<number, Promise<Terrain | undefined>>();
  private placementsCache = new Map<number, Promise<Placement[]>>();
  private underlays?: Promise<Map<number, Underlay>>;
  private overlays?: Promise<Map<number, Overlay>>;
  private locTypes = new Map<number, Promise<LocType | undefined>>();
  private models = new Map<number, Promise<DecodedModel | undefined>>();
  private locMeshes = new Map<string, LocMesh | null>();
  /** Drawn loc meshes per built map square (key `sx << 8 | sy`) for model-accurate picking (src/pick). */
  readonly pickLocs = new Map<number, import('../pick/types.ts').PickLocRaw[]>();
  /** Effects (W09): locs left out of the baked mesh because src/effects animates them (default loc sequence, or an ObjectAnim override in `animForce`), per built level of a square. `animRev` changes with it. */
  readonly animLocs = new Map<number, import('../effects/types.ts').AnimLoc[]>();
  animRev = 0;
  /** `plane:x:y:layer` of locs forced into the animated path by ObjectAnim (layer: 0 wall, 1 wall decor, 2 scenery, 3 ground decor). */
  readonly animForce = new Set<string>();
  readonly diagnostics: string[] = [];
  /** dynamic (instanced) region: composed terrain / placements of the destination squares, consulted before the cache */
  private dynTerrain = new Map<number, Terrain>();
  private dynPlacements = new Map<number, Placement[]>();
  /** plane whose heights ground queries use (the player's plane: upper floors stand on their own floor) */
  viewPlane = 0;
  /** multi-state locs of every built (square, level) mesh, by `level << 16 | sx << 8 | sy` */
  readonly locDeps = new Map<number, LocDep[]>();
  /** live loc changes per square (`sx << 8 | sy`), key `plane:x:y:class` */
  private live = new Map<number, Map<string, LiveLoc>>();
  private varbitDefs = new Map<number, Promise<{ varp: number; lsb: number; msb: number } | null>>();
  /** build the scenery-shadow coverage map per square (GL "scenery shadows"; the renderer enables it for the high preset) */
  shadows = true;
  /** option 'Ground decoration' (6005): off leaves out floor decorations nobody can interact with (js.a, loc shape 22) */
  groundDecor = true;
  /** sun direction used for the shadow projection (RS axes, the region lighting record's direction; default gba (-50,-60,-50) << 2) */
  shadowLight: [number, number, number] = [-200, -240, -200];

  constructor(readonly cache: SceneCache, readonly options: RegionOptions = {}) {}

  /**
   * HD underwater scene (vr: `cs.c = new js(1, ..)` from `um`/`ul`, built when the toolkit supports it and water detail is high): the river /
   * sea bed below the transparent shader-4 water surface, plus the underwater locs (bridge pillars, sea weed, rocks). Its ground and locs are
   * tinted towards the surface overlay's water colour by depth (sda vertex programs, see `bedTint`). Set by the renderer (high preset).
   */
  underwaterScene = true;
  /** set on the underwater scene: the surface scene it lies under */
  bedOf?: SceneData;
  private bed?: SceneData;
  /** The underwater scene of this (surface) scene, sharing the definition / model caches. */
  bedScene(): SceneData {
    if (!this.bed) {
      const b = new SceneData(this.cache, { ...this.options, keys: undefined });
      b.bedOf = this; b.shadows = false; b.fanOut = this.fanOut;
      b.underlays = this.underlays; b.overlays = this.overlays; b.locTypes = this.locTypes; b.models = this.models; b.locMeshes = this.locMeshes; b.varbitDefs = this.varbitDefs; b.mapTable = this.mapTable;
      this.bed = b;
    }
    return this.bed;
  }
  /** Whether a surface tile or one of its 8 neighbours (plane 0) is HD water (shader 2/4 overlay): only there the bed can be seen. */
  private nearSurfaceWater(x: number, y: number, overlays: Map<number, Overlay>): boolean {
    const m = this.options.materials; if (!m) return false;
    for (let dx = 0; dx <= 0; dx++) for (let dy = 0; dy <= 0; dy++) { // own tile only: the neighbours' bed (colour 0 / Ef 0 = black) showed through gaps of the bank
      const id = this.field('overlays', 0, x + dx, y + dy) - 1; if (id < 0) continue;
      const o = overlays.get(id); if (o && m.isWater(o.textureId)) return true;
    }
    return false;
  }
  /**
   * Underwater parameters of a bed vertex, as the sda vertex programs get them (1/2 for the ground: per-vertex depth = texcoord z,
   * 3/4 for locs: depth below the water plane): the depth below the surface (ours, >= 0) and the surface tile's overlay, whose
   * water colour (op 13), Ef = 8 * qm.b = 32 * op 14 and Og = op 16 (ks -> ev.a -> ka/gd/gp) the shader reads from `waterTable`.
   * Packed into the baked colour: r, g = depth (16 bits), b = overlay id (255: no overlay -> colour 0 / Ef 0, the arrays' defaults:
   * fully tinted black, under the bank).
   */
  private bedTint(tx: number, ty: number, x: number, y: number, z: number): number {
    const s = this.bedOf!;
    const id = s.field('overlays', 0, tx, ty) - 1;
    const depth = Math.min(65535, Math.max(0, Math.round(y - s.planeGroundHeight(0, x, z))));
    return (depth << 8) | (id >= 0 && id < 255 ? id : 255);
  }
  /** Per overlay id (0..254, 255 = none): RGBA8 water colour (row 0) and op 14, op 16 (row 1, r / g); 256 x 2 texels. */
  waterTable?: Uint8Array;
  private buildWaterTable(overlays: Map<number, Overlay>) {
    const t = new Uint8Array(256 * 2 * 4);
    for (const [id, o] of overlays) if (id < 255) { const c = id * 4, d = (256 + id) * 4; t[c] = (o.waterColor >> 16) & 255; t[c + 1] = (o.waterColor >> 8) & 255; t[c + 2] = o.waterColor & 255; t[c + 3] = 255; t[d] = o.waterOpacity & 255; t[d + 1] = o.waterBias & 255; }
    this.waterTable = t;
  }

  private groupFor(prefix: string, sx: number, sy: number) {
    if (!this.mapTable) { const p = this.mapTable = this.cache.table(5); p.catch(() => { if (this.mapTable === p) this.mapTable = undefined; }); }
    return this.mapTable.then(t => t.names.get(nameHash(`${prefix}${sx}_${sy}`)));
  }
  private warmed = new Set<number>();
  /**
   * Fetches the raw map files (terrain and locs) of squares into the persistent store, a few at a time. Loc files are encrypted and their
   * keys arrive with the region packet, so nothing is decoded or kept in memory here.
   */
  warmMapFiles(squares: readonly number[]) {
    if (!this.cache.prefetch) return;
    const list = squares.filter(sq => !this.warmed.has(sq) && (sq >> 8) >= 0 && (sq & 255) >= 0); for (const sq of list) this.warmed.add(sq);
    void limited(list.flatMap(sq => [[sq, 'm'], [sq, 'l']] as const), 4, async ([sq, prefix]) => {
      try { const g = await this.groupFor(prefix, sq >> 8, sq & 255); if (g !== undefined) await this.cache.prefetch!(5, g); } catch { this.warmed.delete(sq); }
    });
  }
  /** In an instanced region only the composed destination squares exist; everything else is void (the client loads nothing but the templates). */
  dynamicMode = false;
  terrain(sx: number, sy: number): Promise<Terrain | undefined> {
    const key = (sx << 8) | sy;
    const dyn = this.dynTerrain.get(key); if (dyn) return Promise.resolve(dyn);
    return this.dynamicMode ? Promise.resolve(undefined) : this.realTerrain(sx, sy);
  }
  /** Terrain straight from the cache (template source squares of an instanced region read this). */
  realTerrain(sx: number, sy: number): Promise<Terrain | undefined> {
    const key = (sx << 8) | sy;
    let p = this.terrains.get(key);
    if (!p) {
      p = (async () => {
        if (sx < 0 || sy < 0 || sx > 255 || sy > 255) return undefined;
        try {
          const g = await this.groupFor(this.bedOf ? 'um' : 'm', sx, sy); if (g === undefined) return undefined;
          const f = await this.cache.files(5, g); const bytes = f.get(0) ?? f.values().next().value;
          return bytes ? time('decodeTerrain', () => (this.bedOf ? decodeUnderwaterTerrain : decodeTerrain)(bytes)) : undefined;
        } catch (e) { this.diagnostics.push(`terrain ${sx}_${sy}: ${(e as Error).message}`); uncache(this.terrains, key); return undefined; } // a square that fails to load is empty for this build, never fatal
      })();
      this.terrains.set(key, p);
    }
    return p;
  }
  /**
   * Loc placements of a square. A square the server sent no key for, or whose key does not decrypt it (the scratch/keyless squares are served
   * as empty or unreadable groups), is an empty square: the original client skips such a landscape and keeps loading the rest of the region.
   */
  placements(sx: number, sy: number): Promise<Placement[]> {
    const key = (sx << 8) | sy;
    const dyn = this.dynPlacements.get(key); if (dyn) return Promise.resolve(dyn);
    return this.dynamicMode ? Promise.resolve([]) : this.realPlacements(sx, sy);
  }
  realPlacements(sx: number, sy: number): Promise<Placement[]> {
    const key = (sx << 8) | sy;
    // A square without a key is read unencrypted (the client decrypts with a zero key = none): the title scenes' centre squares 37_69,
    // 53_57, 53_58 and e.g. Varrock 50_53 / Al Kharid 51_49 are plain `l` files that the key file has no entry for; they used to come out
    // empty (every loc of the first title scene's own square was missing). An unreadable group still yields an empty square.
    const bed = !!this.bedOf; // underwater locs `ul<x>_<y>` are not encrypted (vr: kba.J.b(0, gq.G[n], ..) without a key)
    let p = this.placementsCache.get(key);
    if (!p) {
      p = (async () => {
        try {
          const g = await this.groupFor(bed ? 'ul' : 'l', sx, sy); if (g === undefined) return [];
          const xk = bed ? undefined : this.options.keys?.get(key); this.placementKeys.set(key, xk);
          const f = await this.cache.files(5, g, xk); const bytes = f.get(0) ?? f.values().next().value;
          return bytes ? time('decodePlacements', () => decodePlacements(bytes, sx, sy)) : [];
        } catch (e) { this.diagnostics.push(`locs ${sx}_${sy}: ${(e as Error).message}`); uncache(this.placementsCache, key); return []; }
      })();
      this.placementsCache.set(key, p);
    }
    return p;
  }
  /**
   * Client-side NPC spawns `n<x>_<y>` (lu loads them with the map, og.b spawns them; key = the square's map key, plain without one):
   * 4-byte records, u16 plane << 14 | localX << 7 | localY, u16 npc id. The client spawns an entry only on the current plane and when
   * the NPC type's opcode-119 byte has bit 0 (og: (mb & 1) > 0). Used by the title scenes (Zanaris fairies, Daemonheim's Fremennik).
   */
  async mapNpcs(sx: number, sy: number): Promise<{ id: number; x: number; y: number; plane: number }[]> {
    try {
      const g = await this.groupFor('n', sx, sy); if (g === undefined) return [];
      const f = await this.cache.files(5, g, this.options.keys?.get((sx << 8) | sy)); const b = f.get(0) ?? f.values().next().value; if (!b) return [];
      const out: { id: number; x: number; y: number; plane: number }[] = [];
      for (let i = 0; i + 4 <= b.length; i += 4) { const v = (b[i] << 8) | b[i + 1]; out.push({ id: (b[i + 2] << 8) | b[i + 3], plane: v >> 14, x: sx * 64 + ((v >> 7) & 63), y: sy * 64 + (v & 63) }); }
      return out;
    } catch (e) { this.diagnostics.push(`npcs ${sx}_${sy}: ${(e as Error).message}`); return []; }
  }
  /** Drops everything cached for a square that left the loaded window (terrain, placements, picking data, live loc state). */
  evictSquare(sx: number, sy: number) {
    const key = (sx << 8) | sy;
    this.onEvict?.(sx, sy);
    this.terrains.delete(key); this.placementsCache.delete(key); this.terrainSync.delete(key); this.placementKeys.delete(key);
    this.dynTerrain.delete(key); this.dynPlacements.delete(key); this.live.delete(key);
    for (let level = 0; level < 4; level++) { this.pickLocs.delete((level << 16) | key); this.locDeps.delete((level << 16) | key); if (this.animLocs.delete((level << 16) | key)) this.animRev++; }
  }
  /** Drops every decode cache and per-square output (the owning renderer was disposed). */
  releaseCaches() {
    for (const k of this.cachedSquareKeys()) this.evictSquare(k >> 8, k & 255);
    this.terrains.clear(); this.placementsCache.clear(); this.terrainSync.clear(); this.staticPlacements.clear(); this.locTypes.clear(); this.models.clear(); this.modelSync?.clear(); this.locMeshes.clear();
    this.pickLocs.clear(); this.animLocs.clear(); this.locDeps.clear(); this.live.clear(); this.clearDynamic();
  }
  /** Installs the composed terrain/placements of an instanced destination square (replaces anything cached for it). */
  setDynamicSquare(sx: number, sy: number, terrain: Terrain, placements: Placement[]) {
    const key = (sx << 8) | sy;
    this.dynTerrain.set(key, terrain); this.dynPlacements.set(key, placements); this.terrainSync.set(key, terrain);
  }
  /** A square that no longer has composed content (the underwater scene of a square whose new templates have no `um` file). */
  dropDynamicSquare(sx: number, sy: number) {
    const key = (sx << 8) | sy;
    this.dynTerrain.delete(key); this.dynPlacements.delete(key); this.terrainSync.delete(key);
  }
  clearDynamic() {
    this.dynTerrain.clear(); this.dynPlacements.clear();
    if (this.bed) { this.bed.clearDynamic(); this.bed.dynamicMode = this.dynamicMode; }
  }
  /** Every square the decode caches hold something for. */
  cachedSquareKeys(): number[] { return [...new Set([...this.terrains.keys(), ...this.placementsCache.keys(), ...this.terrainSync.keys(), ...this.dynTerrain.keys()])]; }
  /** Approximate retained size of the decode caches (diagnostics). */
  /** bytes of the typed arrays the loc-mesh cache holds (diagnostics; iterates the cache) */
  locMeshBytes(): number { let n = 0; for (const m of this.locMeshes.values()) if (m) for (const v of Object.values(m)) if (ArrayBuffer.isView(v)) n += v.byteLength; return n; }
  cacheStats() { return { locMeshMB: Math.round(this.locMeshBytes() / 1048576), terrains: this.terrains.size + this.dynTerrain.size, placements: this.placementsCache.size + this.dynPlacements.size, locTypes: this.locTypes.size, models: this.models.size, locMeshes: this.locMeshes.size }; }
  floors() {
    if (!this.underlays) { const p = this.underlays = (async () => { const m = new Map<number, Underlay>(); for (const [id, b] of await this.cache.files(2, 1)) m.set(id, decodeUnderlay(b)); return m; })(); p.catch(() => { if (this.underlays === p) this.underlays = undefined; }); }
    if (!this.overlays) { const p = this.overlays = (async () => { const m = new Map<number, Overlay>(); for (const [id, b] of await this.cache.files(2, 4)) m.set(id, decodeOverlay(b)); return m; })(); p.catch(() => { if (this.overlays === p) this.overlays = undefined; }); }
    return Promise.all([this.underlays, this.overlays]);
  }
  private mapFns?: Promise<Map<number, number>>;
  /** Map-function id -> sprite group (config group 36, opcode 1 = first-listed sprite; 623 vc.r), for minimap icons. */
  mapFunctions(): Promise<Map<number, number>> {
    return this.mapFns ??= (async () => { const m = new Map<number, number>(); for (const [id, b] of await this.cache.files(2, 36)) if (b.length >= 3 && b[0] === 1) m.set(id, (b[1] << 8) | b[2]); return m; })();
  }
  locType(id: number): Promise<LocType | undefined> {
    let p = this.locTypes.get(id);
    if (!p) {
      p = (async () => {
        try { const data = (await this.cache.files(16, id >>> 8)).get(id & 255); return data ? time('decodeLocType', () => decodeLocType(id, data)) : undefined; }
        catch (e) { this.diagnostics.push(`loc ${id}: ${(e as Error).message}`); uncache(this.locTypes, id); return undefined; }
      })();
      this.locTypes.set(id, p);
    }
    return p;
  }
  private varbitDef(id: number) {
    let p = this.varbitDefs.get(id);
    if (!p) {
      p = (async () => {
        try {
          const b = (await this.cache.files(22, id >>> 10)).get(id & 1023); if (!b) return null;
          const r = new SceneReader(b); let d: { varp: number; lsb: number; msb: number } | null = null;
          for (;;) { const op = r.u8(); if (!op) return d; if (op !== 1) return d; d = { varp: r.u16(), lsb: r.u8(), msb: r.u8() }; }
        } catch { return null; }
      })();
      this.varbitDefs.set(id, p);
    }
    return p;
  }
  /** Current value of a varp (0 when unknown). */
  varpValue(id: number): number { return this.options.varp?.(id) ?? 0; }
  /** Current value of a varbit: the server's last varbit packet, else extracted from its varp (the client keeps varbits inside varps). */
  async varbitValue(id: number): Promise<number> {
    const sent = this.options.varbit?.(id); if (sent !== undefined) return sent;
    const d = await this.varbitDef(id); if (!d) return 0;
    const bits = d.msb - d.lsb + 1, v = this.options.varp?.(d.varp) ?? 0;
    return (v >>> d.lsb) & (bits === 32 ? -1 : (1 << bits) - 1);
  }
  /**
   * Resolves multi-state locs against the current var state (varbit if set, else varp; out of range -> last entry, as the client's
   * transform lookup). `deps` receives the variable the chosen state depends on, so the mesh can be refreshed when it changes.
   */
  async resolveLoc(id: number, deps?: { varbit: number; varp: number }[]): Promise<LocType | undefined> {
    let t = await this.locType(id);
    for (let depth = 0; t?.transforms && depth < 8; depth++) {
      let v = -1;
      if (t.transformVarbit !== -1) v = await this.varbitValue(t.transformVarbit); else if (t.transformVarp !== -1) v = this.options.varp?.(t.transformVarp) ?? 0;
      deps?.push({ varbit: t.transformVarbit, varp: t.transformVarp });
      const list = t.transforms;
      const target = v < 0 || v >= list.length - 1 || list[v] === -1 ? list[list.length - 1] : list[v];
      if (target < 0) return undefined;
      t = await this.locType(target);
    }
    return t?.transforms ? undefined : t;
  }
  model(id: number): Promise<DecodedModel | undefined> {
    let p = this.models.get(id);
    if (!p) {
      p = (async () => {
        try { const data = (await this.cache.files(7, id)).get(0); return data ? time('decodeModel', () => decodeModel(data)) : undefined; }
        catch (e) { this.diagnostics.push(`model ${id}: ${(e as Error).message}`); uncache(this.models, id); return undefined; }
      })();
      this.models.set(id, p);
    }
    return p;
  }

  /** Loads every input needed by `buildSquare` for the squares in range (terrain ring of 1 around them). */
  async prefetch(sx0: number, sy0: number, sx1: number, sy1: number) {
    const jobs: Promise<unknown>[] = [this.floors()];
    for (let sx = sx0 - 1; sx <= sx1 + 1; sx++) for (let sy = sy0 - 1; sy <= sy1 + 1; sy++) jobs.push(this.terrain(sx, sy));
    for (let sx = sx0; sx <= sx1; sx++) for (let sy = sy0; sy <= sy1; sy++) jobs.push(this.placements(sx, sy));
    await Promise.all(jobs);
  }

  // ---- terrain accessors (absolute tile coordinates; squares must be prefetched) ---------------------------------
  private sq(x: number, y: number): Terrain | undefined { return this.terrainSync.get(((x >> 6) << 8) | (y >> 6)); }
  readonly terrainSync = new Map<number, Terrain | undefined>();
  async syncTerrain(sx0: number, sy0: number, sx1: number, sy1: number) {
    for (let sx = sx0 - 1; sx <= sx1 + 1; sx++) for (let sy = sy0 - 1; sy <= sy1 + 1; sy++) this.terrainSync.set((sx << 8) | sy, await this.terrain(sx, sy));
  }
  height(plane: number, x: number, y: number): number {
    const t = this.sq(x, y);
    // underwater scene: um heights are depths below the surface ground (a raised pond's bed lies under the pond, not under sea level:
    // Falador park pond surface 240 up, bed 0..80 below it)
    if (this.bedOf) return this.bedOf.height(0, x, y) + (t ? t.heights[tileIndex(0, x & 63, y & 63)] : 0);
    if (t) { const i = tileIndex(plane, x & 63, y & 63); if (t.explicit[i]) return t.explicit[i] === 2 ? generatedHeight(x, y) + t.heights[i] : t.heights[i]; }
    return plane === 0 ? generatedHeight(x, y) : this.height(plane - 1, x, y) - 240;
  }
  private field(arr: 'underlays' | 'overlays' | 'shapes' | 'rotations' | 'settings', plane: number, x: number, y: number): number {
    const t = this.sq(x, y); return t ? t[arr][tileIndex(plane, x & 63, y & 63)] : 0;
  }
  /** Raw terrain fields of one tile (absolute coordinates; the square must have been loaded with syncTerrain). */
  tileInfo(plane: number, x: number, y: number) {
    return { underlay: this.field('underlays', plane, x, y), overlay: this.field('overlays', plane, x, y), shape: this.field('shapes', plane, x, y), rotation: this.field('rotations', plane, x, y), settings: this.field('settings', plane, x, y) };
  }
  environment(sx: number, sy: number): RegionEnvironment { return this.terrainSync.get((sx << 8) | sy)?.env ?? DEFAULT_ENV; }
  /**
   * Bilinear ground height in scene units at a fractional world position (1 tile = 128 units) for `viewPlane` (the player's floor). Client
   * tda.a: the flag of the tile the point is on picks ONE heightmap (the plane above on a bridge deck) and all four corners come from it. The
   * neighbours' flags do not matter: blending per corner sinks everything on the outer row of a deck towards the river bed.
   * `tileX, tileY` name the tile when the point is one of its edges / corners (tile outlines); the default is the tile containing the point.
   */
  groundHeight(worldX: number, worldZ: number, tileX = Math.floor(worldX / TILE), tileY = Math.floor(worldZ / TILE)): number {
    return this.surfaceHeight(this.surfacePlane(tileX, tileY), worldX, worldZ);
  }
  /** The heightmap entities on a tile of `viewPlane` stand on: the plane above under a plane-1 bridge flag (client tda.a, kga: k.w). */
  surfacePlane(x: number, y: number): number { const vp = this.viewPlane; return vp < 3 && this.bridged(x, y) ? vp + 1 : vp; }
  /** Bilinear height of one plane's heightmap, whatever the bridge flags say (client i.a). */
  surfaceHeight(plane: number, worldX: number, worldZ: number): number {
    const tx = Math.floor(worldX / TILE), ty = Math.floor(worldZ / TILE), fx = worldX - tx * TILE, fy = worldZ - ty * TILE;
    const h = (x: number, y: number) => this.height(plane, x, y);
    return ((h(tx, ty) * (TILE - fx) + h(tx + 1, ty) * fx) * (TILE - fy) + (h(tx, ty + 1) * (TILE - fx) + h(tx + 1, ty + 1) * fx) * fy) / (TILE * TILE);
  }
  bridged(x: number, y: number): boolean { return (this.field('settings', 1, x, y) & 2) !== 0; }
  /** Raw terrain flag byte of a tile (1 blocked, 2 bridge (plane 1), 4 roof-removal region, 8 render at level 0, 0x10 no shadow). */
  tileFlags(plane: number, x: number, y: number): number { return this.field('settings', plane, x, y); }
  /** True when the square has terrain loaded (windowed squares only). */
  hasTerrain(x: number, y: number): boolean { return this.sq(x, y) !== undefined; }
  /** Render level of a tile / loc of `plane` (client dda.b): flag 8 = ground level, a plane over a bridge deck sits one level lower. */
  levelOf(plane: number, x: number, y: number): number {
    if (plane > 0 && (this.tileFlags(plane, x, y) & 8)) return 0;
    if (plane > 0 && (this.tileFlags(1, x, y) & 2)) return plane - 1;
    return plane;
  }

  // ---- live loc state (ObjectAdd / ObjectRemove) ---------------------------------------------------------------
  /** Map plane a server loc change applies to: over a bridge the server's plane is one below the map's (locs under the deck are never replaced). */
  mapPlane(plane: number, x: number, y: number): number { return plane < 3 && this.bridged(x, y) ? plane + 1 : plane; }
  /** Signature of the live loc overrides of a square; changes whenever a rebuild would produce a different loc set. */
  liveSignature(sx: number, sy: number): string {
    const m = this.live.get((sx << 8) | sy); if (!m) return '';
    return [...m.entries()].map(([k, v]) => `${k}=${v.removed ? 'x' : `${v.id}.${v.shape}.${v.rotation}`}`).sort().join('|');
  }
  /**
   * Applies a server loc change. Returns the squares whose meshes may differ now (empty when it only restates the static loc).
   * An add replaces the static/live loc of the same class on the tile; a remove hides it; an add equal to the static loc clears the override.
   */
  setLive(o: LiveLoc): number[] {
    const sq = ((o.x >> 6) << 8) | (o.y >> 6), cls = locClass(o.shape), key = `${o.plane}:${o.x}:${o.y}:${cls}`;
    const before = this.liveSignature(o.x >> 6, o.y >> 6);
    let m = this.live.get(sq); if (!m) this.live.set(sq, m = new Map());
    const stat = this.staticAt(sq, this.mapPlane(o.plane, o.x, o.y), o.x, o.y, cls);
    if (!o.removed && stat && stat.id === o.id && stat.shape === o.shape && stat.rotation === o.rotation) m.delete(key);
    else m.set(key, { ...o });
    if (!m.size) this.live.delete(sq);
    return before === this.liveSignature(o.x >> 6, o.y >> 6) ? [] : [sq];
  }
  /** Drops all live loc changes inside a zone (ZoneClear restores the static map). `tiles` receives the tiles that had one. */
  clearLiveZone(x0: number, y0: number, plane: number, tiles?: { x: number; y: number; plane: number }[]): number[] {
    const hit = new Set<number>();
    for (const [sq, m] of this.live) for (const [k, v] of [...m]) if (v.plane === plane && v.x >= x0 && v.x < x0 + 8 && v.y >= y0 && v.y < y0 + 8) { m.delete(k); hit.add(sq); tiles?.push(v); }
    for (const sq of hit) if (!this.live.get(sq)?.size) this.live.delete(sq);
    return [...hit];
  }
  private staticPlacements = new Map<number, Placement[]>();
  private staticAt(sq: number, plane: number, x: number, y: number, cls: number): Placement | undefined {
    const list = this.staticPlacements.get(sq); if (!list) return undefined;
    return list.find(p => p.plane === plane && p.x === x && p.y === y && locClass(p.shape) === cls);
  }
  /** Static placements with the live overrides applied (what a build of the square draws). */
  async effectivePlacements(sx: number, sy: number): Promise<Placement[]> {
    const key = (sx << 8) | sy, base = await this.placements(sx, sy);
    this.staticPlacements.set(key, base);
    const m = this.live.get(key); if (!m) return base;
    const out = base.filter(p => !m.has(`${this.bridged(p.x, p.y) ? p.plane - 1 : p.plane}:${p.x}:${p.y}:${locClass(p.shape)}`));
    for (const v of m.values()) if (!v.removed && v.id >= 0) out.push({ id: v.id, x: v.x, y: v.y, plane: this.mapPlane(v.plane, v.x, v.y), shape: v.shape, rotation: v.rotation });
    return out;
  }
  /**
   * Multi-state locs affected by a variable change, as the squares (key `sx << 8 | sy`) that must be rebuilt. `varp` changes also reach
   * varbit-driven locs when the varbit lives in that varp and the server did not send the varbit itself. `tiles` receives the locs' tiles.
   */
  async varChanged(kind: 'varp' | 'varbit', id: number, tiles?: { x: number; y: number; plane: number }[]): Promise<number[]> {
    const out = new Set<number>();
    for (const [mk, list] of this.locDeps) for (const d of list) {
      let hit = kind === 'varbit' ? d.varbit === id : d.varp === id && d.varbit === -1;
      if (!hit && kind === 'varp' && d.varbit !== -1) { const def = await this.varbitDef(d.varbit); hit = def?.varp === id; }
      if (!hit) continue;
      const now = (await this.resolveLoc(d.base))?.id ?? -1;
      if (now !== d.resolved) { out.add(mk & 0xffff); tiles?.push(d); }
    }
    return [...out];
  }

  // ---- locs of a level ------------------------------------------------------------------------------------------
  /** Resolves the locs of a level to their current types (`lt`; `base` = the placed type), in the deterministic draw order; `deps` receives the variables they depend on. */
  private async resolveLocs(placements: readonly Placement[], deps: LocDep[]): Promise<{ p: Placement; lt: LocType; base: LocType }[]> {
    const out: { p: Placement; lt: LocType; base: LocType }[] = [];
    await limited(placements, 8, async p => {
      const chain: { varbit: number; varp: number }[] = [];
      const lt = await this.resolveLoc(p.id, chain);
      // A state that shows nothing is tracked too, or the loc could never appear when its variable changes.
      for (const c of chain) deps.push({ x: p.x, y: p.y, plane: p.plane, base: p.id, resolved: lt?.id ?? -1, varbit: c.varbit, varp: c.varp });
      if (!lt) return;
      out.push({ p, lt, base: (await this.locType(p.id))! });
    });
    return out.sort((a, b) => a.p.y - b.p.y || a.p.x - b.p.x || a.p.shape - b.p.shape || a.p.id - b.p.id);
  }
  /**
   * The placed models of one loc (`wall`: the placed type of the wall on its tile, wall decorations are displaced by it); drawn at mesh level
   * `level`, on its own plane's heights. The footprint is the one of the placed type `base`, never of the state shown: js.a fixes centre and
   * height of a multi-state loc from the placed definition once, lq only swaps the model (farming patches are 3x3 with states declared 1x1 / 2x2).
   */
  private locDraws(p: Placement, lt: LocType, base: LocType, level: number, wall: LocType | undefined): LocDraw[] {
    const draw: LocDraw[] = [];
    let sizeX = base.sizeX, sizeY = base.sizeY;
    if (p.rotation === 1 || p.rotation === 3) { sizeX = base.sizeY; sizeY = base.sizeX; }
    const sX = (sizeX >> 1) + p.x, eX = ((sizeX + 1) >> 1) + p.x, sY = (sizeY >> 1) + p.y, eY = p.y + ((sizeY + 1) >> 1);
    const hp = p.plane;
    const centerHeight = (this.height(hp, eX, eY) + this.height(hp, sX, eY) + this.height(hp, sX, sY) + this.height(hp, eX, sY)) >> 2;
    const tileCx = p.x * TILE + 64, tileCz = p.y * TILE + 64;
    const shape = p.shape, rot = p.rotation;
    const add = (modelType: number, rotation: number, px: number, pz: number) => {
      const mesh = time('mesh.locMesh', () => this.locMesh(lt, modelType, rotation));
      draw.push({ p, lt, level, mesh, px, pz, py: centerHeight, modelType, rotation, contour: contourSpec(lt, this.contourHeights(hp), px, centerHeight, pz) });
    };
    if (shape === 22) { if ((this.bedOf ?? this).groundDecor || base.lowClip || base.keepsDecoration || isInteractive(base)) add(22, rot, tileCx, tileCz); }
    else if (shape === 10 || shape === 11) {
      add(10, shape === 10 ? rot : rot + 4, p.x * TILE + sizeX * 64, p.y * TILE + sizeY * 64);
    } else if (shape >= 12) add(shape, rot, tileCx, tileCz);
    else if (shape === 0) {
      add(0, rot, tileCx, tileCz);
    } else if (shape === 1 || shape === 3) {
      add(shape, rot, tileCx, tileCz);
    } else if (shape === 2) { add(2, rot + 4, tileCx, tileCz); add(2, (rot + 1) & 3, tileCx, tileCz); }
    else if (shape === 9) add(9, rot, tileCx, tileCz);
    else if (shape === 4) add(4, rot, tileCx, tileCz);
    else if (shape >= 5 && shape <= 8) {
      const disp = wall ? wall.decorDisplacement : 16;
      const dX = [1, 0, -1, 0], dY = [0, -1, 0, 1], gX = [1, -1, -1, 1], gY = [-1, -1, 1, 1];
      if (shape === 5) add(4, rot, tileCx + disp * dX[rot], tileCz + disp * dY[rot]);
      else if (shape === 6) add(4, rot + 4, tileCx + (disp >> 1) * gX[rot], tileCz + (disp >> 1) * gY[rot]);
      else if (shape === 7) add(4, ((rot + 2) & 3) + 4, tileCx, tileCz);
      else { add(4, rot + 4, tileCx + (disp >> 1) * gX[rot], tileCz + (disp >> 1) * gY[rot]); add(4, ((rot + 2) & 3) + 4, tileCx + (disp >> 1) * gX[rot], tileCz + (disp >> 1) * gY[rot]); }
    }
    return draw;
  }
  /** Left out of the baked meshes: src/effects draws it (a default sequence, or an ObjectAnim on it). */
  private animated(d: LocDraw): boolean { return d.lt.seqId >= 0 || this.animForce.has(`${d.p.plane}:${d.p.x}:${d.p.y}:${animLayer(d.p.shape)}`); }
  private animLoc(d: LocDraw): import('../effects/types.ts').AnimLoc { return { p: d.p, lt: d.lt, modelType: d.modelType, rotation: d.rotation, px: d.px, py: d.py, pz: d.pz, contour: d.contour, level: d.level }; }
  private locEmitters(d: LocDraw): NonNullable<SquareMesh['emitters']> {
    return (d.mesh?.emitters ?? []).map(e => ({ type: e.type, tile: (d.p.x << 14) | d.p.y, tri: e.tri.map((v, i) => v + (i % 3 === 0 ? d.px : i % 3 === 1 ? d.py : d.pz)) }));
  }
  private pickEntries(draw: readonly LocDraw[]): LevelSide['pick'] {
    return draw.filter(d => d.mesh).map(d => ({ p: d.p, mesh: d.mesh!, px: d.px, py: d.py, pz: d.pz, contour: d.contour, level: d.level, ...(d.lt.castsShadow ? { shadow: true } : {}) }));
  }
  /** Installs the side outputs of a level build (key: `level << 16 | sx << 8 | sy`): the loc deps, animated locs and picking entries of what is drawn. */
  installSide(key: number, s: LevelSide) {
    this.locDeps.set(key, s.deps); this.pickLocs.set(key, s.pick);
    if (s.anim.length) this.animLocs.set(key, s.anim); else if (!this.animLocs.delete(key)) return;
    this.animRev++;
  }
  /** Replaces the part of a level's side outputs that belongs to the locs of tile (x, y); returns the picking entries it replaced. */
  replaceTileSide(key: number, x: number, y: number, s: LevelSide): LevelSide['pick'] {
    const pick = this.pickLocs.get(key) ?? [], here = (p: Placement) => p.x === x && p.y === y, old = pick.filter(l => here(l.p));
    this.pickLocs.set(key, [...pick.filter(l => !here(l.p)), ...s.pick]);
    this.locDeps.set(key, [...(this.locDeps.get(key) ?? []).filter(d => d.x !== x || d.y !== y), ...s.deps]);
    const anim = this.animLocs.get(key) ?? [], rest = anim.filter(a => a.bed || !here(a.p));
    if (rest.length !== anim.length || s.anim.length) { if (rest.length + s.anim.length) this.animLocs.set(key, [...rest, ...s.anim]); else this.animLocs.delete(key); this.animRev++; }
    return old;
  }
  /** Set by src/effects: resolves once these animated locs can be drawn from the first frame after they are installed. */
  prepareAnimated?: (list: LevelSide['anim']) => Promise<void>;
  /**
   * Meshes every loc that stands on tile (x, y) and belongs to render level `level`, as the current live and variable state has it: exactly the
   * vertices buildSquare writes for them. A changed loc is drawn from this at once while its whole level is meshed again (SceneRenderer.patchTile).
   * The ground does not depend on live locs (locOcclusion), so nothing else of the level changes except the scenery shadows.
   */
  async buildTile(level: number, x: number, y: number): Promise<TileMesh> {
    const sx = x >> 6, sy = y >> 6, live = this.live.get((sx << 8) | sy), deps: LocDep[] = [];
    const base = (await this.placements(sx, sy)).filter(p => p.x === x && p.y === y && !live?.has(`${p.plane}:${x}:${y}:${locClass(p.shape)}`));
    if (live) for (const v of live.values()) if (v.x === x && v.y === y && !v.removed && v.id >= 0) base.push({ id: v.id, x, y, plane: v.plane, shape: v.shape, rotation: v.rotation });
    const placements = base.filter(p => this.visibleOnPlane(p, level));
    await this.warmModels(sx, sy, level, placements);
    const locs = await this.resolveLocs(placements, deps);
    let wall: LocType | undefined; for (const q of locs) if (q.p.shape <= 3) wall = q.base;
    const draw = locs.flatMap(q => this.locDraws(q.p, q.lt, q.base, level, wall));
    const opaque = new VertexWriter(), alpha = new VertexWriter(), emit = this.emitter(sx * 64, sy * 64, { minY: 0, maxY: 0 });
    const anim: LevelSide['anim'] = [], emitters: TileMesh['emitters'] = [];
    for (const d of draw) {
      if (!d.mesh) continue;
      if (this.animated(d)) { anim.push(this.animLoc(d)); continue; }
      emitters.push(...this.locEmitters(d));
      this.emitLoc(d.mesh, d.px, d.py, d.pz, d.contour, opaque, alpha, emit, d.modelType === 22 ? FLAG_DECAL : 0);
    }
    const o = opaque.finish(), a = alpha.finish(), data = new Uint8Array(o.length + a.length); data.set(o); data.set(a, o.length);
    const u16 = new Uint16Array(data.buffer), wanted = new Set<number>(); for (let i = 16; i < u16.length; i += VERTEX_STRIDE / 2) if (u16[i]) wanted.add(u16[i] - 1);
    return { data, opaqueVertices: opaque.count, totalVertices: opaque.count + alpha.count, wanted: [...wanted], side: { deps, anim, pick: this.pickEntries(draw) }, emitters };
  }
  /** Writes scene-space vertices (RS axes) into a square's buffer (GL axes, relative to its origin tile) and tracks its height range. */
  private emitter(ox: number, oy: number, mesh: { minY: number; maxY: number }) {
    const originX = ox * TILE, originZ = oy * TILE;
    return (w: VertexWriter, x: number, y: number, z: number, nx: number, ny: number, nz: number, unlit: number, baked: number, a: number, occ: number, u: number, v: number, mat: number, flags: number, lightScale = 1) => {
      if (this.bedOf) { baked = this.bedTint(ox + (w.tag & 63), oy + (w.tag >> 6), x, y, z); a = 255; flags |= FLAG_UNDERWATER; }
      const gy = -y;
      if (gy < mesh.minY) mesh.minY = gy; if (gy > mesh.maxY) mesh.maxY = gy;
      w.vertex(x - originX, gy, -(z - originZ), nx, -ny, -nz, unlit, baked, a, occ, u, v, mat, flags, lightScale);
    };
  }

  // ---- square build --------------------------------------------------------------------------------------------
  /**
   * Meshes one render level of a map square (level = plane 0..3 after bridge / "ground level" flag adjustments, see levelOf): the tiles and
   * locs that belong to that level, each triangle tagged with its tile for roof removal. Level 0 also carries the scenery-shadow coverage.
   * `side`: receives the side outputs instead of the scene data (the caller installs them when the mesh goes on screen).
   */
  async buildSquare(sx: number, sy: number, plane = 0, into?: { opaque: VertexWriter; alpha: VertexWriter; mesh: { minY: number; maxY: number } }, side?: Partial<LevelSide>): Promise<SquareMesh> {
    const ox = sx * 64, oy = sy * 64;
    const [underlays, overlays] = await this.floors();
    const placements = (await this.effectivePlacements(sx, sy)).filter(p => this.visibleOnPlane(p, plane));
    await this.warmModels(sx, sy, plane, placements);
    // neighbouring squares' loc placements also spill into this square only for large objects; ignored (objects are
    // drawn by the square that owns their origin tile).
    const opaque = into?.opaque ?? new VertexWriter(true), alpha = into?.alpha ?? new VertexWriter(true); // pooled stores (mesh.ts), released below
    const mesh = into?.mesh ?? { minY: 1e9, maxY: -1e9 };
    // the underwater scene of this square goes first into the same buffers (opaque, drawn before the transparent water surface)
    let bedAnimated: import('../effects/types.ts').AnimLoc[] = [];
    if (plane === 0 && !this.bedOf && this.underwaterScene && this.options.materials) {
      const bed = this.bedScene();
      if (!this.waterTable) this.buildWaterTable(overlays);
      try {
        await bed.prefetch(sx, sy, sx, sy); await bed.syncTerrain(sx, sy, sx, sy);
        await bed.buildSquare(sx, sy, 0, { opaque, alpha, mesh });
        bedAnimated = (bed.animLocs.get(sx << 8 | sy) ?? []).map(a => ({ ...a, bed: true }));
      } catch (e) { this.diagnostics.push(`underwater ${sx}_${sy}: ${(e as Error).message}`); }
    }
    const pal = hslPalette(0.8), palUnlit = hslPalette(UNLIT_BRIGHTNESS);
    const materials = this.options.materials;

    // --- loc occlusion + loc meshes
    const getOcc = this.bedOf ? () => 0 : await this.locOcclusion(sx, sy, plane); // the bed's colours come from bedTint

    const deps: LocDep[] = [], prepared = await this.resolveLocs(placements, deps);
    const wallsAt = new Map<number, LocType>();
    for (const q of prepared) if (q.p.shape <= 3) wallsAt.set((q.p.x << 16) | q.p.y, q.base);
    const draw: LocDraw[] = [];
    const footprints: number[] = []; // multi-tile objects (js.a adds shapes 9..11 with their size): roof removal hides them whole
    for (const q of prepared) {
      if (q.p.shape < 9 || q.p.shape > 11) continue;
      const turned = (q.p.rotation & 1) === 1, w = turned ? q.base.sizeY : q.base.sizeX, h = turned ? q.base.sizeX : q.base.sizeY;
      if (w > 1 || h > 1) footprints.push(q.p.x - ox, q.p.y - oy, q.p.x - ox + w - 1, q.p.y - oy + h - 1);
    }
    for (const q of prepared) { await slice(); draw.push(...this.locDraws(q.p, q.lt, q.base, plane, wallsAt.get((q.p.x << 16) | q.p.y))); }

    // --- terrain
    const emit = this.emitter(ox, oy, mesh);

    // blended underlay colours for tiles ox-1..ox+65
    const NB = 68, bx0 = ox - 2, by0 = oy - 2;
    const under = new Uint8Array(NB * NB);
    const ubx = (x: number, y: number) => (x - bx0) * NB + (y - by0);
    // underlay ids needed for window [bx0-BLEND, ...]
    const ID = NB + 2 * BLEND, ix0 = bx0 - BLEND, iy0 = by0 - BLEND;
    void under; void ubx;
    const blendFor = (underlayPlane: number) => {
      const idsP = new Uint8Array(ID * ID);
      for (let x = 0; x < ID; x++) for (let y = 0; y < ID; y++) idsP[x * ID + y] = this.field('underlays', underlayPlane, ix0 + x, iy0 + y);
      const out = new Int32Array(NB * NB).fill(-1);
      for (let x = 0; x < NB; x++) for (let y = 0; y < NB; y++) {
        const id = idsP[(x + BLEND) * ID + (y + BLEND)]; if (!id) continue;
        let h = 0, s = 0, l = 0, m = 0, n = 0;
        for (let i = x + BLEND - 4; i <= x + BLEND + 5; i++) for (let j = y + BLEND - 4; j <= y + BLEND + 5; j++) {
          const u = idsP[i * ID + j]; if (!u) continue;
          const d = underlays.get(u - 1); if (!d) continue;
          h += d.hue; s += d.saturation; l += d.lightness; m += d.hueMultiplier; n++;
        }
        if (n) out[x * NB + y] = packHsl(((h * 256) / m) | 0, (s / n) | 0, (l / n) | 0);
      }
      return out;
    };

    const tileLight = (hp: number, x: number, y: number): number => {
      const hx = this.height(hp, x + 1, y) - this.height(hp, x - 1, y), hz = this.height(hp, x, y + 1) - this.height(hp, x, y - 1);
      const len = Math.sqrt(hz * hz + hx * hx + 65536) | 0;
      const nx = ((hx << 8) / len) | 0, ny = (65536 / len) | 0, nz = ((hz << 8) / len) | 0;
      const lightIntensity = ((Math.sqrt(50 * 50 + 10 * 10 + 50 * 50) | 0) * 768) >> 8;
      return ((nx * -50 + ny * -10 + nz * -50) / lightIntensity + 96) | 0;
    };

    // tiles of this level: its own plane, the bridge deck / ground-level (flag 8) tiles of the planes above for level 0
    const blends = new Map<number, Int32Array>();
    const blendOf = (p: number) => { let b = blends.get(p); if (!b) blends.set(p, b = blendFor(p)); return b; };
    // sm.BA shares ground vertices between tiles, so the 1-tile ring around the square takes part in the layer assignment (not drawn here)
    const ground: GroundTri[] = [];
    for (let x = ox - 1; x <= ox + 64; x++) for (let y = oy - 1; y <= oy + 64; y++) {
      if (y === oy - 1) await slice();
      const inside = x >= ox && x < ox + 64 && y >= oy && y < oy + 64;
      opaque.tag = alpha.tag = (x & 63) | ((y & 63) << 6);
      if (this.bedOf) { if (this.bedOf.nearSurfaceWater(x, y, overlays)) time('mesh.tile', () => this.emitTile(x, y, 0, blendOf(0), NB, bx0, by0, underlays, overlays, opaque, alpha, pal, palUnlit, getOcc, tileLight, ground, inside, materials)); continue; }
      for (let tp = plane; tp <= 3; tp++) {
        if (this.levelOf(tp, x, y) !== plane) continue;
        if (tp > 0 && !this.field('underlays', tp, x, y) && !this.field('overlays', tp, x, y)) continue;
        time('mesh.tile', () => this.emitTile(x, y, tp, blendOf(tp), NB, bx0, by0, underlays, overlays, opaque, alpha, pal, palUnlit, getOcc, tileLight, ground, inside, materials));
      }
    }
    await slice();
    time('mesh.groundLayers', () => this.emitGround(ground, ox, oy, emit));

    // --- locs
    const particleEmitters: { type: number; tri: number[]; tile?: number }[] = [];
    const animated: import('../effects/types.ts').AnimLoc[] = [...bedAnimated];
    for (const d of draw) {
      if (!d.mesh) continue;
      await slice();
      if (this.animated(d)) { animated.push(this.animLoc(d)); continue; }
      particleEmitters.push(...this.locEmitters(d));
      opaque.tag = alpha.tag = (d.p.x & 63) | ((d.p.y & 63) << 6) | (this.bedOf ? 0 : TAG_LOC);
      time('mesh.emitLoc', () => this.emitLoc(d.mesh!, d.px, d.py, d.pz, d.contour, opaque, alpha, emit, d.modelType === 22 ? FLAG_DECAL : 0));
    }
    const sides: LevelSide = { deps, anim: animated, pick: this.pickEntries(draw) };
    if (side) Object.assign(side, sides); else this.installSide((plane << 16) | (sx << 8) | sy, sides);

    // --- scenery shadows (GL toolkit only; plane 0 ground, ks.a: flag 0x10 for plane 0): silhouettes of shadow-casting locs
    let shadow: Uint8Array | undefined, shadowLight: [number, number, number] | undefined;
    if (into) return undefined as unknown as SquareMesh; // underwater scene: written into the surface square's buffers
    if (plane === 0 && this.shadows) {
      shadow = new Uint8Array(SHADOW_SIZE * SHADOW_SIZE);
      shadowLight = [...this.shadowLight];
      for (const d of draw) {
        await slice();
        if (d.mesh && d.lt.castsShadow) time('mesh.shadow', () => shadeLoc(shadow!, d as LocDraw & { mesh: LocMesh }, sx, sy, shadowLight!, 1));
      }
    }
    const o = opaque.finish(), a = alpha.finish();
    const data = new Uint8Array(takeVertexBuffer(o.length + a.length), 0, o.length + a.length); data.set(o); data.set(a, o.length); // recycled by the renderer's upload
    const tags = new Uint16Array(opaque.count + alpha.count); tags.set(opaque.tags(), 0); tags.set(alpha.tags(), opaque.count);
    const opaqueCount = opaque.count, alphaCount = alpha.count;
    opaque.release(); alpha.release();
    return { sx, sy, plane, originX: ox, originY: oy, data, opaqueVertices: opaqueCount, totalVertices: opaqueCount + alphaCount, minY: mesh.minY, maxY: mesh.maxY, diagnostics: this.diagnostics.slice(-20), shadow, shadowLight, tags, ...(footprints.length ? { footprints: Uint8Array.from(footprints) } : {}), ...(particleEmitters.length ? { emitters: particleEmitters } : {}) };
  }

  /** squares whose locs may be read as neighbours (the streamer's window); undefined: only those already read */
  window?: ReadonlySet<number>;
  /** worker builds: the border occluders the main thread read (the worker has no keys of the neighbours) */
  borderInput?: Placement[];
  /** Static locs of the 8 neighbours that can darken ground vertices of square (sx, sy); see locOcclusion. */
  async borderOccluders(sx: number, sy: number): Promise<Placement[]> {
    const ox = sx * 64, oy = sy * 64, jobs: Promise<Placement[]>[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const k = ((sx + dx) << 8) | (sy + dy); if (!dx && !dy) continue;
      if (this.window ? this.window.has(k) : this.placementsCache.has(k) || this.dynPlacements.has(k)) jobs.push(this.placements(sx + dx, sy + dy));
    }
    return (await Promise.all(jobs)).flat().filter(p => occludes(p.shape) && p.x >= ox - OCCLUDER_REACH && p.x <= ox + 65 && p.y >= oy - OCCLUDER_REACH && p.y <= oy + 65);
  }
  /**
   * Ground occlusion by locs (js.a -> sm.a(x, y, v), the maximum per corner): walls 50, scenery radius / 4 up to 30, or 15 when it is animated or
   * multi-state. The original fills one grid for the whole scene from the map's own locs before it lights the ground (sm.BA), so locs of the
   * neighbouring squares count (without them the ground colour jumps along the square's edge) and later loc changes do not.
   */
  private async locOcclusion(sx: number, sy: number, plane: number): Promise<(x: number, y: number) => number> {
    const N = 67, x0 = sx * 64 - 1, y0 = sy * 64 - 1, grid = new Uint8Array(N * N); // the blur reads one corner beyond the square's 65 x 65
    const inside = (x: number, y: number) => x >= x0 && x < x0 + N && y >= y0 && y < y0 + N;
    const set = (x: number, y: number, v: number) => { if (inside(x, y)) { const i = (x - x0) * N + y - y0; if (v > grid[i]) grid[i] = v; } };
    const list = [...(await this.placements(sx, sy)).filter(p => occludes(p.shape)), ...(this.borderInput ?? await this.borderOccluders(sx, sy))].filter(p => this.visibleOnPlane(p, plane));
    const types = new Map<number, LocType | undefined>();
    await limited([...new Set(list.map(p => p.id))], this.fanOut, async id => { types.set(id, await this.locType(id)); });
    const hits: { p: Placement; lt: LocType; w: number; h: number }[] = [];
    for (const p of list) {
      const lt = types.get(p.id); if (!lt?.clipped) continue;
      const turned = (p.rotation & 1) === 1, w = turned ? lt.sizeY : lt.sizeX, h = turned ? lt.sizeX : lt.sizeY;
      if (p.x + Math.max(w, 1) >= x0 && p.y + Math.max(h, 1) >= y0) hits.push({ p, lt, w, h });
    }
    const still = (lt: LocType) => !lt.transforms && lt.seqId < 0;
    await this.warmModels(sx, sy, plane, hits.filter(o => o.p.shape >= 10 && still(o.lt)).map(o => o.p));
    for (const { p, lt, w, h } of hits) {
      const r = p.rotation, { x, y } = p;
      if (p.shape >= 10) {
        const m = still(lt) ? this.locMesh(lt, 10, p.shape === 10 ? r : r + 4) : null, v = m ? Math.min(30, (m.radius / 4) | 0) : 15;
        for (let i = x; i <= x + w; i++) for (let j = y; j <= y + h; j++) set(i, j, v);
      } else if (p.shape === 0) {
        if (r === 0) { set(x, y, 50); set(x, y + 1, 50); } else if (r === 1) { set(x, y + 1, 50); set(x + 1, y + 1, 50); }
        else if (r === 2) { set(x + 1, y, 50); set(x + 1, y + 1, 50); } else { set(x, y, 50); set(x + 1, y, 50); }
      } else if (r === 0) set(x, y + 1, 50); else if (r === 1) set(x + 1, y + 1, 50); else if (r === 2) set(x + 1, y, 50); else set(x, y, 50);
    }
    return (x, y) => (inside(x, y) ? grid[(x - x0) * N + y - y0] : 0);
  }

  private visibleOnPlane(p: Placement, plane: number): boolean { return this.levelOf(p.plane, p.x, p.y) === plane; }

  /**
   * sm.BA / ut (623-cfr): the GL ground's material layers. Every ground vertex at the same position with the same colour is ONE vertex
   * of the whole scene (all 13 tile points lie on the 128-unit grid sm.R), and it belongs to the smallest (scale, texture) key among the
   * tiles that emit it. Each key is one ut layer with its own per-vertex alpha byte, 255 where the vertex belongs to the layer or where the
   * layer is the base (smallest key) of any triangle using the vertex, else 0. A triangle is drawn by the layers of its three vertices in key
   * order (GL blending SRC_ALPHA), so it carries up to three materials: base opaque, then two blended ones.
   */
  private emitGround(tris: GroundTri[], ox: number, oy: number, emit: (...a: any[]) => void) {
    const ids = new Map<number, number>(), vkey: number[] = [];
    const idOf = (tp: number, g: GroundVertex) => {
      const k = ((tp * 16384 + (g.X - ox * TILE + 256)) * 16384 + (g.Z - oy * TILE + 256)) * 131072 + ((g.hsl + 2) & 0x1ffff);
      let id = ids.get(k);
      if (id === undefined) { ids.set(k, id = vkey.length); vkey.push(g.key); }
      else if (g.hsl !== -1 && g.key < vkey[id]) vkey[id] = g.key; // sm.BA: an existing vertex takes the smaller key (unless the colour is -1)
      return id;
    };
    for (const t of tris) if (!t.water) for (const g of t.v) g.id = idOf(t.tp, g);
    // per-vertex alpha marks of each layer: own layer + the base layer of every triangle using the vertex
    const marks = new Map<number, number[]>();
    const mark = (id: number, k: number) => { const m = marks.get(id); if (!m) marks.set(id, [k]); else if (!m.includes(k)) m.push(k); };
    for (let id = 0; id < vkey.length; id++) mark(id, vkey[id]);
    for (const t of tris) if (!t.water) { const b = Math.min(vkey[t.v[0].id], vkey[t.v[1].id], vkey[t.v[2].id]); for (const g of t.v) mark(g.id, b); }
    const texOf = (k: number) => (k < 0 ? -1 : k % 4096), scaleOf = (k: number) => (k < 0 ? 128 : Math.min(1023, Math.max(1, Math.floor(k / 4096))));
    for (const t of tris) {
      if (!t.emit) continue;
      this.tileStats.triangles++;
      const keys = t.water ? [t.v[0].key] : [...new Set(t.v.map(g => vkey[g.id]))].sort((a, b) => a - b);
      if (keys.length > 2) this.tileStats.threeMaterial++;
      const [k1, k2, k3] = keys;
      const m1 = texOf(k1) + 1, m2 = k2 === undefined ? 0 : texOf(k2) + 1, m3 = k3 === undefined ? 0 : texOf(k3) + 1;
      let flags = t.flags | FLAG_GROUND | (m2 << FLAG_BLEND_SHIFT);
      if (!m1 && !m2 && !m3) flags &= ~FLAG_FLOOR_NORM;
      const u = packGroundWord(scaleOf(k1), k2 === undefined ? 128 : scaleOf(k2)), v = packGroundWord(k3 === undefined ? 128 : scaleOf(k3), m3);
      t.w.tag = t.tag;
      for (const g of t.v) {
        const m = t.water ? undefined : marks.get(g.id)!;
        const w2 = m && k2 !== undefined && m.includes(k2) ? 255 : 0, w3 = m && k3 !== undefined && m.includes(k3) ? 1 : 0;
        emit(t.w, g.X, g.Y, g.Z, g.nx, g.ny, g.nz, g.unlit, g.baked, g.a, w2, u, v, m1, flags, w3);
      }
    }
  }

  /** ground triangles built and how many of them are drawn with three material layers */
  readonly tileStats = { triangles: 0, threeMaterial: 0 };
  private emitTile(x: number, y: number, tp: number, blended: Int32Array, NB: number, bx0: number, by0: number, underlays: Map<number, Underlay>, overlays: Map<number, Overlay>,
    opaque: VertexWriter, alpha: VertexWriter, pal: Int32Array, palUnlit: Int32Array, getOcc: (x: number, y: number) => number, tileLight: (hp: number, x: number, y: number) => number, sink: GroundTri[], emitIt: boolean, materials?: MaterialTable) {
    const underlayId = this.field('underlays', tp, x, y) - 1;
    const overlayId = this.field('overlays', tp, x, y) - 1;
    if (underlayId < 0 && overlayId < 0) return;
    const hSW = this.height(tp, x, y), hSE = this.height(tp, x + 1, y), hNE = this.height(tp, x + 1, y + 1), hNW = this.height(tp, x, y + 1);
    const bl = (xx: number, yy: number) => blended[(xx - bx0) * NB + (yy - by0)];
    const occFor = (xx: number, yy: number) => (getOcc(xx - 1, yy) >> 2) + (getOcc(xx, yy - 1) >> 2) + (getOcc(xx + 1, yy) >> 3) + (getOcc(xx, yy + 1) >> 3) + (getOcc(xx, yy) >> 1);
    const sun = [tileLight(tp, x, y), tileLight(tp, x + 1, y), tileLight(tp, x + 1, y + 1), tileLight(tp, x, y + 1)];
    const occ = [occFor(x, y), occFor(x + 1, y), occFor(x + 1, y + 1), occFor(x, y + 1)];
    const light = sun.map((s, i) => s - occ[i]);
    const glLight = occ.map(o => GL_TERRAIN_LIGHT - o); // sm.BA n24: occlusion darkens the GL vertex colour itself

    let uSW = -1, uSE = -1, uNE = -1, uNW = -1;
    if (underlayId >= 0) {
      uSW = bl(x, y); uSE = bl(x + 1, y); uNE = bl(x + 1, y + 1); uNW = bl(x, y + 1);
      if (uSE === -1) uSE = uSW; if (uNE === -1) uNE = uSW; if (uNW === -1) uNW = uSW;
    }
    const corners = [uSW, uSE, uNE, uNW]; // underlay colours, unlit (SW, SE, NE, NW)
    // ---- ks.a(int, i, r, ...): HD tile builder. Shape numbering is the stored one (0 = whole tile overlay, 12 = whole tile underlay).
    const ovOf = (dx: number, dy: number): Neighbour<Overlay> => {
      const id = this.field('overlays', tp, x + dx, y + dy) - 1;
      if (id < 0) return { o: undefined, shape: 12, rot: 0 };
      return { o: overlays.get(id) ?? MISSING_OVERLAY, shape: this.field('shapes', tp, x + dx, y + dy), rot: this.field('rotations', tp, x + dx, y + dy) };
    };
    let shape = this.field('shapes', tp, x, y), rot = this.field('rotations', tp, x, y);
    let own: Overlay | undefined = overlayId >= 0 ? overlays.get(overlayId) ?? MISSING_OVERLAY : undefined;
    if (shape === 0 && !own) shape = 12;
    const ownDef = own;
    if (own && own.hidden) own = undefined; // colour absent (e == -1): the overlay part of the tile is a hole
    // underwater scene: the bed's shore tiles carry the magenta overlay 41 over the part that lies under the bank; a hole there showed the
    // clear colour through the water along every bank (the reference shows the bed). Unverified in sm (a -1 vertex colour is not skipped
    // there); drawn as a whole underlay tile, which the depth tint colours anyway.
    if (this.bedOf && ownDef?.hidden) shape = 12;
    const bl3 = !!own && own.blend && underlayId >= 0 && shape !== 0;
    const uid = (dx: number, dy: number) => this.field('underlays', tp, x + dx, y + dy);
    if (shape === 0 || shape === 12) { // plain tile: the diagonal follows the surrounding underlay ids, then the corner heights
      const u = uid(0, 0);
      let sw = (uid(-1, -1) === u ? 1 : -1) + (uid(0, -1) === u ? 1 : -1) + (uid(-1, 0) === u ? 1 : -1);
      let se = (uid(1, -1) === u ? 1 : -1) + (uid(0, -1) === u ? 1 : -1) + (uid(1, 0) === u ? 1 : -1);
      let ne = (uid(1, 1) === u ? 1 : -1) + (uid(0, 1) === u ? 1 : -1) + (uid(1, 0) === u ? 1 : -1);
      let nw = (uid(-1, 1) === u ? 1 : -1) + (uid(0, 1) === u ? 1 : -1) + (uid(-1, 0) === u ? 1 : -1);
      let dSWNE = Math.abs(sw - ne), dSENW = Math.abs(se - nw);
      if (dSWNE === dSENW) { dSWNE = Math.abs(hSW - hNE); dSENW = Math.abs(hSE - hNW); }
      rot = dSENW <= dSWNE ? 0 : 1;
      void sw; void se; void ne; void nw;
    }
    const ring = buildRing(own, shape, rot, ovOf);
    const blendSide = ring.blend;
    if (!bl3 && (shape === 0 || shape === 12)) {
      const [s, e, n, w] = blendSide, cut = shape === 0 ? 13 : 14;
      if (s && !e && !n && w) { shape = cut; blendSide[3] = blendSide[0] = false; rot = 0; }
      else if (s && e && !n && !w) { blendSide[1] = blendSide[0] = false; rot = 3; shape = cut; }
      else if (!s && e && n && !w) { blendSide[2] = blendSide[1] = false; rot = 2; shape = cut; }
      else if (!s && !e && n && w) { blendSide[3] = blendSide[2] = false; rot = 1; shape = cut; }
    }
    const anySide = blendSide[0] || blendSide[1] || blendSide[2] || blendSide[3];
    const table: TriTable = bl3 ? FAN_BLEND : anySide ? FAN : SIMPLE;
    const hasSide = bl3 || anySide;
    const underlay = underlayId >= 0 ? underlays.get(underlayId) : undefined;
    const ovCount = own ? table.ovCount[shape] : 0, unCount = underlayId >= 0 ? table.unCount[shape] : 0;
    if (ovCount + unCount <= 0) return;
    // water overlays (shader 2/4 materials) are drawn by the water pass of the alpha section: flat, never textured
    const water = !!own && !!materials?.isWater(own.textureId);
    // material shader 2 (nn): opaque, the material's own texture x vertex colour + the noise volume; shader 4/8 (ap) are untextured
    const texWater = water && materials!.get(own!.textureId)!.shaderId === 2;
    // underlay texture/scale of the four tiles that own the corners/quadrants of this tile
    const ulAt = (dx: number, dy: number): Underlay | undefined => { const id = this.field('underlays', tp, x + dx, y + dy) - 1; return (id >= 0 ? underlays.get(id) : undefined) ?? underlay; };
    const ul = [ulAt(0, 0), ulAt(0, 1), ulAt(1, 1), ulAt(1, 0)]; // rl3 (SW), rl4 (NW), rl5 (NE), rl6 (SE)

    interface VMat { hsl: number; tex: number; scale: number; ov: boolean; }
    const tx = x * TILE, tz = y * TILE;
    const hAt = (fx: number, fz: number) => { // bilinear corner heights, fx/fz in 1/512 tile
      const a = fx / 512, b = fz / 512; return Math.round((hSW * (1 - a) + hSE * a) * (1 - b) + (hNW * (1 - a) + hNE * a) * b);
    };
    const bil = (v: number[], fx: number, fz: number) => { const a = fx / 512, b = fz / 512; return Math.round((v[0] * (1 - a) + v[1] * a) * (1 - b) + (v[3] * (1 - a) + v[2] * a) * b); };
    const cn = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]].map(([xx, yy]) => { // true up-normal in RS coords, from central heights
      const hx = this.height(tp, xx + 1, yy) - this.height(tp, xx - 1, yy), hz = this.height(tp, xx, yy + 1) - this.height(tp, xx, yy - 1);
      const l = Math.hypot(hx, 256, hz); return [hx / l, -256 / l, hz / l];
    });
    const lerpHsl = (a: number, b: number, f: number) => { // gt.a: component-wise HSL interpolation, f in 0..128
      const h = (((a >> 10) & 63) * (128 - f) + ((b >> 10) & 63) * f) >> 7, s = (((a >> 7) & 7) * (128 - f) + ((b >> 7) & 7) * f) >> 7, l = ((a & 127) * (128 - f) + (b & 127) * f) >> 7;
      return (h << 10) + (s << 7) + l;
    };
    const ownMat: VMat | undefined = own ? { hsl: own.hsl, tex: water && !texWater ? -1 : own.textureId, scale: own.textureScale, ov: true } : undefined;
    const ringMat = (ph: number): VMat | undefined => { const o = ring.mat[ph]; return o ? { hsl: o.hsl, tex: o.textureId, scale: o.textureScale, ov: true } : undefined; };
    const posOf = (p: number): [number, number] => {
      const lx = POINT_X[p], lz = POINT_Z[p];
      return rot === 0 ? [lx, lz] : rot === 1 ? [lz, 512 - lx] : rot === 2 ? [512 - lx, 512 - lz] : [512 - lz, lx];
    };
    /** underlay triangle vertex at tile-local (fx, fz): corner colour grid + the underlay texture of the owning quadrant tile */
    const underlayMat = (fx: number, fz: number): VMat => {
      let u: Underlay | undefined, hsl: number;
      if (fx === 0 && fz === 0) { u = ul[0]; hsl = corners[0]; }
      else if (fx === 0 && fz === 512) { u = ul[1]; hsl = corners[3]; }
      else if (fx === 512 && fz === 512) { u = ul[2]; hsl = corners[2]; }
      else if (fx === 512 && fz === 0) { u = ul[3]; hsl = corners[1]; }
      else {
        u = fx >= 256 ? (fz >= 256 ? ul[2] : ul[3]) : fz < 256 ? ul[0] : ul[1];
        const a = lerpHsl(corners[0], corners[1], fx >> 2), b = lerpHsl(corners[3], corners[2], fx >> 2);
        hsl = lerpHsl(a, b, fz >> 2);
      }
      return { hsl, tex: u?.textureId ?? -1, scale: u?.textureScale ?? 128, ov: false };
    };
    const vertexMat = (p: number, isOverlay: boolean): VMat => {
      const ph = (p - 2 * rot) & 7;
      if (isOverlay) {
        if (water) return ownMat!;
        if (p >= 8 || ring.prio[ph] <= own!.priority) return ownMat!;
        return ringMat(ph)!;
      }
      if (p < 8 && ring.prio[ph] >= 0) return ringMat(ph)!;
      if (bl3 && COVER_POINT[shape][p]) return ownMat!;
      const [fx, fz] = posOf(p);
      return underlayMat(fx, fz);
    };
    // water: distance (tiles, capped at 4) from a vertex to the nearest non-water tile or partial shore tile, stored in the vertex alpha byte;
    // the water shader fades the surface towards the shore with it (the client's per-vertex water depth, nArray12, needs the bed heights this builder does not model)
    const isWaterTile = (xx: number, yy: number) => { const id = this.field('overlays', tp, xx, yy) - 1; if (id < 0) return false; const o = overlays.get(id); return !!o && !!materials?.isWater(o.textureId) && this.field('shapes', tp, xx, yy) === 0; };
    const depthByte = (fx: number, fz: number) => {
      const px = x + fx / 512, pz = y + fz / 512; let best = 4;
      for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) {
        if (isWaterTile(x + dx, y + dy)) continue;
        const cx = Math.max(x + dx, Math.min(px, x + dx + 1)), cz = Math.max(y + dy, Math.min(pz, y + dy + 1)), d = Math.hypot(px - cx, pz - cz);
        if (d < best) best = d;
      }
      return Math.round(best * 63.75);
    };
    const key = (m: VMat) => (m.tex < 0 ? -1 : m.scale * 4096 + m.tex);
    const triangles: { p: number[]; isOverlay: boolean }[] = [];
    const sides = [[0, 1], [2, 5], [1, 3], [3, 7]]; // local side, middle point of the split (ks: sides 0, 2, 1, 3 in that order)
    let ti = 0;
    for (let k = 0; k < table.ovCount[shape] + table.unCount[shape]; k++, ti++) {
      const isOverlay = k < table.ovCount[shape];
      if (isOverlay ? !own : underlayId < 0) continue;
      const a = table.A[shape][k], b = table.B[shape][k], c = table.C[shape][k];
      let mid = -1;
      if (hasSide) for (const [s, m] of sides) if (blendSide[(s - rot) & 3] && table.sideTri![shape][s] === k) { mid = m; break; }
      if (mid < 0) triangles.push({ p: [a, b, c], isOverlay });
      else { triangles.push({ p: [a, mid, c], isOverlay }); triangles.push({ p: [mid, b, c], isOverlay }); }
    }
    void ti;
    for (const t of triangles) {
      const mats = t.p.map(p => vertexMat(p, t.isOverlay));
      const w = t.isOverlay && own && water && own.waterOpacity >= 0 ? alpha : opaque;
      const v: GroundVertex[] = [];
      for (let k = 0; k < 3; k++) {
        const p = t.p[k], m = mats[k], [fx, fz] = posOf(p);
        const lightB = bil(light, fx, fz), lightG = bil(glLight, fx, fz);
        const nx = bil(cn.map(c => Math.round(c[0] * 10000)), fx, fz) / 10000, ny = bil(cn.map(c => Math.round(c[1] * 10000)), fx, fz) / 10000, nz = bil(cn.map(c => Math.round(c[2] * 10000)), fx, fz) / 10000;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const hb = m.ov ? adjustOverlayLight(m.hsl, lightB) : adjustUnderlayLight(m.hsl, lightB), hu = m.ov ? adjustOverlayLight(m.hsl, lightG) : adjustUnderlayLight(m.hsl, lightG);
        const baked = hb === INVALID_HSL || hb < 0 ? 0 : pal[hb & 0xffff];
        let unlit = 0;
        if (hu !== INVALID_HSL && hu >= 0) { const c = palUnlit[hu & 0xffff], mt = m.tex >= 0 ? materials?.get(m.tex) : undefined; unlit = mt ? applyMaterialTint(c, lightG, mt, true) : c; }
        const X = tx + (fx >> 2), Z = tz + (fz >> 2);
        v.push({ X, Y: hAt(fx, fz), Z, nx: nx / nl, ny: ny / nl, nz: nz / nl, unlit, baked, a: t.isOverlay && water ? depthByte(fx, fz) : 255, hsl: m.hsl, key: key(m), id: -1 });
      }
      // water surfaces keep their single material (drawn by the water pass); every other ground triangle joins sm.BA's layering (groundLayers)
      sink.push({ v, w, tag: w.tag, tp, emit: emitIt, water: t.isOverlay && water, flags: t.isOverlay ? (water ? FLAG_WATER | (texWater ? FLAG_WATER_TEX : 0) : 0) : FLAG_FLOOR_NORM });
    }
  }

  // ---- loc models ----------------------------------------------------------------------------------------------
  /** Selects, transforms and lights the model for a loc shape/rotation; cached per (loc, type, rotation). */
  private locMesh(lt: LocType, type: number, rotation: number): LocMesh | null {
    const key = `${lt.id}:${type}:${rotation}`;
    const hit = this.locMeshes.get(key);
    if (hit !== undefined && !hit?.pickOnly) return hit;
    const mesh = this.buildLocMesh(lt, type, rotation);
    this.locMeshes.set(key, mesh);
    if (mesh) this.locMeshKeys.set(mesh, key);
    return mesh;
  }
  /** cache key (`loc:type:rotation`) of every built loc mesh, for the worker build transport (src/workers) */
  readonly locMeshKeys = new WeakMap<LocMesh, string>();
  /** A loc mesh by cache key (worker builds send each mesh once; the main thread keeps them for picking). */
  locMeshByKey(key: string): LocMesh | undefined { return this.locMeshes.get(key) ?? undefined; }
  adoptLocMesh(key: string, mesh: LocMesh) { this.locMeshes.set(key, mesh); this.locMeshKeys.set(mesh, key); }
  /** Number of cached loc meshes / decoded models (memory bounds, diagnostics). */
  get cachedMeshes() { return this.locMeshes.size; }
  get cachedModels() { return this.models.size; }
  /**
   * Drops the loc meshes no picking entry of a built level references (main thread, memory bound); returns them by key. Their content is a
   * pure function of the cache, so a later build simply recreates the same mesh.
   */
  pruneLocMeshes(): Map<string, LocMesh> {
    const keep = new Set<LocMesh>(); for (const list of this.pickLocs.values()) for (const r of list) keep.add(r.mesh);
    const out = new Map<string, LocMesh>();
    for (const [k, m] of this.locMeshes) if (m && !keep.has(m)) { out.set(k, m); this.locMeshes.delete(k); }
    return out;
  }
  /** Bounds the model / loc-mesh decode caches (scene workers, between builds): past either limit both are dropped wholesale. */
  trimCaches(maxModels = 6000, maxMeshes = 12000): boolean {
    if (this.models.size <= maxModels && this.locMeshes.size <= maxMeshes) return false;
    this.models.clear(); this.modelSync?.clear(); this.locMeshes.clear(); return true;
  }

  // ---- worker builds (src/workers): main-thread state a build reads, and the side outputs it writes ------------------
  /** Live loc overrides of a square in insertion order (`plane:x:y:class` keyed, as setLive stores them). */
  liveEntries(sx: number, sy: number): [string, LiveLoc][] { const m = this.live.get((sx << 8) | sy); return m ? [...m.entries()] : []; }
  setLiveEntries(sx: number, sy: number, list: readonly [string, LiveLoc][]) { const key = (sx << 8) | sy; if (list.length) this.live.set(key, new Map(list)); else this.live.delete(key); }
  /** Composed (instanced) terrain of a square and its ring and the square's composed placements; undefined outside dynamic mode. */
  dynamicInputs(sx: number, sy: number): DynamicInputs | undefined {
    if (!this.dynamicMode) return undefined;
    const terrains: [number, Terrain][] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const k = ((sx + dx) << 8) | (sy + dy), t = this.dynTerrain.get(k); if (t) terrains.push([k, t]); }
    return { terrains, placements: this.dynPlacements.get((sx << 8) | sy), bed: this.bedOf ? undefined : this.bed?.dynamicInputs(sx, sy) };
  }
  /** Installs exactly the dynamic inputs of one build (worker side). */
  setDynamicInputs(dyn: DynamicInputs | undefined, sx: number, sy: number) {
    this.dynamicMode = !!dyn; this.clearDynamic();
    if (!dyn) return;
    if (!this.bedOf) this.bedScene().setDynamicInputs(dyn.bed ?? { terrains: [] }, sx, sy);
    for (const [k, t] of dyn.terrains) this.dynTerrain.set(k, t);
    if (dyn.placements) this.dynPlacements.set((sx << 8) | sy, dyn.placements);
  }
  /** XTEA key each square's placements were read with (the server's key map is replaced by every region packet; worker builds must use
   *  the key the main thread's placements came from, not whatever the live map holds when the build is dispatched) */
  readonly placementKeys = new Map<number, readonly number[] | undefined>();
  /** Called by evictSquare (worker pool: the workers drop the same square). */
  onEvict?: (sx: number, sy: number) => void;
  /** The underwater tint table buildSquare creates on the first surface build (worker builds: the main thread renders with it). */
  async ensureWaterTable() {
    if (this.waterTable || this.bedOf || !this.underwaterScene || !this.options.materials) return;
    const [, overlays] = await this.floors(); if (!this.waterTable) this.buildWaterTable(overlays);
  }
  /** Models must be resolved before building a square; this warms the decode cache for the given placements. */
  async warmModels(sx: number, sy: number, plane = 0, placements?: Placement[]) {
    const ps = placements ?? (await this.effectivePlacements(sx, sy)).filter(p => this.visibleOnPlane(p, plane));
    const ids = new Set<number>(); const types = new Map<number, LocType>();
    // wide fan-out: every group is one JS5 round trip or one IndexedDB read (both latency-bound, ~10 ms); 64 in flight keeps them overlapped
    await limited([...new Set(ps.map(p => p.id))], this.fanOut, async id => { const t = await this.resolveLoc(id); if (t) types.set(id, t); });
    for (const t of types.values()) for (const list of t.models) for (const m of list) ids.add(m);
    await limited([...ids], this.fanOut, id => this.model(id));
    this.modelSync = this.modelSync ?? new Map();
    for (const id of ids) this.modelSync.set(id, await this.model(id));
  }
  private modelSync?: Map<number, DecodedModel | undefined>;
  /** concurrent definition / model fetches of warmModels (the scene workers raise it: decoding there costs no frames, latency dominates) */
  fanOut = 64;

  private buildLocMesh(lt: LocType, type: number, rotation: number): LocMesh | null {
    let ids: number[] | undefined;
    if (!lt.types) { if (type !== 10) return null; ids = lt.models[0]; }
    else { const i = lt.types.indexOf(type); if (i < 0) return null; ids = lt.models[i]; }
    if (!ids?.length) return null;
    const parts: DecodedModel[] = [];
    for (const id of ids) { const m = this.modelSync?.get(id); if (!m) return null; parts.push(m); }
    const mirrored = lt.isRotated || (type === 2 && rotation > 3);
    // merge copies
    let nv = 0, nf = 0; for (const m of parts) { nv += m.x.length; nf += m.a.length; }
    const x = new Int32Array(nv), y = new Int32Array(nv), z = new Int32Array(nv);
    const a = new Int32Array(nf), b = new Int32Array(nf), c = new Int32Array(nf);
    const colors = new Uint16Array(nf), alphas = new Uint8Array(nf).fill(0), tex = new Int16Array(nf).fill(-1), texCoord = new Int16Array(nf).fill(-1), render = new Int8Array(nf), faceUv = new Float32Array(nf * 6).fill(NaN);
    // texture triangles merged with vertex offset
    const texP: number[] = [], texM: number[] = [], texN: number[] = [];
    let vo = 0, fo = 0;
    const emitterFaces: { type: number; face: number }[] = [];
    for (const m of parts) {
      const to = texP.length;
      if (m.emitters) for (const e of m.emitters) if (e.face < m.a.length) emitterFaces.push({ type: e.type, face: fo + e.face });
      for (let i = 0; i < m.x.length; i++) { x[vo + i] = m.x[i]; y[vo + i] = m.y[i]; z[vo + i] = mirrored ? -m.z[i] : m.z[i]; }
      for (let i = 0; i < m.a.length; i++) {
        if (mirrored) { a[fo + i] = m.c[i] + vo; b[fo + i] = m.b[i] + vo; c[fo + i] = m.a[i] + vo; }
        else { a[fo + i] = m.a[i] + vo; b[fo + i] = m.b[i] + vo; c[fo + i] = m.c[i] + vo; }
        colors[fo + i] = m.colors[i];
        if (m.alphas) alphas[fo + i] = m.alphas[i] & 255;
        if (m.textures) tex[fo + i] = m.textures[i];
        if (m.texCoords && m.texCoords[i] !== -1) texCoord[fo + i] = to + texMapIndex(m.texCoords[i]); // merged index (can exceed a byte)
        if (m.renderTypes) render[fo + i] = m.renderTypes[i];
        if (m.faceUv) { // exact projected-mapping coordinates (corner k = vertex a/b/c); mirroring swaps corners a and c
          const o = (fo + i) * 6, s = i * 6;
          if (mirrored) { faceUv[o] = m.faceUv[s + 4]; faceUv[o + 1] = m.faceUv[s + 5]; faceUv[o + 2] = m.faceUv[s + 2]; faceUv[o + 3] = m.faceUv[s + 3]; faceUv[o + 4] = m.faceUv[s]; faceUv[o + 5] = m.faceUv[s + 1]; }
          else for (let j = 0; j < 6; j++) faceUv[o + j] = m.faceUv[s + j];
        }
        if (mirrored && tex[fo + i] !== -1 && texCoord[fo + i] === -1 && Number.isNaN(faceUv[(fo + i) * 6])) {
          // ji.FA mirrors after the uvs exist (swaps corners a and c): the fixed no-mapping corners a (0,1), b (1,1), c (0,0) swap too
          faceUv.set([0, 0, 1, 1, 0, 1], (fo + i) * 6);
        }
      }
      if (m.texP) for (let i = 0; i < m.texP.length; i++) { texP.push(m.texP[i] + vo); texM.push(m.texM![i] + vo); texN.push(m.texN![i] + vo); }
      vo += m.x.length; fo += m.a.length;
    }
    const rotY = (fn: (px: number, pz: number) => [number, number]) => { for (let i = 0; i < nv; i++) { const [px, pz] = fn(x[i], z[i]); x[i] = px; z[i] = pz; } };
    if (type === 4 && rotation > 3) {
      // rotate(256), translate(45, 0, -45)
      const s = Math.sin(Math.PI / 4), co = Math.cos(Math.PI / 4);
      rotY((px, pz) => [Math.trunc(s * pz + co * px), Math.trunc(co * pz - s * px)]);
      for (let i = 0; i < nv; i++) { x[i] += 45; z[i] -= 45; }
    }
    const r = rotation & 3;
    if (r === 1) rotY((px, pz) => [pz, -px]); else if (r === 2) rotY((px, pz) => [-px, -pz]); else if (r === 3) rotY((px, pz) => [-pz, px]);
    // recolor / retexture
    for (let i = 0; i < nf; i++) {
      const ri = lt.recolorFrom.indexOf(colors[i]); if (ri >= 0) colors[i] = lt.recolorTo[ri];
      if (tex[i] !== -1) { const ti = lt.retextureFrom.indexOf(tex[i]); if (ti >= 0) tex[i] = lt.retextureTo[ti]; }
    }
    if (lt.scaleX !== 128 || lt.scaleY !== 128 || lt.scaleZ !== 128) for (let i = 0; i < nv; i++) { x[i] = Math.trunc(x[i] * lt.scaleX / 128); y[i] = Math.trunc(y[i] * lt.scaleY / 128); z[i] = Math.trunc(z[i] * lt.scaleZ / 128); }
    if (lt.offsetX || lt.offsetY || lt.offsetZ) for (let i = 0; i < nv; i++) { x[i] += lt.offsetX; y[i] += lt.offsetY; z[i] += lt.offsetZ; }
    if (type === 10 && rotation > 3) { // diagonal: rotate(256)
      const s = Math.sin(Math.PI / 4), co = Math.cos(Math.PI / 4);
      rotY((px, pz) => [Math.trunc(s * pz + co * px), Math.trunc(co * pz - s * px)]);
    }

    const lit = litMesh({ x, y, z, a, b, c, colors, alphas, tex, texCoord, render, texP, texM, texN, faceUv }, lt.ambient + 64, lt.contrast + GL_CONTRAST_BASE, [-50, -10, -50], this.options.materials);
    if (emitterFaces.length) lit.emitters = emitterFaces.map(e => ({ type: e.type, tri: [a[e.face], b[e.face], c[e.face]].flatMap(v => [x[v], y[v], z[v]]) }));
    return lit;
  }

  private emitLoc(m: LocMesh, px: number, py: number, pz: number, spec: ContourSpec | null, opaque: VertexWriter, alpha: VertexWriter, emit: (...a: any[]) => void, flags = 0) {
    const contour = spec && makeContour(spec, boundsOf(m.x, m.y, m.z, m.faces * 3)), v = [0, 0, 0];
    for (let f = 0; f < m.faces; f++) {
      const w = m.alpha[f] < 255 && !this.bedOf ? alpha : opaque; // underwater faces carry the tint in their alpha byte: opaque
      for (let k = 0; k < 3; k++) {
        const i = f * 3 + k;
        let x = m.x[i], y = m.y[i], z = m.z[i];
        if (contour) { v[0] = x; v[1] = y; v[2] = z; contour(v); x = v[0]; y = v[1]; z = v[2]; }
        emit(w, px + x, py + y, pz + z, m.nx[i], m.ny[i], m.nz[i], m.unlit[i], m.baked[i], m.alpha[f], 255, m.u[i], m.v[i], m.material[f], flags, m.lightScale);
      }
    }
  }

  /** Client `i.a(true, x, z)`: integer bilinear ground height of one plane's heightmap at a world position (scene units, 1 tile = 128). */
  planeGroundHeight(plane: number, worldX: number, worldZ: number): number {
    return bilinearGround((x, y) => this.height(plane, x, y), worldX, worldZ);
  }

  /** Floor (the loc's own plane) and ceiling (plane + 1, none on plane 3) heightmaps for loc contouring; see scene/contour.ts. */
  contourHeights(plane: number): ContourHeights {
    return { floor: (x, z) => this.planeGroundHeight(plane, x, z), ceiling: plane < 3 ? (x, z) => this.planeGroundHeight(plane + 1, x, z) : null };
  }
}


/**
 * ji.S + ji.a(tm, boolean) + tm.a: a model's shadow sprite is the binary coverage of its faces with transparency <= 128 that face
 * the projection, every vertex projected along the sun onto the ground plane (x - y * fh >> 8, z - y * Zg >> 8, model-local y) and
 * quantised to 32 client units (8 scene units); cu/he.a add the sprites into the ground's shadow map. `ox`/`oz` = loc origin in
 * shadow-map space (scene units). The map counts the locs covering each texel (up to 127), so one loc can be taken out again
 * (`delta` -1); returns the texel rectangle [x0, y0, x1, y1) that may have changed.
 */
export function rasterLocShadow(map: Uint8Array, m: LocMesh, ox: number, oz: number, fh: number, zg: number, delta: 1 | -1 = 1): [number, number, number, number] | undefined {
  const T = 128 / SHADOW_TEXELS_PER_TILE, N = SHADOW_SIZE, MARK = 128; // MARK: covered by this loc, counted once below
  let rx0 = N, rz0 = N, rx1 = 0, rz1 = 0;
  const px = [0, 0, 0], pz = [0, 0, 0];
  for (let f = 0; f < m.faces; f++) {
    if (m.alpha[f] < 127) continue;
    for (let k = 0; k < 3; k++) { const i = f * 3 + k, y = m.y[i]; px[k] = (ox + m.x[i] - y * fh / 256) / T; pz[k] = (oz + m.z[i] - y * zg / 256) / T; }
    // the original keeps faces with (xa - xb) * (zb - zc) - (xc - xb) * (zb - za) > 0
    const area = (px[0] - px[1]) * (pz[1] - pz[2]) - (px[2] - px[1]) * (pz[1] - pz[0]);
    if (!(area > 0)) continue;
    const x0 = Math.max(0, Math.floor(Math.min(px[0], px[1], px[2]))), x1 = Math.min(N - 1, Math.ceil(Math.max(px[0], px[1], px[2])));
    const z0 = Math.max(0, Math.floor(Math.min(pz[0], pz[1], pz[2]))), z1 = Math.min(N - 1, Math.ceil(Math.max(pz[0], pz[1], pz[2])));
    if (x0 > x1 || z0 > z1) continue;
    if (x0 < rx0) rx0 = x0; if (z0 < rz0) rz0 = z0; if (x1 >= rx1) rx1 = x1 + 1; if (z1 >= rz1) rz1 = z1 + 1;
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const cx = x + 0.5, cz = z + 0.5;
      const e0 = (px[1] - px[0]) * (cz - pz[0]) - (pz[1] - pz[0]) * (cx - px[0]);
      const e1 = (px[2] - px[1]) * (cz - pz[1]) - (pz[2] - pz[1]) * (cx - px[1]);
      const e2 = (px[0] - px[2]) * (cz - pz[2]) - (pz[0] - pz[2]) * (cx - px[2]);
      if ((e0 >= 0 && e1 >= 0 && e2 >= 0) || (e0 <= 0 && e1 <= 0 && e2 <= 0)) map[z * N + x] |= MARK;
    }
  }
  if (rx0 >= rx1) return undefined;
  for (let z = rz0; z < rz1; z++) for (let i = z * N + rx0, e = z * N + rx1; i < e; i++) if (map[i] & MARK) map[i] = Math.max(0, Math.min(127, (map[i] & 127) + delta));
  return [rx0, rz0, rx1, rz1];
}
/** Adds (1) or removes (-1) one placed loc's silhouette in the coverage map of square (sx, sy), projected along `light` (kga.VA: fh / Zg). */
export function shadeLoc(map: Uint8Array, d: { mesh: LocMesh; px: number; pz: number }, sx: number, sy: number, light: readonly number[], delta: 1 | -1) {
  const [dx, dy, dz] = light;
  return rasterLocShadow(map, d.mesh, d.px - (sx * 64 - SHADOW_MARGIN_TILES) * TILE, d.pz - (sy * 64 - SHADOW_MARGIN_TILES) * TILE, Math.trunc(dx * 256 / dy), Math.trunc(dz * 256 / dy), delta);
}

export interface LitInput {
  x: ArrayLike<number>; y: ArrayLike<number>; z: ArrayLike<number>; a: Int32Array; b: Int32Array; c: Int32Array;
  colors: Uint16Array; alphas: Uint8Array; tex: Int16Array; /** mapping index per face (-1 none; other negatives are signed bytes) */ texCoord: Int8Array | Int16Array; render: Int8Array; texP: ArrayLike<number>; texM: ArrayLike<number>; texN: ArrayLike<number>;
  /** exact per-face texture coordinates (u0,v0,u1,v1,u2,v2); NaN entries fall back to the triangle mapping */
  faceUv?: Float32Array;
}
/** Classic model lighting (normalised face normals summed per vertex, ambient + contrast, light vector L) and texture coordinates. */
export function litMesh(m: LitInput, ambient: number, contrast: number, L: number[], materials?: MaterialTable): LocMesh {
  const { x, y, z, a, b, c, colors, alphas, tex, texCoord, render, texP, texM, texN } = m;
  const nv = x.length, nf = a.length;
  // classic vertex normals (normalised faces summed per vertex index) and lighting
  const nxs = new Float32Array(nv), nys = new Float32Array(nv), nzs = new Float32Array(nv), cnt = new Int32Array(nv);
  const fnx = new Float32Array(nf), fny = new Float32Array(nf), fnz = new Float32Array(nf);
  for (let i = 0; i < nf; i++) {
    const A = a[i], B = b[i], C = c[i];
    const dx1 = x[B] - x[A], dy1 = y[B] - y[A], dz1 = z[B] - z[A], dx2 = x[C] - x[A], dy2 = y[C] - y[A], dz2 = z[C] - z[A];
    let nx = dy1 * dz2 - dy2 * dz1, ny = dz1 * dx2 - dz2 * dx1, nz = dx1 * dy2 - dx2 * dy1;
    while (Math.abs(nx) > 8192 || Math.abs(ny) > 8192 || Math.abs(nz) > 8192) { nx = Math.trunc(nx / 2); ny = Math.trunc(ny / 2); nz = Math.trunc(nz / 2); }
    let len = Math.trunc(Math.sqrt(nx * nx + ny * ny + nz * nz)); if (len <= 0) len = 1;
    nx = Math.trunc(nx * 256 / len); ny = Math.trunc(ny * 256 / len); nz = Math.trunc(nz * 256 / len);
    fnx[i] = nx; fny[i] = ny; fnz[i] = nz;
    if (!(render[i] & 1)) for (const v of [A, B, C]) { nxs[v] += nx; nys[v] += ny; nzs[v] += nz; cnt[v]++; }
  }
  const lightIntensity = (Math.trunc(Math.sqrt(L[0] * L[0] + L[1] * L[1] + L[2] * L[2])) * contrast) >> 8;
  const pal = hslPalette(0.8);

  const outFaces: number[] = [];
  for (let i = 0; i < nf; i++) {
    const al = alphas[i] === 0 ? 255 : 255 - alphas[i];
    if (al <= 1 || (render[i] & 3) >= 2) continue; // render type 2/3 faces are never drawn as ordinary faces (tsps ModelData.light)
    outFaces.push(i);
  }
  const nOut = outFaces.length;
  const mesh: LocMesh = {
    x: new Float32Array(nOut * 3), y: new Float32Array(nOut * 3), z: new Float32Array(nOut * 3),
    nx: new Float32Array(nOut * 3), ny: new Float32Array(nOut * 3), nz: new Float32Array(nOut * 3),
    unlit: new Int32Array(nOut * 3), baked: new Int32Array(nOut * 3), alpha: new Uint8Array(nOut), material: new Int16Array(nOut),
    u: new Float32Array(nOut * 3), v: new Float32Array(nOut * 3), faces: nOut, radius: 0, corner: new Int32Array(nOut * 3), lightScale: Math.min(1, 768 / Math.max(1, contrast)),
  };
  let r2 = 0;
  for (let i = 0; i < nv; i++) r2 = Math.max(r2, x[i] * x[i] + z[i] * z[i]);
  mesh.radius = Math.sqrt(r2);
  outFaces.forEach((fi, o) => {
    mesh.alpha[o] = alphas[fi] === 0 ? 255 : 255 - alphas[fi];
    const mat = tex[fi];
    mesh.material[o] = mat >= 0 ? mat + 1 : 0;
    const verts = [a[fi], b[fi], c[fi]];
    for (let k = 0; k < 3; k++) {
      const v = verts[k]; const w = o * 3 + k;
      mesh.x[w] = x[v]; mesh.y[w] = y[v]; mesh.z[w] = z[v]; mesh.corner[w] = v;
      let nx: number, ny: number, nz: number, light: number;
      const flat = (render[fi] & 1) !== 0;
      if (flat) {
        nx = fnx[fi]; ny = fny[fi]; nz = fnz[fi];
        light = ambient + (L[1] * ny + L[2] * nz + L[0] * nx) / ((lightIntensity >> 1) + lightIntensity);
      } else {
        const cnv = cnt[v] || 1; nx = nxs[v]; ny = nys[v]; nz = nzs[v];
        light = ambient + (L[1] * ny + L[2] * nz + L[0] * nx) / (lightIntensity * cnv);
      }
      light = Math.trunc(light);
      // ji.a(.., bl5): the GL normal is NOT unit length (kga never enables GL_NORMALIZE): smooth vertices send the summed 256-length
      // face normals x 3 / (contrast * count), flat faces their normal x 3 / (1.5 * contrast). The 768 / contrast part is the vertex
      // lightScale; what is left is the length of the averaged normal (< 1 where the faces around a vertex diverge, which softens the
      // directional light there) and 2/3 for flat faces.
      const ns = flat ? 1 / (256 * 1.5) : 1 / (256 * (cnt[v] || 1));
      mesh.nx[w] = nx * ns; mesh.ny[w] = ny * ns; mesh.nz[w] = nz * ns;
      const hsl = colors[fi];
      const lit = ((hsl & 127) * light) >> 7, lc = lit < 2 ? 2 : lit > 126 ? 126 : lit;
      mesh.baked[w] = pal[((hsl & 0xff80) + lc) & 0xffff];
      mesh.unlit[w] = glFaceColour(hsl, ambient, mat, materials);
    }
    // texture coordinates
    if (mat >= 0 && m.faceUv && !Number.isNaN(m.faceUv[fi * 6])) {
      for (let k = 0; k < 3; k++) { mesh.u[o * 3 + k] = m.faceUv[fi * 6 + k * 2]; mesh.v[o * 3 + k] = m.faceUv[fi * 6 + k * 2 + 1]; }
    } else if (mat >= 0) {
      const raw = texCoord[fi], tc = raw < -1 ? raw & 255 : raw; // signed-byte mapping index (kk.K & 0xFF)
      if (tc < 0 || tc >= texP.length) {
        // ji.<init>: a textured face without a mapping gets the fixed corners a (0,1), b (1,1), c (0,0) (u = ub/f5, v = hb/f6). This is
        // NOT the triangle mapping of its own vertices (that gives (0,0), (1,0), (0,1)): those faces were v-flipped, putting the leaf
        // textures' ragged alpha edge at the top of each canopy tier instead of hanging over the tier below.
        mesh.u[o * 3] = 0; mesh.v[o * 3] = 1; mesh.u[o * 3 + 1] = 1; mesh.v[o * 3 + 1] = 1; mesh.u[o * 3 + 2] = 0; mesh.v[o * 3 + 2] = 0;
        return;
      }
      const P = texP[tc], M = texM[tc], N = texN[tc];
      const ex = x[M] - x[P], ey = y[M] - y[P], ez = z[M] - z[P], fx = x[N] - x[P], fy = y[N] - y[P], fz = z[N] - z[P];
      const gx = ey * fz - ez * fy, gy = ez * fx - ex * fz, gz = ex * fy - ey * fx;
      const gg = gx * gx + gy * gy + gz * gz || 1;
      for (let k = 0; k < 3; k++) {
        const v = verts[k], dx = x[v] - x[P], dy = y[v] - y[P], dz = z[v] - z[P];
        // d = u*e + v*f + w*g
        const cux = dy * fz - dz * fy, cuy = dz * fx - dx * fz, cuz = dx * fy - dy * fx; // d x f
        const cvx = ey * dz - ez * dy, cvy = ez * dx - ex * dz, cvz = ex * dy - ey * dx; // e x d
        mesh.u[o * 3 + k] = (cux * gx + cuy * gy + cuz * gz) / gg;
        mesh.v[o * 3 + k] = (cvx * gx + cvy * gy + cvz * gz) / gg;
      }
    }
  });
  return mesh;

}

/** Whether the overlay part of tile shape (1-based, as emitTile) / rotation has a vertex at tile-local (u, v) (np.z of the original). */
function overlayCovers(shape: number, rotation: number, u: number, v: number): boolean {
  if (shape <= 1) return true;
  for (const t of tileShapeTriangles(shape, rotation)) if (t.overlay) for (const p of t.pts) if (Math.abs(p[0] - u) < 1e-6 && Math.abs(p[1] - v) < 1e-6) return true;
  return false;
}

/** Tile-local (0..1, y north) triangles of a tile model shape after rotation: `overlay` selects the overlay colour. */
export function tileShapeTriangles(shape: number, rotation: number): { overlay: boolean; pts: [number, number][] }[] {
  const pos: Record<number, [number, number]> = { 1: [0, 0], 2: [.5, 0], 3: [1, 0], 4: [1, .5], 5: [1, 1], 6: [.5, 1], 7: [0, 1], 8: [0, .5], 9: [.5, .25], 10: [.75, .5], 11: [.5, .75], 12: [.25, .5], 13: [.25, .25], 14: [.75, .25], 15: [.75, .75], 16: [.25, .75] };
  const verts = SHAPE_VERTICES[shape].map(vi => {
    if ((vi & 1) === 0 && vi <= 8) vi = ((vi - rotation - rotation - 1) & 7) + 1;
    if (vi > 8 && vi <= 12) vi = ((vi - 9 - rotation) & 3) + 9;
    if (vi > 12 && vi <= 16) vi = ((vi - 13 - rotation) & 3) + 13;
    return pos[vi];
  });
  const faces = SHAPE_FACES[shape], out: { overlay: boolean; pts: [number, number][] }[] = [];
  for (let f = 0; f < faces.length; f += 4) {
    const idx = [faces[f + 1], faces[f + 2], faces[f + 3]].map(i => (i < 4 ? (i - rotation) & 3 : i));
    out.push({ overlay: faces[f] === 1, pts: idx.map(i => verts[i]) as [number, number][] });
  }
  return out;
}

export { rgbToHsl };
