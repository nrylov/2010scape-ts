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
import { decodeLocType, decodeOverlay, decodePlacements, decodeTerrain, decodeUnderlay, generatedHeight, tileIndex, DEFAULT_ENV,
  type LocType, type Overlay, type Placement, type RegionEnvironment, type Terrain, type Underlay } from './defs.ts';
import { decodeModel, type DecodedModel } from './model.ts';
import { SceneReader } from './binary.ts';
import { time } from './prof.ts';
import { slice } from './sched.ts';
import { FLAG_BLEND_SHIFT, FLAG_FLOOR_NORM, FLAG_GROUND, FLAG_WATER, VertexWriter, type SquareMesh } from './mesh.ts';
import type { Material, MaterialTable } from './materials.ts';

export interface SceneCache {
  table(archive: number): Promise<ReferenceTable>;
  files(archive: number, group: number, xteaKey?: readonly number[]): Promise<Map<number, Uint8Array>>;
}

const TILE = 128;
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
}

/** A multi-state loc placed in a built mesh and the variable that selects its current state (live transform updates, see SceneData.varChanged). */
export interface LocDep { x: number; y: number; plane: number; base: number; resolved: number; varbit: number; varp: number; }
/** Server-driven loc state change (ObjectAdd / ObjectRemove): replaces / removes the static loc of the same layer class on that tile. */
export interface LiveLoc { id: number; x: number; y: number; plane: number; shape: number; rotation: number; removed: boolean; }
/** Loc replacement classes: one wall, one decoration set, one diagonal, one object, one roof per shape, one floor decoration per tile (client loc layers). */
export const locClass = (shape: number): number => shape <= 3 ? 0 : shape <= 8 ? 1 : shape === 9 ? 2 : shape <= 11 ? 3 : shape;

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
}

function limited<T, R>(items: readonly T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length); let next = 0;
  return Promise.all(Array.from({ length: Math.min(items.length, n) }, async () => { for (;;) { const i = next++; if (i >= items.length) return; out[i] = await fn(items[i]); } })).then(() => out);
}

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
  /** sun direction used for the shadow projection (RS axes, the region lighting record's direction; default gba (-50,-60,-50) << 2) */
  shadowLight: [number, number, number] = [-200, -240, -200];

  constructor(readonly cache: SceneCache, readonly options: RegionOptions = {}) {}

  private groupFor(prefix: string, sx: number, sy: number) {
    this.mapTable ??= this.cache.table(5);
    return this.mapTable.then(t => t.names.get(nameHash(`${prefix}${sx}_${sy}`)));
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
          const g = await this.groupFor('m', sx, sy); if (g === undefined) return undefined;
          const f = await this.cache.files(5, g); const bytes = f.get(0) ?? f.values().next().value;
          return bytes ? time('decodeTerrain', () => decodeTerrain(bytes)) : undefined;
        } catch (e) { this.diagnostics.push(`terrain ${sx}_${sy}: ${(e as Error).message}`); return undefined; } // a square that fails to load is empty, never fatal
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
    // outside the server's region window there is no key, so nothing to decrypt: the original client never reads these landscapes
    if (this.options.keys && !this.options.keys.has(key)) return Promise.resolve([]);
    let p = this.placementsCache.get(key);
    if (!p) {
      p = (async () => {
        try {
          const g = await this.groupFor('l', sx, sy); if (g === undefined) return [];
          const f = await this.cache.files(5, g, this.options.keys?.get(key)); const bytes = f.get(0) ?? f.values().next().value;
          return bytes ? time('decodePlacements', () => decodePlacements(bytes, sx, sy)) : [];
        } catch (e) { this.diagnostics.push(`locs ${sx}_${sy}: ${(e as Error).message}`); return []; }
      })();
      this.placementsCache.set(key, p);
    }
    return p;
  }
  /** Drops everything cached for a square that left the loaded window (terrain, placements, picking data, live loc state). */
  evictSquare(sx: number, sy: number) {
    const key = (sx << 8) | sy;
    this.terrains.delete(key); this.placementsCache.delete(key); this.terrainSync.delete(key);
    this.dynTerrain.delete(key); this.dynPlacements.delete(key); this.live.delete(key);
    for (let level = 0; level < 4; level++) { this.pickLocs.delete((level << 16) | key); this.locDeps.delete((level << 16) | key); if (this.animLocs.delete((level << 16) | key)) this.animRev++; }
  }
  /** Installs the composed terrain/placements of an instanced destination square (replaces anything cached for it). */
  setDynamicSquare(sx: number, sy: number, terrain: Terrain, placements: Placement[]) {
    const key = (sx << 8) | sy;
    this.dynTerrain.set(key, terrain); this.dynPlacements.set(key, placements); this.terrainSync.set(key, terrain);
  }
  clearDynamic() { this.dynTerrain.clear(); this.dynPlacements.clear(); }
  /** Every square the decode caches hold something for. */
  cachedSquareKeys(): number[] { return [...new Set([...this.terrains.keys(), ...this.placementsCache.keys(), ...this.terrainSync.keys(), ...this.dynTerrain.keys()])]; }
  /** Approximate retained size of the decode caches (diagnostics). */
  cacheStats() { return { terrains: this.terrains.size + this.dynTerrain.size, placements: this.placementsCache.size + this.dynPlacements.size, locTypes: this.locTypes.size, models: this.models.size, locMeshes: this.locMeshes.size }; }
  floors() {
    this.underlays ??= (async () => { const m = new Map<number, Underlay>(); for (const [id, b] of await this.cache.files(2, 1)) m.set(id, decodeUnderlay(b)); return m; })();
    this.overlays ??= (async () => { const m = new Map<number, Overlay>(); for (const [id, b] of await this.cache.files(2, 4)) m.set(id, decodeOverlay(b)); return m; })();
    return Promise.all([this.underlays, this.overlays]);
  }
  locType(id: number): Promise<LocType | undefined> {
    let p = this.locTypes.get(id);
    if (!p) {
      p = (async () => {
        try { const data = (await this.cache.files(16, id >>> 8)).get(id & 255); return data ? time('decodeLocType', () => decodeLocType(id, data)) : undefined; }
        catch (e) { this.diagnostics.push(`loc ${id}: ${(e as Error).message}`); return undefined; }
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
  /** Current value of a varbit: the server's last varbit packet, else extracted from its varp (the client keeps varbits inside varps). */
  private async varbitValue(id: number): Promise<number> {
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
        catch (e) { this.diagnostics.push(`model ${id}: ${(e as Error).message}`); return undefined; }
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
    if (t) { const i = tileIndex(plane, x & 63, y & 63); if (t.explicit[i]) return t.heights[i]; }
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
   * Bilinear ground height in scene units at a fractional world position (1 tile = 128 units) for `viewPlane` (the player's floor; a tile whose
   * plane-1 flag marks a bridge deck uses the plane above, client tda.a).
   */
  groundHeight(worldX: number, worldZ: number): number {
    const tx = Math.floor(worldX / TILE), ty = Math.floor(worldZ / TILE), fx = worldX - tx * TILE, fy = worldZ - ty * TILE, vp = this.viewPlane;
    const h = (x: number, y: number) => this.height(vp < 3 && this.bridged(x, y) ? vp + 1 : vp, x, y);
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
    const stat = this.staticAt(sq, o.plane, o.x, o.y, cls);
    if (!o.removed && stat && stat.id === o.id && stat.shape === o.shape && stat.rotation === o.rotation) m.delete(key);
    else m.set(key, { ...o });
    if (!m.size) this.live.delete(sq);
    return before === this.liveSignature(o.x >> 6, o.y >> 6) ? [] : [sq];
  }
  /** Drops all live loc changes inside a zone (ZoneClear restores the static map). */
  clearLiveZone(x0: number, y0: number, plane: number): number[] {
    const hit = new Set<number>();
    for (const [sq, m] of this.live) for (const [k, v] of [...m]) if (v.plane === plane && v.x >= x0 && v.x < x0 + 8 && v.y >= y0 && v.y < y0 + 8) { m.delete(k); hit.add(sq); }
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
    const out = base.filter(p => !m.has(`${p.plane}:${p.x}:${p.y}:${locClass(p.shape)}`));
    for (const v of m.values()) if (!v.removed && v.id >= 0) out.push({ id: v.id, x: v.x, y: v.y, plane: v.plane, shape: v.shape, rotation: v.rotation });
    return out;
  }
  /**
   * Multi-state locs affected by a variable change, as the squares (key `sx << 8 | sy`) that must be rebuilt. `varp` changes also reach
   * varbit-driven locs when the varbit lives in that varp and the server did not send the varbit itself.
   */
  async varChanged(kind: 'varp' | 'varbit', id: number): Promise<number[]> {
    const out = new Set<number>();
    for (const [mk, list] of this.locDeps) for (const d of list) {
      let hit = kind === 'varbit' ? d.varbit === id : d.varp === id && d.varbit === -1;
      if (!hit && kind === 'varp' && d.varbit !== -1) { const def = await this.varbitDef(d.varbit); hit = def?.varp === id; }
      if (!hit) continue;
      const now = (await this.resolveLoc(d.base))?.id ?? -1;
      if (now !== d.resolved) out.add(mk & 0xffff);
    }
    return [...out];
  }

  // ---- square build --------------------------------------------------------------------------------------------
  /**
   * Meshes one render level of a map square (level = plane 0..3 after bridge / "ground level" flag adjustments, see levelOf): the tiles and
   * locs that belong to that level, each triangle tagged with its tile for roof removal. Level 0 also carries the scenery-shadow coverage.
   */
  async buildSquare(sx: number, sy: number, plane = 0): Promise<SquareMesh> {
    const ox = sx * 64, oy = sy * 64;
    const [underlays, overlays] = await this.floors();
    const placements = (await this.effectivePlacements(sx, sy)).filter(p => this.visibleOnPlane(p, plane));
    await this.warmModels(sx, sy, plane, placements);
    // neighbouring squares' loc placements also spill into this square only for large objects; ignored (objects are
    // drawn by the square that owns their origin tile).
    const opaque = new VertexWriter(), alpha = new VertexWriter();
    const mesh = { minY: 1e9, maxY: -1e9 };
    const pal = hslPalette(0.8), palUnlit = hslPalette(UNLIT_BRIGHTNESS);
    const materials = this.options.materials;

    // --- loc occlusion + loc meshes
    const occlusion = new Float32Array(66 * 66); // tiles (ox-1 .. ox+64)
    const occIndex = (x: number, y: number) => (x - ox + 1) * 66 + (y - oy + 1);
    const setOcc = (x: number, y: number, v: number) => { if (x >= ox - 1 && x <= ox + 64 && y >= oy - 1 && y <= oy + 64) occlusion[occIndex(x, y)] = v; };
    const getOcc = (x: number, y: number) => (x >= ox - 1 && x <= ox + 64 && y >= oy - 1 && y <= oy + 64 ? occlusion[occIndex(x, y)] : 0);

    interface Prepared { p: Placement; type: LocType; level: number; heightPlane: number; }
    const prepared: Prepared[] = [], deps: LocDep[] = [];
    await limited(placements, 8, async p => {
      const chain: { varbit: number; varp: number }[] = [];
      const type = await this.resolveLoc(p.id, chain); if (!type) return;
      for (const c of chain) deps.push({ x: p.x, y: p.y, plane: p.plane, base: p.id, resolved: type.id, varbit: c.varbit, varp: c.varp });
      prepared.push({ p, type, level: plane, heightPlane: p.plane }); // drawn at this mesh's level, on its own plane's heights
    });
    this.locDeps.set((plane << 16) | (sx << 8) | sy, deps);
    prepared.sort((a, b) => a.p.y - b.p.y || a.p.x - b.p.x || a.p.shape - b.p.shape || a.p.id - b.p.id); // deterministic
    const wallsAt = new Map<number, LocType>();
    for (const q of prepared) if (q.p.shape <= 3) wallsAt.set((q.p.x << 16) | q.p.y, q.type);

    const draw: { q: Prepared; mesh: LocMesh | null; px: number; pz: number; py: number; type: number; rotation: number; contour: boolean }[] = [];
    const heightAtCorner = (hp: number, x: number, y: number) => this.height(hp, x, y);
    for (const q of prepared) {
      await slice();
      const { p, type: lt } = q;
      let sizeX = lt.sizeX, sizeY = lt.sizeY;
      if (p.rotation === 1 || p.rotation === 3) { sizeX = lt.sizeY; sizeY = lt.sizeX; }
      const sX = (sizeX >> 1) + p.x, eX = ((sizeX + 1) >> 1) + p.x, sY = (sizeY >> 1) + p.y, eY = p.y + ((sizeY + 1) >> 1);
      const hp = q.heightPlane;
      const centerHeight = (heightAtCorner(hp, eX, eY) + heightAtCorner(hp, sX, eY) + heightAtCorner(hp, sX, sY) + heightAtCorner(hp, eX, sY)) >> 2;
      const tileCx = p.x * TILE + 64, tileCz = p.y * TILE + 64;
      const shape = p.shape, rot = p.rotation;
      const add = (modelType: number, rotation: number, px: number, pz: number) => {
        const m = time('mesh.locMesh', () => this.locMesh(lt, modelType, rotation));
        draw.push({ q, mesh: m, px, pz, py: centerHeight, type: modelType, rotation, contour: lt.contourType === 1 });
      };
      const occ = (x: number, y: number, v: number) => setOcc(x, y, v);
      if (shape === 22) add(22, rot, tileCx, tileCz);
      else if (shape === 10 || shape === 11) {
        add(10, shape === 10 ? rot : rot + 4, p.x * TILE + sizeX * 64, p.y * TILE + sizeY * 64);
        if (lt.clipped) {
          const m = draw[draw.length - 1].mesh;
          let o = 15; if (m) o = Math.min(30, (m.radius / 4) | 0);
          for (let x = p.x; x <= p.x + sizeX; x++) for (let y = p.y; y <= p.y + sizeY; y++) if (o > getOcc(x, y)) setOcc(x, y, o);
        }
      } else if (shape >= 12) add(shape, rot, tileCx, tileCz);
      else if (shape === 0) {
        add(0, rot, tileCx, tileCz);
        if (lt.clipped) { if (rot === 0) { occ(p.x, p.y, 50); occ(p.x, p.y + 1, 50); } else if (rot === 1) { occ(p.x, p.y + 1, 50); occ(p.x + 1, p.y + 1, 50); } else if (rot === 2) { occ(p.x + 1, p.y, 50); occ(p.x + 1, p.y + 1, 50); } else { occ(p.x, p.y, 50); occ(p.x + 1, p.y, 50); } }
      } else if (shape === 1 || shape === 3) {
        add(shape, rot, tileCx, tileCz);
        if (lt.clipped) { if (rot === 0) occ(p.x, p.y + 1, 50); else if (rot === 1) occ(p.x + 1, p.y + 1, 50); else if (rot === 2) occ(p.x + 1, p.y, 50); else occ(p.x, p.y, 50); }
      } else if (shape === 2) { add(2, rot + 4, tileCx, tileCz); add(2, (rot + 1) & 3, tileCx, tileCz); }
      else if (shape === 9) add(9, rot, tileCx, tileCz);
      else if (shape === 4) add(4, rot, tileCx, tileCz);
      else if (shape >= 5 && shape <= 8) {
        const wall = wallsAt.get((p.x << 16) | p.y);
        const disp = wall ? wall.decorDisplacement : 16;
        const dX = [1, 0, -1, 0], dY = [0, -1, 0, 1], gX = [1, -1, -1, 1], gY = [-1, -1, 1, 1];
        if (shape === 5) add(4, rot, tileCx + disp * dX[rot], tileCz + disp * dY[rot]);
        else if (shape === 6) add(4, rot + 4, tileCx + (disp >> 1) * gX[rot], tileCz + (disp >> 1) * gY[rot]);
        else if (shape === 7) add(4, ((rot + 2) & 3) + 4, tileCx, tileCz);
        else { add(4, rot + 4, tileCx + (disp >> 1) * gX[rot], tileCz + (disp >> 1) * gY[rot]); add(4, ((rot + 2) & 3) + 4, tileCx + (disp >> 1) * gX[rot], tileCz + (disp >> 1) * gY[rot]); }
      }
    }

    // --- terrain
    const originX = ox * TILE, originZ = oy * TILE;
    const emit = (w: VertexWriter, x: number, y: number, z: number, nx: number, ny: number, nz: number, unlit: number, baked: number, a: number, occ: number, u: number, v: number, mat: number, flags: number, lightScale = 1) => {
      const gy = -y;
      if (gy < mesh.minY) mesh.minY = gy; if (gy > mesh.maxY) mesh.maxY = gy;
      w.vertex(x - originX, gy, -(z - originZ), nx, -ny, -nz, unlit, baked, a, occ, u, v, mat, flags, lightScale);
    };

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
    for (let x = ox; x < ox + 64; x++) for (let y = oy; y < oy + 64; y++) {
      if (y === oy) await slice();
      opaque.tag = alpha.tag = (x & 63) | ((y & 63) << 6);
      for (let tp = plane; tp <= 3; tp++) {
        if (this.levelOf(tp, x, y) !== plane) continue;
        if (tp > 0 && !this.field('underlays', tp, x, y) && !this.field('overlays', tp, x, y)) continue;
        time('mesh.tile', () => this.emitTile(x, y, tp, blendOf(tp), NB, bx0, by0, underlays, overlays, opaque, alpha, emit, pal, palUnlit, getOcc, tileLight, materials));
      }
    }

    // --- locs
    const animated: import('../effects/types.ts').AnimLoc[] = [];
    for (const d of draw) {
      if (!d.mesh) continue;
      await slice();
      if (d.q.type.seqId >= 0 || this.animForce.has(`${d.q.p.plane}:${d.q.p.x}:${d.q.p.y}:${d.q.p.shape <= 3 ? 0 : d.q.p.shape <= 8 ? 1 : d.q.p.shape <= 21 ? 2 : 3}`)) { animated.push({ p: d.q.p, lt: d.q.type, modelType: d.type, rotation: d.rotation, px: d.px, py: d.py, pz: d.pz, contour: d.contour, level: d.q.level }); continue; }
      opaque.tag = alpha.tag = (d.q.p.x & 63) | ((d.q.p.y & 63) << 6);
      time('mesh.emitLoc', () => this.emitLoc(d.mesh!, d.px, d.py, d.pz, d.contour, d.q.heightPlane, opaque, alpha, emit));
    }

    if (animated.length || this.animLocs.has((plane << 16) | (sx << 8) | sy)) { if (animated.length) this.animLocs.set((plane << 16) | (sx << 8) | sy, animated); else this.animLocs.delete((plane << 16) | (sx << 8) | sy); this.animRev++; }
    this.pickLocs.set((plane << 16) | (sx << 8) | sy, draw.filter(d => d.mesh).map(d => ({ p: d.q.p, mesh: d.mesh!, px: d.px, py: d.py, pz: d.pz, contour: d.contour, level: d.q.level })));

    // --- scenery shadows (GL toolkit only; plane 0 ground, ks.a: flag 0x10 for plane 0): silhouettes of shadow-casting locs
    let shadow: Uint8Array | undefined;
    if (plane === 0 && this.shadows) {
      shadow = new Uint8Array(SHADOW_SIZE * SHADOW_SIZE);
      const [dx, dy, dz] = this.shadowLight;
      const fh = Math.trunc(dx * 256 / dy), zg = Math.trunc(dz * 256 / dy); // kga.VA: fh/Zg
      for (const d of draw) {
        await slice();
        if (d.mesh && d.q.type.castsShadow) time('mesh.shadow', () => rasterLocShadow(shadow!, d.mesh!, d.px - (ox - SHADOW_MARGIN_TILES) * TILE, d.pz - (oy - SHADOW_MARGIN_TILES) * TILE, fh, zg));
      }
    }
    const o = opaque.finish(), a = alpha.finish();
    const data = new Uint8Array(o.length + a.length); data.set(o); data.set(a, o.length);
    const tags = new Uint16Array(opaque.count + alpha.count); tags.set(opaque.tags(), 0); tags.set(alpha.tags(), opaque.count);
    return { sx, sy, plane, originX: ox, originY: oy, data, opaqueVertices: opaque.count, totalVertices: opaque.count + alpha.count, minY: mesh.minY, maxY: mesh.maxY, diagnostics: this.diagnostics.slice(-20), shadow, tags };
  }

  private visibleOnPlane(p: Placement, plane: number): boolean { return this.levelOf(p.plane, p.x, p.y) === plane; }

  private emitTile(x: number, y: number, tp: number, blended: Int32Array, NB: number, bx0: number, by0: number, underlays: Map<number, Underlay>, overlays: Map<number, Overlay>,
    opaque: VertexWriter, alpha: VertexWriter, emit: (...a: any[]) => void, pal: Int32Array, palUnlit: Int32Array, getOcc: (x: number, y: number) => number, tileLight: (hp: number, x: number, y: number) => number, materials?: MaterialTable) {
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
    } else if (overlayId < 0) return;
    const corners = [uSW, uSE, uNE, uNW]; // underlay colours, unlit
    let shape = 0, rotation = 0, overlayHsl = 0, mat = 0, flags = 0;
    const underlayTex = underlayId >= 0 ? underlays.get(underlayId)?.textureId ?? -1 : -1;
    let overlay: Overlay | undefined;
    if (overlayId >= 0) {
      overlay = overlays.get(overlayId);
      shape = this.field('shapes', tp, x, y) + 1; rotation = this.field('rotations', tp, x, y);
      if (!overlay) { overlayHsl = 0x421 | 0; }
      else if (overlay.hidden) overlayHsl = -2;
      else overlayHsl = overlay.hsl;
      if (overlay && overlay.textureId !== -1) mat = overlay.textureId + 1;
      if (overlay && materials?.isWater(overlay.textureId)) { flags |= FLAG_WATER; mat = 0; }
      if (underlayId < 0 && shape >= 1 && !corners.some(c => c !== -1)) { /* overlay-only tile: underlay faces are never referenced for shape 1 */ }
    }
    const ulit = (c: number, l: number) => adjustUnderlayLight(c, l);
    // per-corner colours (baked and unlit) for underlay and overlay
    const uBaked = corners.map((c, i) => ulit(c, light[i])), uUnlit = corners.map((c, i) => ulit(c, glLight[i]));
    const oBaked = light.map(l => adjustOverlayLight(overlayHsl, l)), oUnlit = glLight.map(l => adjustOverlayLight(overlayHsl, l));

    const tx = x * TILE, tz = y * TILE;
    const verts = SHAPE_VERTICES[shape];
    const vgl: number[] = [], vx: number[] = [], vy: number[] = [], vz: number[] = [], vub: number[] = [], vuu: number[] = [], vob: number[] = [], vou: number[] = [], vocc: number[] = [], vn: number[][] = [];
    const cornerNormal = (xx: number, yy: number) => { // true up-normal in RS coords, from central heights
      const hx = this.height(tp, xx + 1, yy) - this.height(tp, xx - 1, yy), hz = this.height(tp, xx, yy + 1) - this.height(tp, xx, yy - 1);
      const l = Math.hypot(hx, 256, hz); return [hx / l, -256 / l, hz / l];
    };
    const cn = [cornerNormal(x, y), cornerNormal(x + 1, y), cornerNormal(x + 1, y + 1), cornerNormal(x, y + 1)];
    for (let i = 0; i < verts.length; i++) {
      let vi = verts[i];
      if ((vi & 1) === 0 && vi <= 8) vi = ((vi - rotation - rotation - 1) & 7) + 1;
      if (vi > 8 && vi <= 12) vi = ((vi - 9 - rotation) & 3) + 9;
      if (vi > 12 && vi <= 16) vi = ((vi - 13 - rotation) & 3) + 13;
      let X = 0, Z = 0, Y = 0, ub = 0, uu = 0, ob = 0, ou = 0, oc = 1, gl = glLight[0], n = cn[0];
      const mixU = (a: number, b: number, arr: number[]) => mixHsl(arr[a], arr[b]);
      const mixO = (a: number, b: number, arr: number[]) => (arr[a] === INVALID_HSL || arr[b] === INVALID_HSL ? INVALID_HSL : (arr[a] + arr[b]) >> 1);
      const avgN = (a: number, b: number) => { const l = Math.hypot(cn[a][0] + cn[b][0], cn[a][1] + cn[b][1], cn[a][2] + cn[b][2]) || 1; return [(cn[a][0] + cn[b][0]) / l, (cn[a][1] + cn[b][1]) / l, (cn[a][2] + cn[b][2]) / l]; };
      const mo = (a: number, b: number) => { gl = (glLight[a] + glLight[b]) >> 1; return 1; };
      switch (vi) {
        case 1: X = tx; Z = tz; Y = hSW; ub = uBaked[0]; uu = uUnlit[0]; ob = oBaked[0]; ou = oUnlit[0]; oc = 1; gl = glLight[0]; n = cn[0]; break;
        case 2: X = tx + 64; Z = tz; Y = (hSE + hSW) >> 1; ub = mixU(1, 0, uBaked); uu = mixU(1, 0, uUnlit); ob = mixO(1, 0, oBaked); ou = mixO(1, 0, oUnlit); oc = mo(0, 1); n = avgN(0, 1); break;
        case 3: X = tx + 128; Z = tz; Y = hSE; ub = uBaked[1]; uu = uUnlit[1]; ob = oBaked[1]; ou = oUnlit[1]; oc = 1; gl = glLight[1]; n = cn[1]; break;
        case 4: X = tx + 128; Z = tz + 64; Y = (hNE + hSE) >> 1; ub = mixU(1, 2, uBaked); uu = mixU(1, 2, uUnlit); ob = mixO(1, 2, oBaked); ou = mixO(1, 2, oUnlit); oc = mo(1, 2); n = avgN(1, 2); break;
        case 5: X = tx + 128; Z = tz + 128; Y = hNE; ub = uBaked[2]; uu = uUnlit[2]; ob = oBaked[2]; ou = oUnlit[2]; oc = 1; gl = glLight[2]; n = cn[2]; break;
        case 6: X = tx + 64; Z = tz + 128; Y = (hNE + hNW) >> 1; ub = mixU(3, 2, uBaked); uu = mixU(3, 2, uUnlit); ob = mixO(3, 2, oBaked); ou = mixO(3, 2, oUnlit); oc = mo(2, 3); n = avgN(2, 3); break;
        case 7: X = tx; Z = tz + 128; Y = hNW; ub = uBaked[3]; uu = uUnlit[3]; ob = oBaked[3]; ou = oUnlit[3]; oc = 1; gl = glLight[3]; n = cn[3]; break;
        case 8: X = tx; Z = tz + 64; Y = (hNW + hSW) >> 1; ub = mixU(3, 0, uBaked); uu = mixU(3, 0, uUnlit); ob = mixO(3, 0, oBaked); ou = mixO(3, 0, oUnlit); oc = mo(0, 3); n = avgN(0, 3); break;
        case 9: X = tx + 64; Z = tz + 32; Y = (hSE + hSW) >> 1; ub = mixU(1, 0, uBaked); uu = mixU(1, 0, uUnlit); ob = mixO(1, 0, oBaked); ou = mixO(1, 0, oUnlit); oc = mo(0, 1); n = avgN(0, 1); break;
        case 10: X = tx + 96; Z = tz + 64; Y = (hNE + hSE) >> 1; ub = mixU(1, 2, uBaked); uu = mixU(1, 2, uUnlit); ob = mixO(1, 2, oBaked); ou = mixO(1, 2, oUnlit); oc = mo(1, 2); n = avgN(1, 2); break;
        case 11: X = tx + 64; Z = tz + 96; Y = (hNE + hNW) >> 1; ub = mixU(3, 2, uBaked); uu = mixU(3, 2, uUnlit); ob = mixO(3, 2, oBaked); ou = mixO(3, 2, oUnlit); oc = mo(2, 3); n = avgN(2, 3); break;
        case 12: X = tx + 32; Z = tz + 64; Y = (hNW + hSW) >> 1; ub = mixU(3, 0, uBaked); uu = mixU(3, 0, uUnlit); ob = mixO(3, 0, oBaked); ou = mixO(3, 0, oUnlit); oc = mo(0, 3); n = avgN(0, 3); break;
        case 13: X = tx + 32; Z = tz + 32; Y = hSW; ub = uBaked[0]; uu = uUnlit[0]; ob = oBaked[0]; ou = oUnlit[0]; oc = 1; gl = glLight[0]; n = cn[0]; break;
        case 14: X = tx + 96; Z = tz + 32; Y = hSE; ub = uBaked[1]; uu = uUnlit[1]; ob = oBaked[1]; ou = oUnlit[1]; oc = 1; gl = glLight[1]; n = cn[1]; break;
        case 15: X = tx + 96; Z = tz + 96; Y = hNE; ub = uBaked[2]; uu = uUnlit[2]; ob = oBaked[2]; ou = oUnlit[2]; oc = 1; gl = glLight[2]; n = cn[2]; break;
        default: X = tx + 32; Z = tz + 96; Y = hNW; ub = uBaked[3]; uu = uUnlit[3]; ob = oBaked[3]; ou = oUnlit[3]; oc = 1; gl = glLight[3]; n = cn[3]; break;
      }
      vx.push(X); vy.push(Y); vz.push(Z); vub.push(ub); vuu.push(uu); vob.push(ob); vou.push(ou); vocc.push(oc); vgl.push(gl); vn.push(n);
    }
    const faces = SHAPE_FACES[shape];
    const toRgb = (hsl: number, p = pal) => (hsl === INVALID_HSL || hsl < 0 ? 0 : p[hsl & 0xffff]);
    // GL floor colour: palette at the occlusion-darkened lightness, then the material's blanch/brightness (ut.a)
    const glRgb = (hsl: number, l: number, m: number) => { if (hsl === INVALID_HSL || hsl < 0) return 0; const c = palUnlit[hsl & 0xffff], mt = m >= 0 ? materials?.get(m) : undefined; return mt ? applyMaterialTint(c, l, mt, true) : c; };
    const uScale = underlayId >= 0 ? underlays.get(underlayId)?.textureScale ?? 128 : 128, oScale = overlay?.textureScale ?? 128;
    // ks (HD tile path): an underlay vertex takes the texture of the underlay tile whose south-west corner is nearest to it (rl3..rl6:
    // this tile, north, north-east, east; missing -> this tile's), so triangles between tiles of different underlay textures carry
    // several materials; sm.BA/ut then draw the triangle in the lowest material opaque and the others blended with vertex alpha 1 at
    // their own vertices. Here a triangle keeps two of them: base (lowest id) + one blend layer with a per-vertex weight.
    const cornerTex = (i: number) => {
      const fx = vx[i] - tx, fz = vz[i] - tz, u = this.field('underlays', tp, x + (fx >= 64 ? 1 : 0), y + (fz >= 64 ? 1 : 0)) - 1;
      return u >= 0 ? underlays.get(u)?.textureId ?? -1 : underlayTex;
    };
    // ks (HD tile path, tba/lh/of/eaa corner tables): an underlay vertex on the edge or corner of a tile whose overlay blends (qm opcode
    // 12) and covers that point takes the overlay's colour, texture and scale (highest opcode-11 priority wins), so the overlay fades
    // into the neighbouring ground across the triangle (colour interpolation + material blending).
    const blendAt = (i: number): Overlay | undefined => {
      const fx = vx[i] - tx, fz = vz[i] - tz;
      if (fx !== 0 && fx !== 64 && fx !== 128 || fz !== 0 && fz !== 64 && fz !== 128 || (fx === 64 && fz === 64)) return undefined;
      let best: Overlay | undefined;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const lx = fx - dx * 128, lz = fz - dy * 128; if (lx < 0 || lx > 128 || lz < 0 || lz > 128) continue;
        const oid = this.field('overlays', tp, x + dx, y + dy) - 1; if (oid < 0) continue;
        const o = overlays.get(oid); if (!o || !o.blend || o.hidden || (best && best.priority >= o.priority)) continue;
        if (overlayCovers(this.field('shapes', tp, x + dx, y + dy) + 1, this.field('rotations', tp, x + dx, y + dy), lx / 128, lz / 128)) best = o;
      }
      return best;
    };
    for (let f = 0; f < faces.length; f += 4) {
      const isOverlay = faces[f] === 1;
      let a = faces[f + 1], b = faces[f + 2], c = faces[f + 3];
      if (a < 4) a = (a - rotation) & 3; if (b < 4) b = (b - rotation) & 3; if (c < 4) c = (c - rotation) & 3;
      const idx = [a, b, c];
      const hb = idx.map(i => (isOverlay ? vob[i] : vub[i])), hu = idx.map(i => (isOverlay ? vou[i] : vuu[i]));
      if (hb[0] === INVALID_HSL && !(isOverlay && mat)) continue; // hidden overlay (or missing underlay) face
      const w = overlay && isOverlay && overlay.waterOpacity >= 0 && (flags & FLAG_WATER) ? alpha : opaque;
      let baseMat = isOverlay ? mat : underlayTex + 1, blendMat = 0;
      const vm = isOverlay ? [mat, mat, mat] : idx.map(i => cornerTex(i) + 1);
      const bo = isOverlay ? [undefined, undefined, undefined] : idx.map(blendAt);
      if (!isOverlay) {
        const ob = bo.find(o => o && o.textureId >= 0);
        if (ob) { const rest = vm.filter((_, k) => !bo[k]); baseMat = rest.length ? Math.min(...rest) : ob.textureId + 1; blendMat = ob.textureId + 1; for (let k = 0; k < 3; k++) if (bo[k]) vm[k] = blendMat; if (blendMat === baseMat) blendMat = 0; }
        else { baseMat = Math.min(vm[0], vm[1], vm[2]); const hi = Math.max(vm[0], vm[1], vm[2]); if (hi !== baseMat) blendMat = hi; }
      }
      const sc = isOverlay ? oScale : baseMat ? underlays.get(underlayId)?.textureScale ?? uScale : uScale;
      for (let k = 0; k < 3; k++) {
        const i = idx[k], n = vn[i], o = bo[k];
        const baked = toRgb(hb[k]), unlit = o ? glRgb(adjustOverlayLight(o.hsl, vgl[i]), vgl[i], o.textureId) : glRgb(hu[k], vgl[i], baseMat - 1);
        // ut: floor texture matrix scale 1 / (texture scale), texture coordinates are world x/z (rl opcode 3, qm opcode 9; default 1 tile)
        const weight = blendMat && vm[k] === blendMat ? 255 : 0;
        emit(w, vx[i], vy[i], vz[i], n[0], n[1], n[2], unlit, baked, 255, weight, vx[i] / sc, vz[i] / sc, baseMat, (isOverlay ? flags : baseMat || blendMat ? FLAG_FLOOR_NORM : 0) | FLAG_GROUND | (blendMat << FLAG_BLEND_SHIFT));
      }
    }
  }

  // ---- loc models ----------------------------------------------------------------------------------------------
  /** Selects, transforms and lights the model for a loc shape/rotation; cached per (loc, type, rotation). */
  private locMesh(lt: LocType, type: number, rotation: number): LocMesh | null {
    const key = `${lt.id}:${type}:${rotation}`;
    const hit = this.locMeshes.get(key);
    if (hit !== undefined) return hit;
    const mesh = this.buildLocMesh(lt, type, rotation);
    this.locMeshes.set(key, mesh);
    return mesh;
  }
  /** Models must be resolved before building a square; this warms the decode cache for the given placements. */
  async warmModels(sx: number, sy: number, plane = 0, placements?: Placement[]) {
    const ps = placements ?? (await this.effectivePlacements(sx, sy)).filter(p => this.visibleOnPlane(p, plane));
    const ids = new Set<number>(); const types = new Map<number, LocType>();
    await limited([...new Set(ps.map(p => p.id))], 8, async id => { const t = await this.resolveLoc(id); if (t) types.set(id, t); });
    for (const t of types.values()) for (const list of t.models) for (const m of list) ids.add(m);
    await limited([...ids], 8, id => this.model(id));
    this.modelSync = this.modelSync ?? new Map();
    for (const id of ids) this.modelSync.set(id, await this.model(id));
  }
  private modelSync?: Map<number, DecodedModel | undefined>;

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
    const colors = new Uint16Array(nf), alphas = new Uint8Array(nf).fill(0), tex = new Int16Array(nf).fill(-1), texCoord = new Int8Array(nf).fill(-1), render = new Int8Array(nf);
    // texture triangles merged with vertex offset
    const texP: number[] = [], texM: number[] = [], texN: number[] = [];
    let vo = 0, fo = 0;
    for (const m of parts) {
      const to = texP.length;
      for (let i = 0; i < m.x.length; i++) { x[vo + i] = m.x[i]; y[vo + i] = m.y[i]; z[vo + i] = mirrored ? -m.z[i] : m.z[i]; }
      for (let i = 0; i < m.a.length; i++) {
        if (mirrored) { a[fo + i] = m.c[i] + vo; b[fo + i] = m.b[i] + vo; c[fo + i] = m.a[i] + vo; }
        else { a[fo + i] = m.a[i] + vo; b[fo + i] = m.b[i] + vo; c[fo + i] = m.c[i] + vo; }
        colors[fo + i] = m.colors[i];
        if (m.alphas) alphas[fo + i] = m.alphas[i] & 255;
        if (m.textures) tex[fo + i] = m.textures[i];
        if (m.texCoords && m.texCoords[i] >= 0) texCoord[fo + i] = to + m.texCoords[i];
        if (m.renderTypes) render[fo + i] = m.renderTypes[i];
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

    return litMesh({ x, y, z, a, b, c, colors, alphas, tex, texCoord, render, texP, texM, texN }, lt.ambient + 64, lt.contrast + GL_CONTRAST_BASE, [-50, -10, -50], this.options.materials);
  }

  private emitLoc(m: LocMesh, px: number, py: number, pz: number, contour: boolean, hp: number, opaque: VertexWriter, alpha: VertexWriter, emit: (...a: any[]) => void) {
    for (let f = 0; f < m.faces; f++) {
      const w = m.alpha[f] < 255 ? alpha : opaque;
      for (let k = 0; k < 3; k++) {
        const i = f * 3 + k;
        let y = py + m.y[i];
        if (contour) y += this.groundHeight(px + m.x[i], pz + m.z[i]) - py;
        emit(w, px + m.x[i], y, pz + m.z[i], m.nx[i], m.ny[i], m.nz[i], m.unlit[i], m.baked[i], m.alpha[f], 255, m.u[i], m.v[i], m.material[f], 0, m.lightScale);
      }
    }
    void hp;
  }
}


/**
 * ji.S + ji.a(tm, boolean) + tm.a: a model's shadow sprite is the binary coverage of its faces with transparency <= 128 that face
 * the projection, every vertex projected along the sun onto the ground plane (x - y * fh >> 8, z - y * Zg >> 8, model-local y) and
 * quantised to 32 client units (8 scene units); cu/he.a add the sprites into the ground's shadow map. `ox`/`oz` = loc origin in
 * shadow-map space (scene units).
 */
export function rasterLocShadow(map: Uint8Array, m: LocMesh, ox: number, oz: number, fh: number, zg: number) {
  const T = 128 / SHADOW_TEXELS_PER_TILE, N = SHADOW_SIZE;
  const px = [0, 0, 0], pz = [0, 0, 0];
  for (let f = 0; f < m.faces; f++) {
    if (m.alpha[f] < 127) continue;
    for (let k = 0; k < 3; k++) { const i = f * 3 + k, y = m.y[i]; px[k] = (ox + m.x[i] - y * fh / 256) / T; pz[k] = (oz + m.z[i] - y * zg / 256) / T; }
    // the original keeps faces with (xa - xb) * (zb - zc) - (xc - xb) * (zb - za) > 0
    const area = (px[0] - px[1]) * (pz[1] - pz[2]) - (px[2] - px[1]) * (pz[1] - pz[0]);
    if (!(area > 0)) continue;
    const x0 = Math.max(0, Math.floor(Math.min(px[0], px[1], px[2]))), x1 = Math.min(N - 1, Math.ceil(Math.max(px[0], px[1], px[2])));
    const z0 = Math.max(0, Math.floor(Math.min(pz[0], pz[1], pz[2]))), z1 = Math.min(N - 1, Math.ceil(Math.max(pz[0], pz[1], pz[2])));
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const cx = x + 0.5, cz = z + 0.5;
      const e0 = (px[1] - px[0]) * (cz - pz[0]) - (pz[1] - pz[0]) * (cx - px[0]);
      const e1 = (px[2] - px[1]) * (cz - pz[1]) - (pz[2] - pz[1]) * (cx - px[1]);
      const e2 = (px[0] - px[2]) * (cz - pz[2]) - (pz[0] - pz[2]) * (cx - px[2]);
      if ((e0 >= 0 && e1 >= 0 && e2 >= 0) || (e0 <= 0 && e1 <= 0 && e2 <= 0)) map[z * N + x] = 1;
    }
  }
}

export interface LitInput {
  x: ArrayLike<number>; y: ArrayLike<number>; z: ArrayLike<number>; a: Int32Array; b: Int32Array; c: Int32Array;
  colors: Uint16Array; alphas: Uint8Array; tex: Int16Array; texCoord: Int8Array; render: Int8Array; texP: ArrayLike<number>; texM: ArrayLike<number>; texN: ArrayLike<number>;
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
      const len = Math.hypot(nx, ny, nz) || 1;
      mesh.nx[w] = nx / len; mesh.ny[w] = ny / len; mesh.nz[w] = nz / len;
      const hsl = colors[fi];
      const lit = ((hsl & 127) * light) >> 7, lc = lit < 2 ? 2 : lit > 126 ? 126 : lit;
      mesh.baked[w] = pal[((hsl & 0xff80) + lc) & 0xffff];
      mesh.unlit[w] = glFaceColour(hsl, ambient, mat, materials);
    }
    // texture coordinates
    if (mat >= 0) {
      const tc = texCoord[fi];
      let P: number, M: number, N: number;
      if (tc >= 0) { P = texP[tc]; M = texM[tc]; N = texN[tc]; } else { P = a[fi]; M = b[fi]; N = c[fi]; }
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
