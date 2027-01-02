/**
 * WebGL2 world renderer for revision-623 map regions.
 *
 *   const r = new SceneRenderer(canvas, cache, { quality: 'high', keys });
 *   await r.loadRegion(50, 50);              // Lumbridge
 *   r.setCamera({ x: 3222.5, y: 3218.5, yaw: 0.4 });
 *   r.start();                                // rAF loop, or call r.render() yourself
 *
 * One code path serves both quality presets (see QUALITY): 'safe' = no MSAA, baked classic vertex lighting, no fog,
 * short draw distance; 'high' = 4x MSAA, per-pixel environment lighting from the region's lighting record, fog, water.
 */
import { SceneData, type LevelSide, type RegionOptions, type SceneCache, type TileMesh } from '../scene/region.ts';
import type { RegionEnvironment } from '../scene/defs.ts';
import { DEFAULT_ENV } from '../scene/defs.ts';
import { VERTEX_STRIDE, bucketIntoCells, cutTiles, recycleVertexBuffer, roofRanges, type MeshCell, type SquareMesh } from '../scene/mesh.ts';
import { slice } from '../scene/sched.ts';
import { FOG_DEFAULTS, fogRange, type FogOptions } from './fog.ts';
import { time } from '../scene/prof.ts';
import { scenePool, type ScenePool } from '../workers/pool.ts';
import { unpackBuild, type BuildState } from '../workers/scene-wire.ts';
import { MaterialTable } from '../scene/materials.ts';
import { DEFAULT_CAMERA, cameraEye, invert, lookAt, multiply, perspective, rollView, type CameraState } from './camera.ts';
import { WORLD_FRAG, WORLD_VERT } from './shaders.ts';
import { TextureAtlas } from './textures.ts';
import { WaterResources } from './waterGpu.ts';
import { LocAnimator } from './locAnimator.ts';
import { ParticleSystem } from './particles/system.ts';
import { ShadowMaps, SHADOW_TEXTURE_SIZE } from './shadows.ts';
import { renderMinimap, squareMapIcons } from '../scene/minimap.ts';
import { ActorSystem, type ActorInput } from './actors/index.ts';
import { hiddenRoofTiles, sameTiles, tileKey, roofBitmap } from '../scene/roofs.ts';
import { renderers as liveRenderers, diagHook, type RendererMemory } from '../debug/memory.ts';
import { budget } from './budget.ts';
import { GROUND_LIGHT_STRIDE, LIGHT_SLOTS, SquareLights, bakeLights, type BakedLights, type LightWorld } from './lights.ts';
import type { MapLight } from '../scene/lights.ts';

export type Quality = 'high' | 'safe';
export interface QualitySettings { msaa: number; lighting: 'environment' | 'baked'; fog: boolean; drawDistanceTiles: number; water: boolean; textures: boolean; /** scenery shadows (GL ground shadow pass) */ shadows: boolean; /** loc particle emitters (fountain spray, smoke) */ particles: boolean; /** internal render resolution relative to the canvas' device pixels (upscaled by the browser) */ renderScale: number; /** map point lights (GL toolkit) */ lights: boolean; }
/**
 * GL far plane (wca.a): 34.46 * scene size (104 tiles, qc.g[0]) << 2, + 512 for the GL toolkit = 14848 client units = 3712 scene units
 * = 29 tiles; GL fog (kga.A, kga.pa from ms.b) ends there and starts (256 + region fog density) << 2 client units earlier, min 200.
 */
export const GL_FAR = (((34.46 * 104) | 0) << 2) / 4 + 128;
/** Loaded scene extent (tiles): nothing beyond it exists, so the draw distance is capped here. */
export const SCENE_TILES = 104;
/** Optional overrides of the preset's draw/fog distance (plugin render settings); undefined/1 = the original behaviour. */
export interface ViewSettings { /** draw distance in tiles (far plane) */ drawDistanceTiles?: number; /** multiplies the fog start and end distances */ fogScale: number; /** forces fog on/off, undefined = the preset */ fog?: boolean; /** fog mode / curve / colour options (render/fog.ts); the defaults are the original fog */ fogOptions?: FogOptions }
const ENV_BLEND_MS = 5000;
/** Largest 3D backbuffer in device pixels (about 2560x1760). */
export const MAX_BACKBUFFER_PIXELS = 4_500_000;
export const QUALITY: Record<Quality, QualitySettings> = {
  high: { msaa: 4, lighting: 'environment', fog: true, drawDistanceTiles: GL_FAR / 128, water: true, textures: true, shadows: true, particles: true, renderScale: 1, lights: true },
  safe: { msaa: 0, lighting: 'baked', fog: false, drawDistanceTiles: 22, water: false, textures: true, shadows: false, particles: false, renderScale: 0.75, lights: false },
};

export interface RendererOptions extends RegionOptions { quality?: Quality; clearColor?: [number, number, number]; }
export interface LoadRegionOptions { radius?: number; plane?: number; /** mesh all four planes (streamed world); default: just `plane` */ allPlanes?: boolean; onProgress?: (done: number, total: number) => void; /** called after each preparation step before the squares build (materials, prefetch, terrain) */ onPhase?: (phase: 'materials' | 'prefetch' | 'terrain') => void; /** called after each square level is built (done, total levels) */ onLevel?: (done: number, total: number) => void; /** build the centre square's ground level alone before the rest (default true: the camera starts there; off when nothing is shown until all are done) */ centreFirst?: boolean; /** spawn the map's client-side NPCs (`n` files, og.b) when no actor provider is set; default true */ mapNpcs?: boolean; }
export interface RenderStats { frameMs: number; cpuMs: number; drawCalls: number; vertices: number; batches: number; visibleBatches: number; hiddenRoofTiles?: number; }

/** One built (map square, render level) mesh. `triTags` (tile per triangle) + `ebo` implement roof removal: cells with hidden tiles draw from a filtered index list. */
interface Batch { mesh: SquareMesh; vao: WebGLVertexArrayObject; vbo: WebGLBuffer; cells: MeshCell[]; level: number; triTags?: Uint16Array; ebo?: WebGLBuffer; vboBytes: number; eboBytes: number; roofVersion: number; /** hidden roof tiles (64x64) the cells' index ranges leave out */ roofBits?: Uint8Array; lights?: BatchLights; }
/** A level mesh's baked point lights: the ground pass buffer and the model vertices' light attribute (render/lights.ts). */
interface BatchLights { set: SquareLights; ground?: { vao: WebGLVertexArrayObject; vbo: WebGLBuffer; count: number }; attr?: WebGLBuffer; bytes: number }
/**
 * The locs of one tile as they are now, drawn instead of the ones in the level's mesh until a mesh that knows the change replaces it.
 * `seq`: when the change was asked for (a build whose inputs were read later includes it). `batch`: absent when nothing baked stands there.
 */
interface TilePatch { x: number; y: number; level: number; seq: number; side: LevelSide; emitters: TileMesh['emitters']; batch?: Batch }
/** Batch key: render level, map square. Level 0 keys equal the plain `sx << 8 | sy` of earlier versions. */
export const batchKey = (level: number, sx: number, sy: number) => (level << 16) | (sx << 8) | sy;

export type { CameraState, SceneCache };
export { QUALITY as QUALITY_PRESETS };

const TD_AMBIENT = 1.9, TD_SUN = 0.5;
const NO_LIGHTS = new Float32Array(64 * 3);
interface VisList { b: Batch[]; c: MeshCell[]; n: number }
export class SceneRenderer {
  /** The quality presets (tests tweak them at runtime, e.g. tests/flicker.ts EXP). */
  static readonly presets = QUALITY;
  readonly gl: WebGL2RenderingContext;
  readonly data: SceneData;
  quality: Quality;
  private program!: WebGLProgram;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private batches = new Map<number, Batch>();
  private camera: CameraState = { ...DEFAULT_CAMERA };
  /** Free (scripted) camera in GL units: eye position, yaw (0 = looking north, atan2 convention of the client) and downward pitch, radians. Overrides the orbit camera while set. */
  freeCamera?: { x: number; y: number; z: number; yaw: number; pitch: number; roll?: number };
  /** Draw/fog distance overrides (plugins); the defaults reproduce the original GL values exactly. */
  viewSettings: ViewSettings = { fogScale: 1 };
  private follow?: () => { x: number; y: number } | undefined;
  /** Brightness setting 1..4 (ig.c.W): fga.b / tl.a scale the GL light-model ambient by 0.7 + 0.1 * W. Default 3 (fp constructor); with it courtyard ground/wall/bush pixels match the reference within 2-5%. */
  brightness = 3;
  private env: RegionEnvironment = DEFAULT_ENV;
  private msaaFbo?: WebGLFramebuffer; private msaaColor?: WebGLRenderbuffer; private msaaDepth?: WebGLRenderbuffer;
  private fboSize = [0, 0]; private fboSamples = 0;
  private raf = 0; private lastFrame = 0;
  private viewProj = new Float32Array(16); private view = new Float32Array(16); private proj = new Float32Array(16);
  private viewRel = new Float32Array(16); private viewProjRel = new Float32Array(16);
  private plane = 0;
  /** roof removal (client option, default on) and its per-frame state */
  roofRemoval = true;
  private roofHidden: Set<number> | undefined;
  private roofKey = '';
  private roofVersion = 0;
  private roofDirty = true;
  private sync = new Uint8Array(4);
  /** 0 normal, 2 = write material layer id as colour (debug) */
  debugMode = 0;
  readonly textures: TextureAtlas;
  private readonly waterGpu: WaterResources;
  readonly particles: ParticleSystem;
  /** depth-only pass of translucent actor / effect faces before the particles (see draw); a switch for side-by-side checks */
  particleOccluders = true;
  readonly shadows: ShadowMaps;
  private materialsLoad?: Promise<void>;
  readonly actors: ActorSystem;
  private visOpaque: VisList = { b: [], c: [], n: 0 };
  private visAlpha: VisList = { b: [], c: [], n: 0 };
  private actorProvider?: () => readonly ActorInput[];
  /** changed tiles per batch key, by roofs.ts tileKey (patchTile) */
  private patches = new Map<number, Map<number, TilePatch>>();
  private patchSeq = 0;
  /** newest patchTile request per batch key and tile that is still being prepared */
  private patchWant = new Map<string, number>();
  /** per batch key: the patchSeq its mesh on screen was built with */
  private builtSeq = new Map<number, number>();
  /** batches whose cells must be cut again before the next draw */
  private cutKeys = new Set<number>();
  stats: RenderStats = { frameMs: 0, cpuMs: 0, drawCalls: 0, vertices: 0, batches: 0, visibleBatches: 0 };
  onFrame?: (dtMs: number) => void;
  /** Called each frame after the actors are interpolated and before the camera is read: the game view places the free camera here. */
  cameraHook?: (timeMs: number) => void;
  /** Optional per-frame hook for actors / overlays drawn after the world (receives the world view-projection matrix). */
  onDrawActors?: (gl: WebGL2RenderingContext, viewProj: Float32Array, eye: [number, number, number]) => void;
  /** Effect models (src/effects): updated after the actors, drawn right after them in both passes with the world program bound. */
  effects?: { update(timeMs: number): void; draw(pass: number, setModel: (x: number, y: number, z: number, yaw: number) => void): void };

  constructor(readonly canvas: HTMLCanvasElement, cache: SceneCache, options: RendererOptions = {}) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: false, depth: true, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.quality = options.quality ?? 'high';
    this.data = new SceneData(cache, options);
    this.pool = scenePool(cache.remote?.());
    if (this.pool) {
      const pool = this.pool, client = this.poolClient = pool.client((k, m) => this.data.adoptLocMesh(k, m));
      this.data.onEvict = (sx, sy) => pool.evict(client, sx, sy);
    }
    this.textures = new TextureAtlas(gl, cache, options.materials);
    if (this.pool) { const pool = this.pool; this.textures.offload = (id, size, flipV, brightness) => pool.texture(id, size, flipV, brightness); }
    this.waterGpu = new WaterResources(gl, this.textures);
    this.particles = new ParticleSystem(gl, cache, this.textures);
    // client a.a compares the particle with `i.b(x, z)` = the height of the SW corner vertex of its tile (no interpolation), plane 0 below the lowest level
    this.particles.planeHeight = (plane, x, z) => this.data.height(plane, Math.floor(x / 128), Math.floor(z / 128));
    this.particles.ground = (x, z) => this.data.height(0, Math.floor(x / 128), Math.floor(z / 128));
    this.shadows = new ShadowMaps(gl);
    this.actors = new ActorSystem(gl, cache, this.data, this.textures, options.materials);
    this.compile();
    liveRenderers.add(this);
    // device diagnostics (src/debug/remote.ts): a lost context is the GPU process dying or evicting this page's resources
    canvas.addEventListener('webglcontextlost', () => { if (!this.disposed) diagHook.event?.('webglcontextlost', { renderer: this.debugName, canvas: [canvas.width, canvas.height] }); });
    canvas.addEventListener('webglcontextrestored', () => diagHook.event?.('webglcontextrestored', { renderer: this.debugName }));
  }

  // ---- public API ------------------------------------------------------------------------------------------------
  /** Loads the (2 * radius + 1)^2 squares around map square (regionX, regionY); resolves when they are uploaded. One-shot use (title scene, harness page); the game streams via RegionStreamer. */
  async loadRegion(regionX: number, regionY: number, options: LoadRegionOptions = {}): Promise<void> {
    const radius = options.radius ?? 1, plane = options.plane ?? 0;
    this.setPlane(plane);
    await this.ensureMaterials();
    options.onPhase?.('materials');
    const sx0 = regionX - radius, sy0 = regionY - radius, sx1 = regionX + radius, sy1 = regionY + radius;
    await this.data.prefetch(sx0, sy0, sx1, sy1);
    options.onPhase?.('prefetch');
    await this.data.syncTerrain(sx0, sy0, sx1, sy1);
    options.onPhase?.('terrain');
    this.env = this.data.environment(regionX, regionY); this.envTarget = undefined; this.envGoal = this.env;
    this.data.shadowLight = [...this.env.direction] as [number, number, number];
    const squares: [number, number][] = [];
    for (let sx = sx0; sx <= sx1; sx++) for (let sy = sy0; sy <= sy1; sy++) squares.push([sx, sy]);
    // centre first so the view the camera starts on is complete as early as possible
    squares.sort((a, b) => Math.hypot(a[0] - regionX, a[1] - regionY) - Math.hypot(b[0] - regionX, b[1] - regionY));
    let done = 0;
    // Squares build concurrently (centre first in the queue): the JS5 model/texture fetches of all nine overlap, and the CPU-bound
    // meshing is time-sliced, so the centre square shows as soon as its own data arrived instead of after serial round trips.
    const levels = options.allPlanes ? [0, 1, 2, 3] : [plane];
    let levelsDone = 0;
    if (options.centreFirst !== false) await this.buildLevel(squares[0][0], squares[0][1], plane); // the centre square's ground level alone first: that is what the camera starts on
    await Promise.all(squares.map(async ([sx, sy]) => {
      for (const level of levels) { await this.buildLevel(sx, sy, level); options.onLevel?.(++levelsDone, squares.length * levels.length); }
      options.onProgress?.(++done, squares.length);
    }));
    if (!this.follow) this.setCamera({ x: regionX * 64 + 32, y: regionY * 64 + 32 });
    if (options.mapNpcs !== false && !this.actorProvider) await this.spawnMapNpcs(squares, plane);
  }
  /** Map-spawned NPCs of the squares loaded by loadRegion (og.b: `n` files, current plane, type opcode 119 bit 0), shown as actors. */
  private mapNpcs = new Map<number, ActorInput[]>();
  private async spawnMapNpcs(squares: [number, number][], plane: number) {
    for (const [sx, sy] of squares) {
      const key = (sx << 8) | sy; if (this.mapNpcs.has(key)) continue;
      const list: ActorInput[] = [];
      for (const [i, n] of (await this.data.mapNpcs(sx, sy)).entries()) {
        if (n.plane !== plane) continue;
        const t = await this.actors.npcType(n.id).catch(() => undefined);
        if (!t || !(t.walkMask & 1)) continue;
        list.push({ id: `map${key}_${i}`, kind: 'npc', npcId: n.id, x: n.x, y: n.y, plane, faceDirection: (((t.spawnDirection ?? 4) + 4) & 7) * 256 });
      }
      this.mapNpcs.set(key, list);
    }
    for (const k of this.mapNpcs.keys()) if (!this.batches.has(batchKey(0, k >> 8, k & 255))) this.mapNpcs.delete(k);
    this.setActors([...this.mapNpcs.values()].flat());
  }
  /** Meshes and uploads one render level of a square unless already present (`replace`: build the new mesh first, then swap it in). Returns false when nothing was drawn. */
  async buildLevel(sx: number, sy: number, level: number, replace = false): Promise<boolean> {
    const key = batchKey(level, sx, sy);
    if (!replace && this.batches.has(key)) return true;
    if (this.disposed) return false;
    if (this.pool?.size && !this.noWorkers) {
      try { return await this.buildInWorker(sx, sy, level, key); }
      catch (e) { console.warn(`worker build ${sx}_${sy}/${level} failed, meshing on the main thread`, e); }
    }
    const seq = this.patchSeq, side: Partial<LevelSide> = {}, mesh = await this.data.buildSquare(sx, sy, level, undefined, side);
    const install = () => this.data.installSide(key, side as LevelSide);
    if (mesh.totalVertices === 0) { recycleVertexBuffer(mesh.data.buffer); this.swapEmpty(key, seq, install); return false; }
    await this.textures.prepare(mesh.data, key);
    await this.upload(mesh, seq, install);
    return true;
  }
  /** A level turned out to have nothing to draw. */
  private swapEmpty(key: number, seq: number, install: () => void) { if (this.disposed) return; this.dropBatch(key); install(); this.settlePatches(key, seq); }

  // ---- changed locs ------------------------------------------------------------------------------------------------
  /**
   * Shows the current locs of tile (x, y) on render level `level` right away: they are meshed on their own, and the ones of that tile in the
   * level's mesh are left out from the same frame on (cutTiles), together with their picking entries, animations, particles and shadows.
   * Resolves when they are on screen (or a newer change / mesh took over). The caller still queues the level: its new mesh replaces the patch.
   */
  async patchTile(level: number, x: number, y: number): Promise<void> {
    const key = batchKey(level, x >> 6, y >> 6), id = `${key}:${tileKey(x, y)}`, seq = ++this.patchSeq;
    this.patchWant.set(id, seq);
    const current = () => !this.disposed && this.patchWant.get(id) === seq && seq > (this.builtSeq.get(key) ?? 0);
    try {
      const m = await this.data.buildTile(level, x, y); if (!current()) return;
      const p: TilePatch = { x, y, level, seq, side: m.side, emitters: m.emitters };
      let shown = false;
      try {
        await Promise.all([m.wanted.length ? this.textures.prepareIds(m.wanted, p) : undefined, m.side.anim.length ? this.data.prepareAnimated?.(m.side.anim) : undefined]);
        if (!current()) return;
        if (m.totalVertices) p.batch = this.tileBatch(m, level, x >> 6, y >> 6);
        let set = this.patches.get(key); if (!set) this.patches.set(key, set = new Map());
        const old = set.get(tileKey(x, y)); if (old) this.freePatch(old);
        set.set(tileKey(x, y), p); shown = true;
        this.applyPatch(key, p);
      } finally { if (!shown) this.textures.release(p); }
    } finally { if (this.patchWant.get(id) === seq) this.patchWant.delete(id); }
  }
  private tileBatch(m: TileMesh, level: number, sx: number, sy: number): Batch {
    const gl = this.gl, vbo = gl.createBuffer()!, f = new Float32Array(m.data.buffer), cells: MeshCell[] = [];
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW);
    for (const [first, end, alpha] of [[0, m.opaqueVertices, false], [m.opaqueVertices, m.totalVertices, true]] as const) {
      if (first === end) continue;
      const c: MeshCell = { first, count: end - first, alpha, x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9, z0: 1e9, z1: -1e9 };
      for (let v = first; v < end; v++) { const w = v * (VERTEX_STRIDE / 4); c.x0 = Math.min(c.x0, f[w]); c.x1 = Math.max(c.x1, f[w]); c.y0 = Math.min(c.y0, f[w + 1]); c.y1 = Math.max(c.y1, f[w + 1]); c.z0 = Math.min(c.z0, f[w + 2]); c.z1 = Math.max(c.z1, f[w + 2]); }
      cells.push(c);
    }
    const mesh: SquareMesh = { sx, sy, plane: level, originX: sx * 64, originY: sy * 64, data: new Uint8Array(0), opaqueVertices: m.opaqueVertices, totalVertices: m.totalVertices, minY: Math.min(...cells.map(c => c.y0)), maxY: Math.max(...cells.map(c => c.y1)), diagnostics: [] };
    return { mesh, vao: this.worldVao(vbo), vbo, cells, level, vboBytes: m.data.byteLength, eboBytes: 0, roofVersion: -1 };
  }
  /** Brings everything besides the vertices in line with a patch: what it replaces is what the level's mesh (or an older patch) put there. */
  private applyPatch(key: number, p: TilePatch) {
    const old = this.data.replaceTileSide(key, p.x, p.y, p.side);
    if (p.level === 0) this.shadows.change(p.x >> 6, p.y >> 6, old.filter(l => l.shadow), p.side.pick.filter(l => l.shadow));
    if (this.q.particles) void this.particles.setTile(key, tileKey(p.x, p.y), p.emitters, p.level).then(() => this.particles.setRoofState(this.plane, this.roofHidden));
    this.cutKeys.add(key);
  }
  private freePatch(p: TilePatch) {
    this.textures.release(p);
    if (p.batch) { this.gl.deleteBuffer(p.batch.vbo); this.gl.deleteVertexArray(p.batch.vao); p.batch = undefined; }
  }
  /** A new mesh of a level is on screen, built from the state at `seq`: patches it includes go, later ones apply to it. */
  private settlePatches(key: number, seq: number) {
    this.builtSeq.set(key, seq);
    const set = this.patches.get(key); if (!set) return;
    for (const [tile, p] of set) if (p.seq <= seq) { this.freePatch(p); set.delete(tile); } else this.applyPatch(key, p);
    if (!set.size) this.patches.delete(key);
    this.cutKeys.add(key);
  }
  private dropPatches(key: number) {
    for (const p of this.patches.get(key)?.values() ?? []) this.freePatch(p);
    this.patches.delete(key); this.builtSeq.delete(key); this.cutKeys.delete(key);
    for (const id of [...this.patchWant.keys()]) if (id.startsWith(`${key}:`)) this.patchWant.delete(id);
  }
  /** Before drawing: leaves the patched tiles' own locs out of their level meshes. */
  private cutPatched() {
    for (const key of this.cutKeys) {
      const b = this.batches.get(key), set = this.patches.get(key); if (!b?.triTags) continue;
      let tiles: Uint8Array | undefined;
      if (set) { tiles = new Uint8Array(4096); for (const p of set.values()) tiles[(p.x & 63) | ((p.y & 63) << 6)] = 1; }
      time('scene.cutTiles', () => cutTiles(b.cells, b.triTags!, tiles, b.roofBits));
    }
    this.cutKeys.clear();
  }
  /** Scene workers (src/workers) or undefined (main-thread meshing); `noWorkers` forces the main-thread path (parity checks). */
  readonly pool?: ScenePool;
  private poolClient = 0;
  /** worker build timings (ms, summed): build = request to result (queueing + worker), worker = inside the worker, tex = atlas prepare, upload = GPU upload */
  readonly workerStats = { builds: 0, buildMs: 0, workerMs: 0, ioMs: 0, texMs: 0, uploadMs: 0 };
  noWorkers = false;
  /** Concurrent level builds the streamer may run: one per worker. */
  get buildConcurrency(): number { return this.pool?.size && !this.noWorkers ? this.pool.size : 1; }
  /**
   * buildLevel through a worker: the worker meshes and cell-orders the level from the state the main thread sends; here only its side
   * outputs are installed (picking, animated locs, loc deps), the atlas layers are prepared and the buffer is uploaded time-sliced.
   */
  private async buildInWorker(sx: number, sy: number, level: number, key: number): Promise<boolean> {
    const d = this.data, sq = (sx << 8) | sy, vars = d.options.vars?.();
    await d.effectivePlacements(sx, sy); // the static placements setLive compares against (main thread)
    if (level === 0) await d.ensureWaterTable();
    const seq = this.patchSeq; // changes asked for up to here are in the live locs read next
    const state: BuildState = { key: d.placementKeys.has(sq) ? d.placementKeys.get(sq) : d.options.keys?.get(sq), live: d.liveEntries(sx, sy), border: await d.borderOccluders(sx, sy), dyn: d.dynamicInputs(sx, sy), varps: vars?.varps ?? new Map(), varbits: vars?.varbits ?? new Map(),
      animForce: [...d.animForce], shadows: d.shadows, groundDecor: d.groundDecor, underwaterScene: d.underwaterScene, shadowLight: d.shadowLight, materials: !!d.options.materials };
    const t0 = performance.now();
    const { result: r, slot } = await this.pool!.build(this.poolClient, sx, sy, level, state);
    const t1 = performance.now(), ws = this.workerStats; ws.builds++; ws.buildMs += t1 - t0; ws.workerMs += r.ms; ws.ioMs += r.ioMs ?? 0;
    if (r.anim?.some(a => a.contour?.bed)) { const bed = d.bedScene(); await bed.prefetch(sx, sy, sx, sy); await bed.syncTerrain(sx, sy, sx, sy); }
    const side = time('pool.install', () => unpackBuild(d, r, this.meshLimbo)), install = () => d.installSide(key, side); // together with the new mesh
    if (!r.mesh) { this.swapEmpty(key, seq, install); return false; }
    const mesh: SquareMesh = { ...r.mesh };
    await this.textures.prepareIds(r.wanted ?? [], key);
    const t2 = performance.now(); ws.texMs += t2 - t1;
    await this.uploadCells(mesh, r.mesh.data, r.cells!, r.triTags, buf => this.pool!.recycle(slot, buf), seq, install);
    ws.uploadMs += performance.now() - t2;
    return true;
  }
  /**
   * Loc meshes the main thread dropped (pruneLocMeshes) while worker builds that may still reference them were in flight; released once
   * those builds answered (the workers were told to resend them before any later build).
   */
  private meshLimbo = new Map<string, import('../scene/region.ts').LocMesh>();
  /** main-thread loc meshes kept for picking before unreferenced ones are dropped (worker builds; a main-thread build recreates them) */
  static meshCacheLimit = 6000;
  private pruneMeshes() {
    const pool = this.pool; if (!pool || this.data.cachedMeshes <= SceneRenderer.meshCacheLimit || this.meshLimbo.size) return;
    const dropped = this.data.pruneLocMeshes(); if (!dropped.size) return;
    for (const [k, m] of dropped) this.meshLimbo.set(k, m);
    pool.forget(this.poolClient, [...dropped.keys()]);
    void pool.inflightDone().then(() => { for (const k of dropped.keys()) this.meshLimbo.delete(k); });
  }
  hasSquare(sx: number, sy: number, level = 0) { return this.batches.has(batchKey(level, sx, sy)); }
  /** Radial draw reach of the current quality/view settings in tiles (the far plane + 512 units; cells beyond it are never drawn). */
  get reachTiles(): number { const q = this.q, vs = this.viewSettings; return (Math.min(SCENE_TILES, budget.maxDrawTiles, vs.drawDistanceTiles ?? q.drawDistanceTiles) * 128 + 512) / 128; }
  /** Squares (any level) currently on the GPU, as `sx << 8 | sy`. */
  loadedSquares(): number[] { return [...new Set([...this.batches.keys()].map(k => k & 0xffff))]; }
  /** Frees every level mesh of a square, its shadow map and its decode caches. */
  removeSquare(sx: number, sy: number) {
    for (let level = 0; level < 4; level++) { this.dropBatch(batchKey(level, sx, sy)); this.dropPatches(batchKey(level, sx, sy)); }
    this.shadows.remove((sx << 8) | sy);
    this.squareLights.delete((sx << 8) | sy);
    this.data.evictSquare(sx, sy);
    this.pruneMeshes();
  }
  private dropBatch(key: number, release = true) {
    const b = this.batches.get(key); if (!b) return;
    this.gl.deleteBuffer(b.vbo); this.gl.deleteVertexArray(b.vao); if (b.ebo) this.gl.deleteBuffer(b.ebo);
    this.freeLights(b.lights);
    this.batches.delete(key); this.roofDirty = true; if (release) { this.textures.release(key); this.particles.removeSquare(key); }
  }
  /** The player's plane: ground queries, picking and roof removal follow it. */
  private locAnimator?: LocAnimator;
  /** The attached game effects, else (title scenes) a LocAnimator for the scene's animated locs (they are not in the baked meshes). */
  private fx() {
    if (this.effects) { if (this.locAnimator) { this.locAnimator.dispose(); this.locAnimator = undefined; } return this.effects; }
    if (!this.locAnimator && this.data.animLocs.size) this.locAnimator = new LocAnimator(this.gl, this.data, this.textures, this.data.cache, () => (this.freeCamera ? { x: this.freeCamera.x, z: this.freeCamera.z } : undefined), () => this.plane);
    return this.locAnimator;
  }
  setPlane(plane: number) { if (plane === this.plane) return; this.plane = plane; this.data.viewPlane = plane; this.roofDirty = true; }
  get currentPlane() { return this.plane; }
  /** Sets the lighting/fog record of the square the player stands in. */
  setEnvironment(sx: number, sy: number) {
    this.envPending = [sx, sy];
    this.applyEnvironment();
  }
  /** The square asked for while its terrain was still loading (a teleport): retried every frame. */
  private envPending: [number, number] | undefined;
  private applyEnvironment() {
    const square = this.envPending;
    if (!square || !this.data.hasTerrain(square[0] * 64, square[1] * 64)) return;
    this.envPending = undefined;
    const target = this.data.environment(square[0], square[1]);
    if (target === this.envGoal) return; this.envGoal = target;
    // uba.a: the lighting/fog record changes linearly over 5000 ms (ii.b(5000, ...) when the player crosses into another square)
    this.envFrom = this.env; this.envTarget = target; this.envStart = performance.now();
    this.data.shadowLight = [...target.direction] as [number, number, number];
  }
  private envFrom: RegionEnvironment = DEFAULT_ENV; private envTarget: RegionEnvironment | undefined; private envStart = 0; private envGoal: RegionEnvironment | undefined;
  private blendEnvironment(now: number) {
    this.applyEnvironment();
    const to = this.envTarget; if (!to) return;
    const f = Math.min(1, (now - this.envStart) / ENV_BLEND_MS), from = this.envFrom;
    if (f >= 1) { this.env = to; this.envTarget = undefined; return; }
    const mixRgb = (a: number, b: number) => { let o = 0; for (const sh of [16, 8, 0]) o |= Math.round(((a >> sh) & 255) * (1 - f) + ((b >> sh) & 255) * f) << sh; return o; };
    const m = (a: number, b: number) => a + (b - a) * f;
    this.env = { sunColor: mixRgb(from.sunColor, to.sunColor), ambient: m(from.ambient, to.ambient), sun: m(from.sun, to.sun), back: m(from.back, to.back),
      direction: [m(from.direction[0], to.direction[0]), m(from.direction[1], to.direction[1]), m(from.direction[2], to.direction[2])],
      fogColor: mixRgb(from.fogColor, to.fogColor), fogDensity: m(from.fogDensity, to.fogDensity), sky: to.sky };
  }
  /** GPU / cache memory counters for diagnostics (bytes are vertex + index buffers; shadow maps and the texture atlas are counted separately). */
  memory() {
    let vertexBytes = 0, indexBytes = 0, vertices = 0;
    for (const b of this.batches.values()) { vertexBytes += b.vboBytes; indexBytes += b.eboBytes; vertices += b.mesh.totalVertices; }
    for (const set of this.patches.values()) for (const p of set.values()) vertexBytes += p.batch?.vboBytes ?? 0;
    for (const b of this.batches.values()) vertexBytes += b.lights?.bytes ?? 0;
    return { batches: this.batches.size, squares: this.loadedSquares().length, vertices, vertexBytes, indexBytes, ...this.data.cacheStats(), meshLimbo: this.meshLimbo.size,
      atlasLayers: this.textures.layerOf.size, pickLevels: this.data.pickLocs.size, animLevels: this.data.animLocs.size, workers: this.pool?.size ?? 0 };
  }
  /** Approximate byte sizes this renderer allocated (src/debug/memory.ts). */
  memoryDetail(): RendererMemory {
    const m = this.memory(), w = this.canvas.width, h = this.canvas.height, sh = this.shadows.bytes();
    return { caches: { ...this.data.cacheStats(), meshLimbo: this.meshLimbo.size, pickLevels: this.data.pickLocs.size }, name: this.debugName, running: this.raf !== 0, canvas: [w, h], vertexBytes: m.vertexBytes, indexBytes: m.indexBytes, atlasBytes: this.textures.gpuBytes(),
      msaaBytes: this.msaaFbo ? this.fboSize[0] * this.fboSize[1] * Math.max(1, this.fboSamples) * 8 : 0, backbufferBytes: w * h * 8, shadowBytes: sh.gpu + sh.cpu, squares: m.squares, batches: m.batches };
  }
  /** label in memory reports ('title', 'game', ...) */
  debugName = 'scene';
  /** Drops all loaded squares (e.g. before loading a different area). */
  clear() { for (const k of [...this.batches.keys()]) this.dropBatch(k); for (const k of new Set([...this.patches.keys(), ...this.builtSeq.keys()])) this.dropPatches(k); this.patchWant.clear(); this.shadows.clear(); this.squareLights.clear(); }
  /** Loads the material table and floor definitions every square build needs. */
  async prepare(): Promise<void> { await this.ensureMaterials(); await this.data.floors(); }
  /** The material table (archive 26) drives water, floor/model blanch and brightness; loaded from the cache when not supplied. */
  private ensureMaterials(): Promise<void> {
    if (this.data.options.materials) return Promise.resolve();
    return this.materialsLoad ??= (async () => {
      try { const m = MaterialTable.decode((await this.data.cache.files(26, 0)).get(0)!); this.data.options.materials = m; this.textures.materials = m; }
      catch (e) { console.warn('material table', e); }
    })();
  }

  setCamera(patch: Partial<CameraState>) {
    Object.assign(this.camera, patch);
    this.camera.pitch = Math.max(0.1, Math.min(1.45, this.camera.pitch));
    this.camera.distance = Math.max(150, Math.min(4000, this.camera.distance));
  }
  getCamera(): CameraState { return { ...this.camera }; }
  /** Follow a moving point (tile coordinates, fractional); pass undefined to stop. */
  setFollow(fn: (() => { x: number; y: number } | undefined) | undefined) { this.follow = fn; }
  /** Ground height (scene units, up positive) at a fractional tile coordinate. */
  heightAt(tileX: number, tileY: number): number { return -this.data.groundHeight(tileX * 128, tileY * 128); }
  /**
   * Canvas CSS-pixel coordinates (relative to the canvas top-left) -> world tile under that pixel (ray vs terrain), or
   * undefined when the ray misses the loaded ground. Uses the matrices of the last rendered frame.
   */
  screenToTile(px: number, py: number): { x: number; y: number; plane: number; fx: number; fy: number } | undefined {
    const inv = invert(this.viewProj); if (!inv) return undefined;
    const cw = this.canvas.clientWidth || this.canvas.width, ch = this.canvas.clientHeight || this.canvas.height;
    const nx = (px / cw) * 2 - 1, ny = 1 - (py / ch) * 2;
    const unproject = (z: number) => { const x = inv[0] * nx + inv[4] * ny + inv[8] * z + inv[12], y = inv[1] * nx + inv[5] * ny + inv[9] * z + inv[13], zz = inv[2] * nx + inv[6] * ny + inv[10] * z + inv[14], w = inv[3] * nx + inv[7] * ny + inv[11] * z + inv[15]; return [x / w, y / w, zz / w]; };
    const a = unproject(-1), b = unproject(1);
    const dir = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = Math.hypot(dir[0], dir[1], dir[2]);
    let t0 = 0; const step = 24, max = len;
    let prev = a[1] - -this.data.groundHeight(a[0], -a[2]);
    for (let t = step; t <= max; t += step) {
      const k = t / len, x = a[0] + dir[0] * k, y = a[1] + dir[1] * k, z = a[2] + dir[2] * k;
      const d = y - -this.data.groundHeight(x, -z);
      if (d <= 0 && prev > 0) {
        let lo = t0 = t - step, hi = t; // refine by bisection
        for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2, km = mid / len; const dm = a[1] + dir[1] * km - -this.data.groundHeight(a[0] + dir[0] * km, -(a[2] + dir[2] * km)); if (dm > 0) lo = mid; else hi = mid; }
        const kk = hi / len, wx = (a[0] + dir[0] * kk) / 128, wy = -(a[2] + dir[2] * kk) / 128;
        return { x: Math.floor(wx), y: Math.floor(wy), plane: this.plane, fx: wx, fy: wy };
      }
      prev = d;
    }
    return undefined;
  }
  /** Matrices of the last rendered frame for model-accurate picking (src/pick). */
  pickView(): { viewProj: Float32Array; width: number; height: number; near: number; focal: number; plane: number } {
    const height = this.canvas.clientHeight || this.canvas.height;
    return { viewProj: this.viewProj, width: this.canvas.clientWidth || this.canvas.width, height, near: 20, focal: this.proj[5] * height / 2, plane: this.plane };
  }
  /** World position (fractional tile coordinates; height in scene units above ground, default 0) -> canvas CSS pixels, or undefined when behind the camera.
   *  `tile`: the tile whose ground is meant when the position is on its edge (outlines: the far corners of a bridge tile are on the deck). */
  tileToScreen(tileX: number, tileY: number, height = 0, tile?: { x: number; y: number }): { x: number; y: number } | undefined {
    const g = -this.data.groundHeight(tileX * 128, tileY * 128, tile?.x, tile?.y), m = this.viewProj;
    const x = tileX * 128, y = g + height, z = -tileY * 128;
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw <= 0) return undefined;
    const cwid = this.canvas.clientWidth || this.canvas.width, chei = this.canvas.clientHeight || this.canvas.height;
    return { x: (cx / cw * 0.5 + 0.5) * cwid, y: (0.5 - cy / cw * 0.5) * chei };
  }
  /** Replaces the rendered actor set (players and NPCs); cheap to call every frame. See ActorInput. */
  setActors(list: readonly ActorInput[]) { this.actors.setActors(list, performance.now()); }
  /** Per-frame provider alternative to setActors: called at the start of every render(). */
  setActorProvider(fn: (() => readonly ActorInput[]) | undefined) { this.actorProvider = fn; }
  /**
   * Top-down north-up minimap of the loaded squares centred on a world tile, `sizePx` square, `pxPerTile` pixels per tile
   * (the original fixed minimap uses 4). Async because wall locs are resolved from the cache. Draw it rotated by the camera yaw.
   */
  mapIcons(sx: number, sy: number) { return squareMapIcons(this.data, sx, sy, this.plane); }
  renderMinimap(centerTileX: number, centerTileY: number, sizePx: number, pxPerTile = 4): Promise<HTMLCanvasElement> { const data = this.data, plane = this.plane; const base = sizePx === 64 * pxPerTile && centerTileX % 64 === 32 && centerTileY % 64 === 32 ? this.renderTopDown(Math.floor(centerTileX / 64), Math.floor(centerTileY / 64), pxPerTile) : undefined; return Promise.resolve(base).then(async b => renderMinimap(data, centerTileX, centerTileY, sizePx, pxPerTile, plane, b && await this.addOpenLevels(b, centerTileX - 32, centerTileY - 32, pxPerTile, plane))); }
  /** vi.a: tiles with plane-0 flag 2 show the ground of every level from the player's plane up, the higher over the lower. */
  private async addOpenLevels(base: HTMLCanvasElement, x0: number, y0: number, n: number, plane: number): Promise<HTMLCanvasElement> {
    const open: [number, number][] = [];
    for (let i = 0; i < 64; i++) for (let j = 0; j < 64; j++) if (this.data.tileFlags(0, x0 + i, y0 + j) & 2) open.push([i * n, (63 - j) * n]);
    if (open.length) for (let level = plane + 1; level < 4; level++) { const c = await this.renderTopDown(x0 >> 6, y0 >> 6, n, level); if (c) for (const [x, y] of open) base.getContext('2d')!.drawImage(c, x, y, n, n, x, y, n, n); }
    return base;
  }
  setQuality(q: Quality) { this.quality = q; this.qCache = undefined; if (this.lastSize) this.resize(...this.lastSize); }
  /**
   * The user's Custom Graphics Options (fog, water detail, lighting detail, scenery shadows, anti-aliasing: src/render/options.ts) layered on the
   * quality preset. Only the HD (`high`) preset honours them; Safe mode keeps its fixed look. The lean profile's draw-distance cap is untouched.
   */
  setOptions(o: Partial<QualitySettings>) { this.options = o; this.qCache = undefined; }
  options: Partial<QualitySettings> = {};
  private qCache?: QualitySettings;
  /** The settings in effect: the preset plus the user's options (cached; rebuilt when either changes). */
  get q(): QualitySettings { return this.qCache ??= this.quality === 'high' ? { ...QUALITY.high, ...this.options } : QUALITY[this.quality]; }
  /** Rendering rate limit in frames per second (CPU usage option); 0 = every display frame. Game logic keeps its own clock (it gets the elapsed time). */
  frameCap = 0;
  /** Keeps the last picture on screen (the canvas is not drawn, so the browser keeps compositing its last frame) while a new place loads. */
  frozen = false;
  get environment(): RegionEnvironment { return this.env; }

  private lastSize?: [number, number, number];
  resize(width: number, height: number, dpr = 1) {
    this.lastSize = [width, height, dpr];
    const k = this.q.renderScale;
    let w = Math.max(1, Math.floor(width * dpr * k)), h = Math.max(1, Math.floor(height * dpr * k));
    // Fill-rate guard: a full-window Retina backbuffer (e.g. 5120x2880 = 14.7 MP with MSAA x4 on the title screen) costs far more than it adds;
    // beyond MAX_BACKBUFFER_PIXELS the canvas is rendered smaller and upscaled by the browser. Fixed-mode game viewports (<= ~4.3 MP) are untouched.
    const over = Math.sqrt(MAX_BACKBUFFER_PIXELS / (w * h)); if (over < 1) { w = Math.max(1, Math.floor(w * over)); h = Math.max(1, Math.floor(h * over)); }
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; } // clears the picture: a frozen view turns black until the new place is ready
  }
  start() { const loop = (t: number) => { this.raf = requestAnimationFrame(loop); if (this.frameCap > 0 && this.lastFrame && t - this.lastFrame < 1000 / this.frameCap - 2) return; const dt = this.lastFrame ? t - this.lastFrame : 16; this.lastFrame = t; this.onFrame?.(dt); if (!this.frozen) this.render(t); }; this.raf = requestAnimationFrame(loop); }
  stop() { cancelAnimationFrame(this.raf); this.raf = 0; }
  disposed = false;
  /**
   * Frees everything this renderer holds: its GL context (every buffer / texture / render target, by losing the context), the scene
   * workers' copy of its scene (pool client) and its decode caches. The canvas cannot get a new WebGL context afterwards (use a new one).
   */
  dispose() {
    if (this.disposed) return; this.disposed = true;
    this.stop(); liveRenderers.delete(this);
    this.onFrame = undefined; this.cameraHook = undefined; this.onDrawActors = undefined;
    try { this.clear(); } catch { /* context already lost */ }
    if (this.pool) { this.pool.dispose(this.poolClient); this.data.onEvict = undefined; }
    this.meshLimbo.clear(); this.mapNpcs.clear();
    try { this.data.releaseCaches(); } catch { /* best effort */ }
    try { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* unsupported */ }
    this.canvas.width = this.canvas.height = 1;
  }

  // ---- internals ---------------------------------------------------------------------------------------------------
  private compile() {
    const gl = this.gl;
    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, WORLD_VERT)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, WORLD_FRAG));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
    this.program = p;
    for (const n of ['u_viewProj', 'u_origin', 'u_groundOrigin', 'u_yaw', 'u_tilt', 'u_decal', 'u_eye', 'u_wrap', 'u_forward', 'u_shadow', 'u_shadowSize', 'u_mode', 'u_sunDir', 'u_sunColor', 'u_ambient', 'u_sun', 'u_back', 'u_fogColor', 'u_fogNear', 'u_fogFar', 'u_fogCurve', 'u_fogSmooth', 'u_time', 'u_pass', 'u_tex', 'u_params', 'u_layerMap', 'u_texEnabled', 'u_debug', 'u_alphaCoverage', 'u_waterFx', 'u_waterNormals', 'u_sky', 'u_waterTable', 'u_lightPass', 'u_lightColor', 'u_dynCount', 'u_dynLight', 'u_dynColor']) this.uniforms[n] = gl.getUniformLocation(p, n);
  }

  private async upload(mesh: SquareMesh, seq: number, install: () => void) {
    this.textures.remap(mesh.data); // material ids -> atlas layers (+1), 0 = none
    const built = mesh.data, { data, cells, triTags } = await bucketIntoCells(mesh.data, mesh.opaqueVertices, mesh.totalVertices, mesh.tags);
    recycleVertexBuffer(built.buffer); // the builder's concatenation (pooled, scene/mesh.ts): consumed by the cell reorder
    await this.uploadCells(mesh, data, cells, triTags, recycleVertexBuffer, seq, install);
  }
  /** Vertex array of a buffer in the static layout (scene/mesh.ts). */
  private worldVao(vbo: WebGLBuffer): WebGLVertexArrayObject {
    const gl = this.gl, vao = gl.createVertexArray()!, S = VERTEX_STRIDE;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, S, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.BYTE, true, S, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, S, 16);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, S, 20);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 2, gl.FLOAT, false, S, 24);
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 2, gl.UNSIGNED_SHORT, false, S, 32);
    gl.bindVertexArray(null);
    return vao;
  }
  /** Upload budget per task (ms of bufferSubData before yielding): a frame never waits on more than one chunk. */
  static uploadSliceMs = 2;
  /** GPU upload of a cell-ordered level buffer (time-sliced chunks) and the atomic swap of the level's batch. `recycle` takes the CPU copy afterwards; `install` runs with the swap. */
  private async uploadCells(mesh: SquareMesh, data: Uint8Array, cells: MeshCell[], triTags: Uint16Array | undefined, recycle: (b: ArrayBufferLike) => void, seq: number, install: () => void) {
    if (this.disposed) { recycle(data.buffer); return; } // a build that finished after dispose()
    const gl = this.gl, key = batchKey(mesh.plane, mesh.sx, mesh.sy);
    mesh.data = data; mesh.tags = undefined;
    const lit = this.q.lights && !budget.lowMemory && triTags ? await this.bakeSquareLights(mesh, data, triTags) : undefined;
    if (this.disposed) { recycle(data.buffer); return; }
    const vbo = gl.createBuffer()!;
    // chunked upload: one multi-MB bufferData stalls the main thread (and the GPU process) for tens of ms
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.STATIC_DRAW);
    const CHUNK = 1 << 20;
    for (let off = 0; off < data.byteLength; off += CHUNK) { gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferSubData(gl.ARRAY_BUFFER, off, data, off, Math.min(CHUNK, data.byteLength - off)); if (off + CHUNK < data.byteLength) await slice(SceneRenderer.uploadSliceMs); }
    const vao = this.worldVao(vbo), lights = lit && this.uploadLights(vao, lit.set, lit.baked);
    this.dropBatch(key, false); // the replacement keeps the pins its prepare() just took
    if (this.q.particles) void this.particles.setSquare(key, mesh.emitters, mesh.plane).then(() => this.particles.setRoofState(this.plane, this.roofHidden));
    const vboBytes = data.byteLength; mesh.data = new Uint8Array(0); // the GPU owns the vertices now; keep no CPU copy
    recycle(data.buffer); // bufferSubData copied it
    this.batches.set(key, { mesh, vao, vbo, cells, level: mesh.plane, triTags, vboBytes, eboBytes: 0, roofVersion: -1, lights });
    this.roofDirty = true;
    if (mesh.shadow) { this.shadows.add(mesh.sx, mesh.sy, mesh.shadow, mesh.shadowLight!); mesh.shadow = undefined; }
    install();
    this.settlePatches(key, seq);
  }

  // ---- point lights -------------------------------------------------------------------------------------------------
  /** main-thread time spent baking lights, ms summed (diagnostics) */
  lightBakeMs = 0;
  /** option 'Flickering effects' (6008): off holds every light at its waveform's full value */
  flicker = true;
  /** lights of the loaded squares (all planes), for the models that move over them */
  private squareLights = new Map<number, SquareLights>();
  private lightConfigs?: Promise<Map<number, Uint8Array> | undefined>;
  private async bakeSquareLights(mesh: SquareMesh, data: Uint8Array, triTags: Uint16Array): Promise<{ set: SquareLights; baked: BakedLights } | undefined> {
    const d = this.data, { sx, sy } = mesh, near = new Map<number, readonly MapLight[] | undefined>();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) near.set(((sx + dx) << 8) | (sy + dy), (await d.terrain(sx + dx, sy + dy))?.lights);
    const world: LightWorld = { height: (p, x, y) => d.height(p, x, y), lights: (x, y) => near.get((x << 8) | y) };
    if (![...near.values()].some(Boolean)) { this.squareLights.delete((sx << 8) | sy); return undefined; }
    const configs = await (this.lightConfigs ??= d.cache.files(2, 31).catch(() => { this.lightConfigs = undefined; return undefined; }));
    const set = SquareLights.build(world, sx, sy, configs);
    if (!set) { this.squareLights.delete((sx << 8) | sy); return undefined; }
    this.squareLights.set((sx << 8) | sy, set);
    const job = bakeLights(set, world, data, triTags, mesh.originX, mesh.originY, mesh.plane);
    let start = performance.now();
    for (;;) {
      const step = job.next(), now = performance.now();
      if (step.done) { this.lightBakeMs += now - start; return { set, baked: step.value }; }
      if (now - start >= SceneRenderer.uploadSliceMs) { this.lightBakeMs += now - start; await slice(); start = performance.now(); }
    }
  }
  private uploadLights(worldVao: WebGLVertexArrayObject, set: SquareLights, baked: BakedLights): BatchLights | undefined {
    const gl = this.gl, out: BatchLights = { set, bytes: 0 };
    if (baked.models) {
      out.attr = gl.createBuffer()!; out.bytes += baked.models.byteLength;
      gl.bindVertexArray(worldVao); gl.bindBuffer(gl.ARRAY_BUFFER, out.attr); gl.bufferData(gl.ARRAY_BUFFER, baked.models, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, baked.slots, gl.UNSIGNED_SHORT, false, 0, 0); // unused components read (0, 0, 1): kind 0
    }
    if (baked.groundVertices) {
      const vao = gl.createVertexArray()!, vbo = gl.createBuffer()!; out.bytes += baked.ground.byteLength;
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, baked.ground, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, GROUND_LIGHT_STRIDE, 0);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, GROUND_LIGHT_STRIDE, 12);
      out.ground = { vao, vbo, count: baked.groundVertices };
    }
    gl.bindVertexArray(null);
    return out.attr || out.ground ? out : undefined;
  }
  private freeLights(l: BatchLights | undefined) {
    if (!l) return;
    if (l.attr) this.gl.deleteBuffer(l.attr);
    if (l.ground) { this.gl.deleteBuffer(l.ground.vbo); this.gl.deleteVertexArray(l.ground.vao); }
  }
  private dynPos = new Float32Array(16); private dynColor = new Float32Array(12); private dynCount = 0;
  /** Sets the lights of the tile under a model at scene position (x, z GL) for the following draws; `eye` for camera-relative space. */
  private setDynamicLights(x: number, z: number, cycle: number, ex: number, ey: number, ez: number) {
    const north = -z, set = this.squareLights.get((Math.floor(x / 8192) << 8) | Math.floor(north / 8192));
    const list = set?.at(this.plane, ((x >> 7) & 63) | (((north >> 7) & 63) << 6));
    const n = list && this.q.lights ? Math.min(LIGHT_SLOTS, list.length) : 0;
    if (!n && !this.dynCount) return;
    this.dynCount = n;
    const gl = this.gl, u = this.uniforms;
    gl.uniform1i(u.u_dynCount, n);
    if (!n) return;
    const colours = set!.animate(cycle, this.flicker);
    for (let i = 0; i < n; i++) {
      const l = set!.placed[list![i]];
      this.dynPos[i * 4] = l.x - ex; this.dynPos[i * 4 + 1] = -l.h - ey; this.dynPos[i * 4 + 2] = -l.north - ez; this.dynPos[i * 4 + 3] = l.radius * l.radius;
      this.dynColor.set(colours.subarray(l.kind * 3, l.kind * 3 + 3), i * 3);
    }
    gl.uniform4fv(u.u_dynLight, this.dynPos); gl.uniform3fv(u.u_dynColor, this.dynColor);
  }

  // ---- roof removal -----------------------------------------------------------------------------------------------
  /**
   * Recomputes the hidden roof tiles when the player tile / camera tile / plane / loaded squares changed and brings every batch in line before
   * this frame draws, as the original decides them per frame (mn.a). Never deferred: a frame drawn with the previous index ranges showed the
   * ceiling after a level was meshed again (flour bin, hopper controls), and the floors above, or none, after a plane change (stairs).
   */
  private updateRoofs(eye: readonly number[]) {
    const c = this.camera, px = Math.floor(c.x), py = Math.floor(c.y), ex = Math.floor(eye[0] / 128), ey = Math.floor(-eye[2] / 128);
    const key = `${this.roofRemoval ? 1 : 0}|${this.plane}|${px},${py}|${c.pitch < 0.98 ? `${ex},${ey}` : ''}`;
    if (key === this.roofKey && !this.roofDirty) return;
    this.roofKey = key; this.roofDirty = false;
    const d = this.data;
    const hidden = this.roofRemoval ? hiddenRoofTiles({ plane: this.plane, flags: (p, x, y) => d.tileFlags(p, x, y), loaded: (x, y) => d.hasTerrain(x, y), player: { x: px, y: py }, camera: { x: ex, y: ey }, pitch: c.pitch }) : undefined;
    // the plane counts too: the same tiles hide other levels
    if (!sameTiles(hidden, this.roofHidden) || this.roofPlane !== this.plane || this.roofVersion === 0) this.roofVersion++;
    this.roofHidden = hidden; this.roofPlane = this.plane;
    for (const b of this.batches.values()) if (b.roofVersion !== this.roofVersion) this.applyBatchRoof(b);
  }
  private roofPlane = -1;
  private applyBatchRoof(b: Batch) {
    const gl = this.gl, hidden = b.level > this.plane && b.triTags ? this.roofHidden : undefined;
    const bitmap = hidden && roofBitmap(hidden, b.mesh.originX, b.mesh.originY, b.mesh.footprints);
    const indices = roofRanges(b.cells, b.triTags, bitmap);
    if (indices?.length) {
      gl.bindVertexArray(b.vao);
      b.ebo ??= gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.ebo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.DYNAMIC_DRAW);
      gl.bindVertexArray(null);
      b.eboBytes = indices.byteLength;
    }
    b.roofVersion = this.roofVersion; b.roofBits = bitmap;
    const key = batchKey(b.level, b.mesh.sx, b.mesh.sy); if (this.patches.has(key)) this.cutKeys.add(key);
  }

  private ensureTarget(w: number, h: number, samples: number) {
    const gl = this.gl;
    if (samples === 0) return;
    if (this.msaaFbo && this.fboSize[0] === w && this.fboSize[1] === h && this.fboSamples === samples) return;
    if (this.msaaFbo) { gl.deleteFramebuffer(this.msaaFbo); gl.deleteRenderbuffer(this.msaaColor!); gl.deleteRenderbuffer(this.msaaDepth!); }
    const max = gl.getParameter(gl.MAX_SAMPLES) as number, n = Math.min(samples, max);
    this.msaaFbo = gl.createFramebuffer()!; this.msaaColor = gl.createRenderbuffer()!; this.msaaDepth = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msaaColor); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.RGBA8, w, h);
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msaaDepth); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.DEPTH_COMPONENT24, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaaFbo);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.msaaColor);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.msaaDepth);
    this.fboSize = [w, h]; this.fboSamples = samples;
  }

  /**
   * Test aid (`?debug&draw=N`, docs/testing-headless.md): draw the 3D picture at most N times a second, 0 = only until the first picture is up.
   * Everything else still runs every frame (actors, effects, camera, matrices, roofs), so picking and clicks are unchanged. Undefined = every frame.
   */
  drawFps?: number;
  private lastDraw = -Infinity;
  render(timeMs = performance.now()) {
    const gl = this.gl, q = this.q, t0 = performance.now();
    const w = this.canvas.width, h = this.canvas.height;
    const skip = this.drawFps !== undefined && this.stats.drawCalls > 0 && (this.drawFps <= 0 || timeMs - this.lastDraw < 1000 / this.drawFps);
    if (!skip) {
      this.lastDraw = timeMs;
      this.ensureTarget(w, h, q.msaa);
      gl.bindFramebuffer(gl.FRAMEBUFFER, q.msaa ? this.msaaFbo! : null);
      gl.viewport(0, 0, w, h);
    }
    this.blendEnvironment(timeMs);
    const env = this.env;
    // The 623 GL path draws no sky backdrop: clear colour = fog colour (kga.ja / ms.b). The region's six sky materials only form the
    // reflection cube of water and environment-mapped materials (kga.a(IIIIII) -> hg/sa, used by the water shaders dca/em/mea).
    const fogOpt = this.viewSettings.fogOptions ?? FOG_DEFAULTS;
    const fog = fogOpt.color >= 0 ? fogOpt.color : env.fogColor;
    const clear: [number, number, number] = [((fog >> 16) & 255) / 255, ((fog >> 8) & 255) / 255, (fog & 255) / 255];
    if (!skip) {
      gl.clearColor(clear[0], clear[1], clear[2], 1); gl.clearDepth(1);
      gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }

    if (this.actorProvider) this.actors.setActors(this.actorProvider(), timeMs);
    // actors beyond the draw reach of the followed player are not re-posed (they are fogged out); they catch up when they come into range
    this.actors.update(timeMs, this.freeCamera ? undefined : { x: this.camera.x, y: this.camera.y, r: this.reachTiles + 2 });
    this.fx()?.update(timeMs);
    this.cameraHook?.(timeMs);
    // camera
    if (this.follow) { const f = this.follow(); if (f) { this.camera.x = f.x; this.camera.y = f.y; } }
    const c = this.camera;
    const ground = -this.data.groundHeight(c.x * 128, c.y * 128);
    let eye: [number, number, number], target: [number, number, number];
    const fc = this.freeCamera;
    if (fc) {
      // scripted camera (login title scene): explicit eye and look direction, no terrain clamp
      eye = [fc.x, fc.y, fc.z];
      const cp = Math.cos(fc.pitch);
      target = [eye[0] - Math.sin(fc.yaw) * cp * 512, eye[1] - Math.sin(fc.pitch) * 512, eye[2] - Math.cos(fc.yaw) * cp * 512];
    } else {
      ({ eye, target } = cameraEye(c, ground));
      // keep the eye above the terrain
      const eyeGround = -this.data.groundHeight(eye[0], -eye[2]);
      if (eye[1] < eyeGround + 40) eye[1] = eyeGround + 40;
    }
    const vs = this.viewSettings, far = Math.min(SCENE_TILES, budget.maxDrawTiles, vs.drawDistanceTiles ?? q.drawDistanceTiles) * 128, fogOn = vs.fog ?? q.fog; // budget.maxDrawTiles: lean level 2 caps the draw distance
    perspective(c.fov, w / h, 20, far + 512, this.proj);
    lookAt(eye[0], eye[1], eye[2], target[0], target[1], target[2], this.view);
    if (fc?.roll) rollView(this.view, fc.roll);
    multiply(this.proj, this.view, this.viewProj);
    // Camera-relative rendering: the world program gets a view-projection with the eye at the origin and every batch / model origin
    // minus the eye (computed here in doubles). Absolute scene coordinates (~400 000 units) in float32 carry ~0.03-unit rounding per
    // vertex that changes with every camera move, which made coplanar faces (wall tops, layered decals) z-fight and shimmer.
    lookAt(0, 0, 0, target[0] - eye[0], target[1] - eye[1], target[2] - eye[2], this.viewRel);
    if (fc?.roll) rollView(this.viewRel, fc.roll);
    multiply(this.proj, this.viewRel, this.viewProjRel);
    const [ex0, ey0, ez0] = eye;
    if (skip) { this.updateRoofs(eye); return; } // no GL calls: the canvas keeps the last picture

    gl.useProgram(this.program);
    const u = this.uniforms;
    gl.uniformMatrix4fv(u.u_viewProj, false, this.viewProjRel);
    gl.uniform3f(u.u_eye, 0, 0, 0); gl.uniform1f(u.u_decal, 1);
    gl.uniform3f(u.u_wrap, ex0 - Math.floor(ex0 / 8192) * 8192, ey0, ez0 - Math.floor(ez0 / 8192) * 8192);
    { const fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2], fl = Math.hypot(fx, fy, fz) || 1; gl.uniform3f(u.u_forward, fx / fl, fy / fl, fz / fl); }
    gl.uniform1i(u.u_mode, q.lighting === 'environment' ? 1 : 0);
    const d = env.direction, dl = Math.hypot(d[0], d[1], d[2]) || 1;
    gl.uniform3f(u.u_sunDir, d[0] / dl, -d[1] / dl, -d[2] / dl); // RS (x east, y down, z north) -> GL
    gl.uniform3f(u.u_sunColor, ((env.sunColor >> 16) & 255) / 255, ((env.sunColor >> 8) & 255) / 255, (env.sunColor & 255) / 255);
    gl.uniform1f(u.u_ambient, env.ambient * (0.7 + 0.1 * this.brightness)); gl.uniform1f(u.u_sun, env.sun); gl.uniform1f(u.u_back, env.back);
    gl.uniform3f(u.u_fogColor, clear[0], clear[1], clear[2]);
    const fogBand = 256 + env.fogDensity; // ((256 + density) << 2) client units
    const fr = fogRange(fogOpt, far, q.drawDistanceTiles * 128, fogBand, vs.fogScale, fogOn), fogStart = fr.near, fogEnd = fr.far;
    gl.uniform1f(u.u_fogNear, fr.enabled ? fogStart : 1e9); gl.uniform1f(u.u_fogFar, fr.enabled ? fogEnd : 1e9 + 1);
    gl.uniform1i(u.u_fogCurve, fr.curve); gl.uniform1i(u.u_fogSmooth, fr.smooth);
    gl.uniform1f(u.u_shadowSize, q.shadows && q.lighting === 'environment' ? SHADOW_TEXTURE_SIZE : 0);
    gl.uniform1i(u.u_shadow, 2);
    gl.uniform1f(u.u_time, timeMs / 1000);
    const useTex = q.textures && this.textures.ready;
    gl.uniform1i(u.u_texEnabled, useTex ? 1 : 0); gl.uniform1i(u.u_debug, this.debugMode);
    if (useTex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.textures.texture); gl.uniform1i(u.u_tex, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.textures.paramsTexture); gl.uniform1i(u.u_params, 1);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.textures.mapTexture); gl.uniform1i(u.u_layerMap, 3); gl.activeTexture(gl.TEXTURE0); }

    // HD water: normal volume + the region's sky cube (units 4 / 5); the cube follows the blended environment's sky materials
    const waterFx = q.water && q.lighting === 'environment' && this.waterGpu.update(env.sky);
    gl.uniform1i(u.u_waterFx, waterFx ? 1 : 0);
    this.waterGpu.bindTable(this.data.waterTable, u.u_waterTable); // underwater scene tint parameters (unit 6)
    if (waterFx) {
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.waterGpu.normals); gl.uniform1i(u.u_waterNormals, 4);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.waterGpu.sky); gl.uniform1i(u.u_sky, 5);
      gl.activeTexture(gl.TEXTURE0);
    } else { // sampler uniforms of unused units must still point at a texture of their type
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.waterGpu.normals); gl.uniform1i(u.u_waterNormals, 4);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.waterGpu.sky); gl.uniform1i(u.u_sky, 5);
      gl.activeTexture(gl.TEXTURE0);
    }
    this.updateRoofs(eye);
    if (this.cutKeys.size) this.cutPatched();
    // visible cells (frustum + distance), per 16x16-tile cell of every loaded square
    const vp = this.viewProj;
    // Reused parallel lists (no per-frame tuple allocation: ~1000 short-lived arrays per frame fed periodic GC pauses while the camera turns).
    const vo = this.visOpaque, va = this.visAlpha; vo.n = 0; va.n = 0;
    let visibleBatches = 0;
    const reach = far + 512; // = the projection's far plane, so culling never changes the picture
    for (const b of this.batches.values()) {
      const m = b.mesh, ox = m.originX * 128, oz = -(m.originY * 128);
      const bx0 = ox, bz0 = oz - 64 * 128, bx1 = ox + 64 * 128, bz1 = oz;
      const nx = Math.max(bx0, Math.min(eye[0], bx1)), nz = Math.max(bz0, Math.min(eye[2], bz1));
      if (Math.hypot(nx - eye[0], nz - eye[2]) > reach) continue;
      if (!aabbVisible(vp, bx0, m.minY, bz0, bx1, m.maxY + 1, bz1)) continue; // whole level mesh outside the frustum (cheap before its cells)
      let any = false;
      for (const c of b.cells) {
        const x0 = ox + c.x0, x1 = ox + c.x1, z0 = oz + c.z0, z1 = oz + c.z1;
        const dx = Math.max(x0 - eye[0], 0, eye[0] - x1), dz = Math.max(z0 - eye[2], 0, eye[2] - z1);
        if (dx * dx + dz * dz > reach * reach) continue;
        if (!aabbVisible(vp, x0, c.y0, z0, x1, c.y1 + 1, z1)) continue;
        const L = c.alpha ? va : vo; L.b[L.n] = b; L.c[L.n++] = c; any = true;
      }
      if (any) visibleBatches++;
    }
    for (const set of this.patches.values()) for (const p of set.values()) {
      const b = p.batch; if (!b || p.level > this.plane && this.roofHidden?.has(tileKey(p.x, p.y))) continue;
      const ox = b.mesh.originX * 128, oz = -(b.mesh.originY * 128);
      for (const c of b.cells) {
        const x0 = ox + c.x0, x1 = ox + c.x1, z0 = oz + c.z0, z1 = oz + c.z1, dx = Math.max(x0 - eye[0], 0, eye[0] - x1), dz = Math.max(z0 - eye[2], 0, eye[2] - z1);
        if (dx * dx + dz * dz > reach * reach || !aabbVisible(vp, x0, c.y0, z0, x1, c.y1 + 1, z1)) continue;
        const L = c.alpha ? va : vo; L.b[L.n] = b; L.c[L.n++] = c;
      }
    }
    let draws = 0, verts = 0;
    gl.uniform1i(u.u_pass, 0);
    gl.disable(gl.BLEND);
    gl.uniform1f(u.u_yaw, 0);
    // opaque pass on the MSAA target: texture alpha -> sample coverage (soft alpha edges like kga's alpha-test-greater-0 + blending,
    // without the sparkle of a hard cut); the colour buffer's alpha stays the clear value 1 (the canvas is not see-through)
    gl.uniform1i(u.u_alphaCoverage, q.msaa > 0 ? 1 : 0);
    gl.colorMask(true, true, true, false);
    if (q.msaa > 0 && this.debugMode === 0) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    const cycle = Math.floor(timeMs / 20);
    this.dynCount = 0; gl.uniform1i(u.u_dynCount, 0); gl.uniform1i(u.u_lightPass, 0);
    let bound: Batch | undefined;
    const drawCells = (list: VisList) => {
      for (let i = 0; i < list.n; i++) {
        const b = list.b[i], c = list.c[i];
        if (bound !== b) {
          bound = b; gl.bindVertexArray(b.vao);
          if (b.lights?.attr) gl.uniform3fv(u.u_lightColor, q.lights ? b.lights.set.animate(cycle, this.flicker) : NO_LIGHTS);
          gl.uniform3f(u.u_origin, b.mesh.originX * 128 - ex0, -ey0, -(b.mesh.originY * 128) - ez0); gl.uniform2f(u.u_groundOrigin, b.mesh.originX * 128, b.mesh.originY * 128);
          if (q.shadows) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.shadows.texture((b.mesh.sx << 8) | b.mesh.sy) ?? this.shadows.empty); gl.activeTexture(gl.TEXTURE0); }
        }
        if (c.seg) for (let k = 0; k < c.seg.length; k += 2) {
          if (c.idx) gl.drawElements(gl.TRIANGLES, c.seg[k + 1], gl.UNSIGNED_INT, c.seg[k] * 4); else gl.drawArrays(gl.TRIANGLES, c.seg[k], c.seg[k + 1]);
          draws++; verts += c.seg[k + 1];
        } else if (c.idx) { if (c.idx.count) gl.drawElements(gl.TRIANGLES, c.idx.count, gl.UNSIGNED_INT, c.idx.first * 4); draws++; verts += c.idx.count; }
        else { gl.drawArrays(gl.TRIANGLES, c.first, c.count); draws++; verts += c.count; }
      }
      bound = undefined;
    };
    let tilted = false;
    const setModel = (x: number, y: number, z: number, yaw: number, pitch = 0, roll = 0, lift = 0) => {
      gl.uniform3f(u.u_origin, x - ex0, y - ey0, z - ez0); gl.uniform1f(u.u_yaw, yaw);
      if (this.squareLights.size) this.setDynamicLights(x, z, cycle, ex0, ey0, ez0);
      if (pitch || roll || lift) { gl.uniform3f(u.u_tilt, pitch, roll, lift); tilted = true; } else if (tilted) { gl.uniform3f(u.u_tilt, 0, 0, 0); tilted = false; }
    };
    drawCells(vo);
    if (q.lights && this.debugMode === 0) this.drawGroundLights(vo, cycle, ex0, ey0, ez0);
    this.actors.draw(0, setModel);
    this.fx()?.draw(0, setModel);
    this.clearDynamicLights();
    gl.uniform1f(u.u_yaw, 0);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.uniform1i(u.u_pass, 1);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    drawCells(va);
    this.actors.draw(1, setModel, this.quality === 'high'); // with the character shadows
    this.fx()?.draw(1, setModel);
    this.clearDynamicLights();
    gl.uniform1f(u.u_yaw, 0);
    gl.depthMask(true); gl.disable(gl.BLEND); gl.bindVertexArray(null); gl.colorMask(true, true, true, true);
    if (q.particles && this.particleOccluders && this.particles.stats.particles > 0) {
      // the client draws actor / spot-animation / projectile models with depth writes on, translucent faces included (ji: kga.j -> Ze 8), and
      // their particle systems right after them with depth test and no depth write (cm.a): particles inside a translucent model (the quest cape
      // beam's dust, a fire strike's smoke) are hidden behind its faces. Depth-only pass of those translucent faces before the particles.
      gl.colorMask(false, false, false, false); gl.uniform1i(u.u_pass, 1);
      this.actors.draw(1, setModel);
      this.fx()?.draw(1, setModel);
      gl.uniform1f(u.u_yaw, 0); gl.bindVertexArray(null); gl.colorMask(true, true, true, true);
    }
    if (q.particles) {
      this.particles.setRoofState(this.plane, this.roofHidden);
      this.actors.emitParticles(this.particles); // effects (spot animations, projectiles) feed theirs in fx().update
      this.particles.endMovingFrame();
      this.particles.update(timeMs, eye);
      const fl = Math.hypot(target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]) || 1;
      this.particles.draw(this.viewProj, this.view, eye, [(target[0] - eye[0]) / fl, (target[1] - eye[1]) / fl, (target[2] - eye[2]) / fl], { color: clear, near: fr.enabled ? fogStart : 1e9, far: fr.enabled ? fogEnd : 1e9 + 1, curve: fr.curve },
        { sun: [((env.sunColor >> 16) & 255) / 255, ((env.sunColor >> 8) & 255) / 255, (env.sunColor & 255) / 255], ambient: env.ambient * (0.7 + 0.1 * this.brightness) });
    }
    this.onDrawActors?.(gl, this.viewProj, eye);

    if (q.msaa) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaaFbo!); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
    const cpu = performance.now() - t0;
    this.stats = { frameMs: this.stats.frameMs, cpuMs: cpu, drawCalls: draws, vertices: verts, batches: this.batches.size, visibleBatches, hiddenRoofTiles: this.roofHidden?.size ?? 0 };
  }

  private clearDynamicLights() { if (this.dynCount) { this.dynCount = 0; this.gl.uniform1i(this.uniforms.u_dynCount, 0); } }
  /** The light pass over the visible squares' ground (after the opaque terrain): only the pixels that show that ground are multiplied. */
  private drawGroundLights(list: VisList, cycle: number, ex: number, ey: number, ez: number) {
    const gl = this.gl, u = this.uniforms;
    let last: Batch | undefined, drawn = false;
    for (let i = 0; i < list.n; i++) {
      const b = list.b[i], g = b.lights?.ground;
      if (b === last || !g) continue;
      last = b;
      if (!drawn) {
        drawn = true;
        gl.uniform1i(u.u_lightPass, 1); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.enable(gl.BLEND); gl.blendFunc(gl.DST_COLOR, gl.ONE); gl.depthFunc(gl.EQUAL); gl.depthMask(false);
      }
      gl.bindVertexArray(g.vao); gl.uniform3fv(u.u_lightColor, b.lights!.set.animate(cycle, this.flicker));
      gl.uniform3f(u.u_origin, b.mesh.originX * 128 - ex, -ey, -(b.mesh.originY * 128) - ez);
      gl.drawArrays(gl.TRIANGLES, 0, g.count); this.lightDraws++;
    }
    if (!drawn) return;
    gl.uniform1i(u.u_lightPass, 0); gl.disable(gl.BLEND); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
    if (this.q.msaa > 0) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  }
  /** ground light draws of all frames (diagnostics / tests) */
  lightDraws = 0;

  /**
   * Original 623 minimap source: the loaded scene of one map square rendered top-down (orthographic, north up) with the
   * client's own lighting/materials into a `size`-px texture (4 px per tile; ea.java/eu.java render the level meshes into a
   * 512x512 texture). Only the player's plane is drawn, so roofs of upper levels are absent. Synchronous; call between frames.
   */
  renderTopDown(sx: number, sy: number, pxPerTile = 4, plane = this.plane): Promise<HTMLCanvasElement | undefined> | undefined {
    const gl = this.gl, q = QUALITY[this.quality], size = 64 * pxPerTile; // minimap tiles ignore the user's options
    const list = [...this.batches.values()].filter(b => b.level === plane && b.mesh.sx === sx && b.mesh.sy === sy);
    if (!list.length) return undefined;
    this.td ??= (() => { const fbo = gl.createFramebuffer()!, tex = gl.createRenderbuffer()!, depth = gl.createRenderbuffer()!; return { fbo, tex, depth, size: 0 }; })();
    const td = this.td;
    if (td.size !== size) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, td.tex); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, size, size);
      gl.bindRenderbuffer(gl.RENDERBUFFER, td.depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, size, size);
      gl.bindFramebuffer(gl.FRAMEBUFFER, td.fbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, td.tex);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, td.depth);
      td.size = size;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, td.fbo); gl.viewport(0, 0, size, size);
    const env = this.env, fog = env.fogColor;
    gl.clearColor(((fog >> 16) & 255) / 255, ((fog >> 8) & 255) / 255, (fog & 255) / 255, 0); gl.clearDepth(1);
    gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW); gl.disable(gl.BLEND);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // ortho: x east, GL z = -north (north up on screen), depth by height
    const half = 32 * 128, cx = (sx * 64 + 32) * 128, cz = -(sy * 64 + 32) * 128, H = 16384, m = this.tdMatrix;
    m.fill(0); m[0] = 1 / half; m[6] = -1 / H; m[9] = -1 / half; m[12] = -cx / half; m[13] = cz / half; m[15] = 1;
    gl.useProgram(this.program);
    const u = this.uniforms;
    gl.uniformMatrix4fv(u.u_viewProj, false, m);
    gl.uniform3f(u.u_eye, cx, 8000, cz); gl.uniform1f(u.u_decal, 0); gl.uniform3f(u.u_wrap, 0, 0, 0); gl.uniform3f(u.u_forward, 0, -1, 0);
    gl.uniform1i(u.u_mode, 1);
    const d = env.direction, dl = Math.hypot(d[0], d[1], d[2]) || 1;
    gl.uniform3f(u.u_sunDir, d[0] / dl, -d[1] / dl, -d[2] / dl);
    gl.uniform3f(u.u_sunColor, 1, 1, 1);
    gl.uniform1f(u.u_ambient, TD_AMBIENT); gl.uniform1f(u.u_sun, TD_SUN); gl.uniform1f(u.u_back, 0);
    gl.uniform3f(u.u_fogColor, 0, 0, 0); gl.uniform1f(u.u_fogNear, 1e9); gl.uniform1f(u.u_fogFar, 1e9 + 1); gl.uniform1i(u.u_fogCurve, 0); gl.uniform1i(u.u_fogSmooth, 0);
    gl.uniform1f(u.u_shadowSize, 0); gl.uniform1i(u.u_shadow, 2); gl.uniform1f(u.u_time, 0); gl.uniform1f(u.u_yaw, 0);
    const useTex = this.textures.ready;
    gl.uniform1i(u.u_lightPass, 0); gl.uniform1i(u.u_dynCount, 0); gl.uniform3fv(u.u_lightColor, NO_LIGHTS);
    gl.uniform1i(u.u_texEnabled, useTex ? 1 : 0); gl.uniform1i(u.u_debug, 6); gl.uniform1i(u.u_alphaCoverage, 0); gl.uniform1i(u.u_waterFx, 0);
    if (useTex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.textures.texture); gl.uniform1i(u.u_tex, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.textures.paramsTexture); gl.uniform1i(u.u_params, 1);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.textures.mapTexture); gl.uniform1i(u.u_layerMap, 3); }
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.waterGpu.normals); gl.uniform1i(u.u_waterNormals, 4);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.waterGpu.sky); gl.uniform1i(u.u_sky, 5);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.shadows.empty); gl.activeTexture(gl.TEXTURE0);
    this.waterGpu.bindTable(this.data.waterTable, u.u_waterTable);
    for (const pass of [0, 1]) {
      gl.uniform1i(u.u_pass, pass);
      if (pass) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
      for (const b of list) {
        gl.bindVertexArray(b.vao); gl.uniform3f(u.u_origin, b.mesh.originX * 128, 0, -(b.mesh.originY * 128)); gl.uniform2f(u.u_groundOrigin, b.mesh.originX * 128, b.mesh.originY * 128);
        for (const c of b.cells) if (c.alpha === !!pass) gl.drawArrays(gl.TRIANGLES, c.first, c.count);
      }
    }
    gl.depthMask(true); gl.disable(gl.BLEND); gl.bindVertexArray(null);
    // read back through a pixel buffer once the GPU is done: a direct readPixels stalls the main thread until then (25-80 ms)
    const pbo = gl.createBuffer()!;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, size * size * 4, gl.STREAM_READ);
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return this.readBack(pbo, size);
  }
  private async readBack(pbo: WebGLBuffer, size: number): Promise<HTMLCanvasElement | undefined> {
    const gl = this.gl, sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    // the fence cannot signal before the task that made it has ended; a hidden tab or a slow GPU only delays the tile
    if (sync) for (let i = 0; i < 500 && !this.disposed && !gl.isContextLost(); i++) {
      await new Promise(r => setTimeout(r, 4));
      if (gl.clientWaitSync(sync, 0, 0) !== gl.TIMEOUT_EXPIRED) break;
    }
    if (sync) gl.deleteSync(sync);
    if (this.disposed || gl.isContextLost()) { gl.deleteBuffer(pbo); return undefined; }
    const px = new Uint8Array(size * size * 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, px); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.deleteBuffer(pbo);
    const out = document.createElement('canvas'); out.width = size; out.height = size;
    const g = out.getContext('2d')!, img = g.createImageData(size, size);
    for (let y = 0; y < size; y++) img.data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
    g.putImageData(img, 0, 0);
    return out;
  }
  private td?: { fbo: WebGLFramebuffer; tex: WebGLRenderbuffer; depth: WebGLRenderbuffer; size: number };
  private tdMatrix = new Float32Array(16);

  /** Blocks until the GPU finished the last frame and returns the elapsed wall time; for benchmarks only. */
  measureFrame(): number { const t = performance.now(); this.render(t); this.gl.finish(); this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null); this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, this.sync); const ms = performance.now() - t; this.stats.frameMs = ms; return ms; }
}

function aabbVisible(m: Float32Array, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  // conservative: test the 8 corners against each clip plane
  for (let plane = 0; plane < 6; plane++) {
    let inside = false;
    for (let i = 0; i < 8 && !inside; i++) {
      const x = i & 1 ? x1 : x0, y = i & 2 ? y1 : y0, z = i & 4 ? z1 : z0;
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cz = m[2] * x + m[6] * y + m[10] * z + m[14], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
      const v = plane === 0 ? cx + cw : plane === 1 ? cw - cx : plane === 2 ? cy + cw : plane === 3 ? cw - cy : plane === 4 ? cz + cw : cw - cz;
      if (v >= 0) inside = true;
    }
    if (!inside) return false;
  }
  return true;
}

export { MaterialTable };
