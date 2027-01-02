/**
 * Region streaming. The server's RebuildNormal / RebuildDynamic packet defines the loaded window (the squares it sent keys for); this keeps the
 * renderer's squares in step with it: builds every render level of the squares that entered the window (nearest first, ground level first, the
 * levels around the player's plane before the others), evicts the squares that left it (GPU buffers, shadow maps, decode caches), composes
 * instanced regions from their chunk templates, and re-meshes only the squares touched by live loc changes (ObjectAdd/Remove, varp/varbit
 * driven multi-state locs). One priority queue; with the scene workers (src/workers) one build per worker runs at once, otherwise builds are
 * serial and slice their work (sched.ts) so frames keep running.
 */
import type { SceneRenderer } from '../render/index.ts';
import { composeSquare, destinationSquares, squareSignature } from './dynamic.ts';
import type { LiveLoc } from './region.ts';

/**
 * Radius (tiles) around the player that must be meshed before the world is shown, in every camera direction (the camera turns faster than a
 * square meshes): the renderer's radial draw reach from the eye (high: GL_FAR + 512 units = 33 tiles). With the eye behind the player and a
 * horizontal half-FOV under 60 degrees, every drawn point is within the reach of the player too; +2 tiles for the interpolated follow point.
 */
export const VISIBLE_RADIUS_TILES = 35;
/** Tile distance from (x, y) to the nearest point of map square (sx, sy). */
export function squareDistance(sx: number, sy: number, x: number, y: number): number {
  const dx = Math.max(sx * 64 - x, 0, x - (sx * 64 + 64)), dy = Math.max(sy * 64 - y, 0, y - (sy * 64 + 64));
  return Math.hypot(dx, dy);
}

export interface StreamRebuild {
  keys: ReadonlyMap<number, readonly number[]>;
  baseX: number; baseY: number;
  dynamic?: boolean;
  templates?: readonly (number | null)[];
}
export interface StreamSource { x: number; y: number; plane: number; lastRebuild?: StreamRebuild; readonly varps: ReadonlyMap<number, number>; readonly varbits: ReadonlyMap<number, number>; readonly objects?: ReadonlyMap<string, LiveLoc>; }
/** `relight`: a rebuild only because a neighbouring square's locs became readable (ground occlusion across the edge) */
type Task = { kind: 'build' | 'rebuild'; sx: number; sy: number; level: number; relight?: boolean };
type ChangedTile = { x: number; y: number; plane: number };
/** changed tiles prepared at once; a larger wave (a whole area switching state) is only meshed again with its levels */
const MAX_PATCHING = 64;
const PATCH_LEAD_MS = 250;
const tkey = (level: number, sx: number, sy: number) => (level << 16) | (sx << 8) | sy;

export interface StreamStats { window: number[]; built: number; evicted: number; rebuilt: number; composed: number; failed: number; maxTaskMs: number; lastBuildMs: number; queue: number; sqLoaded: number; lastEvent: string; }

export class RegionStreamer {
  /** called when a level of a square gets its first mesh (or is meshed again after a recompose) / when a square is removed or recomposed (minimap, picking) */
  onSquare?: (sx: number, sy: number, what: 'loaded' | 'removed') => void;
  readonly stats: StreamStats = { window: [], built: 0, evicted: 0, rebuilt: 0, composed: 0, failed: 0, maxTaskMs: 0, lastBuildMs: 0, queue: 0, sqLoaded: 0, lastEvent: '' };
  private target = new Set<number>();
  /** (level, square) keys of recomposed instanced squares whose next mesh must be reported again */
  private recomposed = new Set<number>();
  private seen?: StreamRebuild;
  private queue = new Map<number, Task>();
  private running = false;
  private waiters: (() => void)[] = [];
  private px = -1; private py = -1;
  private known = new Set<number>();
  /** levels already meshed (or found empty) so a window change does not retry them */
  private attempted = new Set<number>();
  private builtSig = new Map<number, string>();
  private dynSig = new Map<number, string>();
  private windowRun: Promise<void> = Promise.resolve();
  private windowToken = 0;
  private dirtyMeta = new Map<number, number>();
  /** the region packet whose window has been applied (squares evicted / queued) */
  private applied?: StreamRebuild | null = null;
  /** builds in flight (several with the scene workers, see SceneRenderer.buildConcurrency), by task key */
  private current = new Map<number, Task>();
  /** camera yaw (radians, 0 = north, see SceneRenderer camera) for the view-cone build priority; set by the view */
  cameraYaw?: () => number;

  constructor(private readonly scene: SceneRenderer, private readonly src: StreamSource) {
    const o = scene.data.options;
    o.varbit = id => src.varbits.get(id);
    o.varp = id => src.varps.get(id) ?? 0;
    o.vars = () => ({ varps: src.varps, varbits: src.varbits });
    // The zone packets of a login arrive before the view (and this streamer) exists, and the server does not send them again until the
    // next region rebuild: take over what the world model already holds, or an open door / felled tree shows in its original state.
    for (const loc of src.objects?.values() ?? []) scene.data.setLive(loc);
  }

  /** walking direction (tiles, decayed) for the build priority of squares outside the visible radius */
  private headX = 0; private headY = 0; private lastX = 0; private lastY = 0;
  /** Cheap; call on every world change. Applies plane changes at once and a new region packet asynchronously. */
  sync() {
    const w = this.src; if (!w.x && !w.y) return;
    const mx = w.x - this.lastX, my = w.y - this.lastY; this.lastX = w.x; this.lastY = w.y;
    if (Math.abs(mx) <= 2 && Math.abs(my) <= 2) { this.headX = this.headX * 0.8 + mx; this.headY = this.headY * 0.8 + my; } else { this.headX = 0; this.headY = 0; }
    this.scene.setPlane(w.plane);
    const px = w.x >> 6, py = w.y >> 6;
    if (px !== this.px || py !== this.py) { this.px = px; this.py = py; this.scene.setEnvironment(px, py); }
    if (RegionStreamer.nearOnly && this.applied !== null && (Math.abs(w.x - this.nearX) >= 4 || Math.abs(w.y - this.nearY) >= 4)) { this.nearX = w.x; this.nearY = w.y; void this.topUpNear(); }
    if (px !== this.warmX || py !== this.warmY) { this.warmX = px; this.warmY = py; this.warmAround(); }
    const rb = w.lastRebuild;
    if (rb !== this.seen || (!rb && !this.seen && this.target.size === 0)) {
      this.seen = rb;
      const token = ++this.windowToken;
      this.windowRun = this.windowRun.then(() => (token === this.windowToken ? this.applyWindow(rb, token) : undefined)).catch(e => { this.stats.failed++; console.error('region window failed', e); });
    }
  }
  /**
   * Diagnostic lean mode (?lean, src/render/budget.ts): only the window's squares within the visible radius are loaded and meshed; the
   * others follow as the player walks into range (topUpNear), instead of the whole 104x104 region at once.
   */
  static nearOnly = false;
  /**
   * Lean mode: squares kept at most: what a player at a square corner sees (radius 28) and what the iPhone was seen to survive (docs/RENDERER.md).
   * Squares ahead only use free room, made by dropping the farthest squares out of view. (Without the cap a walk accumulated 7.)
   */
  static leanMaxSquares = 4;
  /** Lean mode: a square is loaded once the player, moved this many tiles along the walking direction, would see it (~4 s of running). */
  static readonly LEAD_TILES = 14;
  private nearX = 0; private nearY = 0;
  private loadInputs?: (list: number[]) => Promise<void>;
  /** lean squares whose inputs are being fetched (not queued twice) */
  private claimed = new Set<number>();
  /** in view now, or (lean) in view soon in the walking direction */
  private wanted(sq: number): boolean {
    const w = this.src, sx = sq >> 8, sy = sq & 255, r = this.radius();
    if (squareDistance(sx, sy, w.x, w.y) <= r) return true;
    const h = Math.hypot(this.headX, this.headY); if (!RegionStreamer.nearOnly || h < 1) return false;
    const k = RegionStreamer.LEAD_TILES / h;
    return squareDistance(sx, sy, w.x + this.headX * k, w.y + this.headY * k) <= r;
  }
  private distance(sq: number) { return squareDistance(sq >> 8, sq & 255, this.src.x, this.src.y); }
  private async topUpNear() {
    const r = this.radius(), missing = [...this.target].filter(sq => !this.known.has(sq) && !this.claimed.has(sq) && this.wanted(sq)).sort((a, b) => this.distance(a) - this.distance(b));
    const inView = missing.filter(sq => this.distance(sq) <= r), ahead = missing.slice(inView.length);
    this.makeRoom(inView.length, sq => this.distance(sq) > r); // in view always loads
    this.makeRoom(inView.length + ahead.length, sq => this.distance(sq) > r + 6 && !this.wanted(sq)); // ahead only replaces what is well out of view
    const list = [...inView, ...ahead.slice(0, Math.max(0, RegionStreamer.leanMaxSquares - this.known.size - this.claimed.size - inView.length))];
    if (!list.length || !this.loadInputs) return;
    for (const sq of list) this.claimed.add(sq);
    const token = this.windowToken;
    try { await this.loadInputs(list); } finally { for (const sq of list) this.claimed.delete(sq); }
    if (token !== this.windowToken) { this.nearX = this.nearY = 0; return; } // the new window decides; look again on the next step
    this.queueSquares(list.filter(sq => this.target.has(sq)), []); this.pump();
  }
  /** Lean mode: drops squares that `may` go, farthest first, until `count` more fit under the cap. */
  private makeRoom(count: number, may: (sq: number) => boolean) {
    const far = [...this.known].filter(may).sort((a, b) => this.distance(b) - this.distance(a));
    while (this.known.size + this.claimed.size + count > RegionStreamer.leanMaxSquares && far.length) this.drop(far.shift()!);
  }
  private drop(sq: number) {
    const data = this.scene.data, sx = sq >> 8, sy = sq & 255, live = this.target.has(sq) ? data.liveEntries(sx, sy) : undefined;
    this.scene.removeSquare(sx, sy);
    if (live) { // still in the server's window: it will not send the changed locs again, and neighbours still blend with its ground
      data.setLiveEntries(sx, sy, live);
      void data.terrain(sx, sy).then(t => { if (this.target.has(sq)) data.terrainSync.set(sq, t); }).catch(() => {});
    } this.known.delete(sq); this.stats.evicted++;
    for (let l = 0; l < 4; l++) { const k = tkey(l, sq >> 8, sq & 255); this.queue.delete(k); this.builtSig.delete(k); this.attempted.delete(k); this.forced.delete(k); }
    this.onSquare?.(sq >> 8, sq & 255, 'removed');
  }
  private warmX = -1; private warmY = -1;
  /** Downloads the map files of the squares around the player's into the persistent store before the server's next region packet needs them. */
  private warmAround() {
    const data = this.scene.data as { warmMapFiles?: (squares: number[]) => void }; if (!data.warmMapFiles || this.src.lastRebuild?.dynamic) return;
    const list: number[] = []; for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) list.push((this.px + dx) << 8 | (this.py + dy));
    data.warmMapFiles(list.filter(sq => !this.target.has(sq)));
  }
  /** Resolves once every queued build finished (the window applied and meshed). */
  async settled(): Promise<void> {
    await this.windowRun;
    while (this.patching.size) await Promise.all(this.patching);
    if (!this.running && !this.queue.size) return;
    await new Promise<void>(r => this.waiters.push(r));
  }
  /** Squares of the current window (sx << 8 | sy). */
  get window(): ReadonlySet<number> { return this.target; }
  /**
   * Squares within `radius` tiles of the player that are (or, for a region packet not applied yet, will be) in the window and still have a
   * render level to mesh. 0 = everything the camera can reach from the player is on the GPU (or known to be empty): the loading gate.
   * A region packet that is not applied yet counts its near squares as missing unless they are already meshed (teleports: the old scene
   * around the old position must not be revealed at the new position).
   */
  /** the gate radius for the renderer's current draw distance */
  radius(): number { const r = (this.scene as { reachTiles?: number }).reachTiles; return r ? r + 2 : VISIBLE_RADIUS_TILES; }
  missingNear(radius = this.radius()): number {
    const w = this.src; if (!w.x && !w.y) return 1;
    const rb = w.lastRebuild;
    if (rb !== this.applied) {
      if (rb?.dynamic) return 1; // composed squares are only known once applied
      let n = 0;
      for (const sq of rb ? rb.keys.keys() : []) if (squareDistance(sq >> 8, sq & 255, w.x, w.y) <= radius && !this.scene.hasSquare(sq >> 8, sq & 255, 0)) n++;
      return n || (rb ? 0 : 1);
    }
    let n = 0;
    for (const sq of this.target) {
      const sx = sq >> 8, sy = sq & 255; if (squareDistance(sx, sy, w.x, w.y) > radius) continue;
      for (let level = 0; level < 4; level++) {
        const k = tkey(level, sx, sy), t = this.queue.get(k);
        const cur = this.current.get(k);
        if ((t && t.kind === 'build') || (cur && cur.kind === 'build') || (!this.attempted.has(k) && !this.scene.hasSquare(sx, sy, level))) { n++; break; }
      }
    }
    return n;
  }

  // ---- live changes ---------------------------------------------------------------------------------------------
  /** ObjectAdd / ObjectRemove from the world model: re-mesh the level of the touched square. */
  objectChanged(o: LiveLoc) {
    const data = this.scene.data, sqs = data.setLive(o);
    if (!sqs.length) return;
    this.showNow([o], () => this.markDirty(sqs, [data.levelOf(data.mapPlane(o.plane, o.x, o.y), o.x, o.y)], false));
    this.stats.lastEvent = `loc ${o.removed ? 'remove' : 'add'} ${o.id} @${o.x},${o.y},${o.plane}`;
  }
  /** ZoneClear: the server dropped every dynamic loc of the zone, the static map is back. */
  zoneCleared(x: number, y: number, plane: number) {
    const data = this.scene.data, tiles: ChangedTile[] = [], sqs = data.clearLiveZone(x, y, plane, tiles);
    if (sqs.length) this.showNow(tiles, () => this.markDirty(sqs, [0, 1, 2, 3], false));
  }
  /** varp / varbit changed: re-mesh the squares whose multi-state locs now resolve to another state. */
  async varChanged(kind: 'varp' | 'varbit', id: number) {
    const data = this.scene.data; if (!data.locDeps.size) return;
    const tiles: ChangedTile[] = [], sqs = await data.varChanged(kind, id, tiles);
    if (sqs.length) { this.showNow(tiles, () => this.markDirty(sqs, [0, 1, 2, 3], true)); this.stats.lastEvent = `${kind} ${id} -> ${sqs.length} squares`; }
  }
  /**
   * Draws the changed tiles on their own at once (SceneRenderer.patchTile), then lets `remesh` queue their levels: in this order the few cache
   * reads and the meshing of one tile do not wait behind the worker's build of a whole level (WebKit has one worker, which also serves the
   * persistent store). A tile that takes longer than PATCH_LEAD_MS (cold cache) does not hold the builds up. Levels not built yet need no patch.
   */
  private showNow(tiles: readonly ChangedTile[], remesh: () => void) {
    const scene = this.scene as { patchTile?: SceneRenderer['patchTile'] }, jobs = new Map<string, Promise<void>>();
    if (scene.patchTile && this.patching.size + tiles.length <= MAX_PATCHING) for (const t of tiles) {
      const level = this.scene.data.levelOf(this.scene.data.mapPlane?.(t.plane, t.x, t.y) ?? t.plane, t.x, t.y), k = `${level}:${t.x}:${t.y}`;
      if (jobs.has(k) || !this.attempted.has(tkey(level, t.x >> 6, t.y >> 6))) continue;
      const job: Promise<void> = this.scene.patchTile(level, t.x, t.y).catch(e => console.warn('changed loc', t.x, t.y, e)).finally(() => this.patching.delete(job));
      this.patching.add(job); jobs.set(k, job);
    }
    if (!jobs.size) { remesh(); return; }
    let done = false; const once = () => { if (!done) { done = true; clearTimeout(timer); remesh(); } }, timer = setTimeout(once, PATCH_LEAD_MS);
    const all: Promise<void> = Promise.all(jobs.values()).then(once).finally(() => this.patching.delete(all)); this.patching.add(all);
  }
  /** changed tiles being prepared, and the re-meshing that waits for them */
  private patching = new Set<Promise<void>>();
  /** Queues re-meshing of levels of squares in the window (also creates a level that was empty before). `force`: rebuild even if the loc overrides are unchanged. */
  private markDirty(sqs: number[], levels: number[], force: boolean) {
    for (const sq of sqs) {
      if (!this.target.has(sq) || RegionStreamer.nearOnly && !this.known.has(sq)) continue; // lean: a square out of view is not built for a loc change
      for (const level of levels) { if (force) this.forced.add(tkey(level, sq >> 8, sq & 255)); this.enqueue({ kind: 'rebuild', sx: sq >> 8, sy: sq & 255, level }); }
    }
    this.pump();
  }

  // ---- window --------------------------------------------------------------------------------------------------
  private async applyWindow(rb: StreamRebuild | undefined, token: number) {
    const scene = this.scene, data = scene.data, t0 = performance.now();
    await scene.prepare();
    let squares: number[];
    const changedDyn: number[] = [];
    if (rb?.dynamic && rb.templates) {
      data.dynamicMode = true;
      const dest = destinationSquares(rb.templates, rb.baseX, rb.baseY);
      squares = [...dest.keys()];
      for (const key of [...this.dynSig.keys()]) if (!dest.has(key)) this.dynSig.delete(key);
      for (const [key, chunks] of dest) {
        const sig = squareSignature(chunks);
        if (this.dynSig.get(key) === sig) continue;
        const { terrain, placements } = await composeSquare(data, key >> 8, key & 255, chunks);
        data.setDynamicSquare(key >> 8, key & 255, terrain, placements);
        // the same templates of the underwater maps (um / ul), or the water of an instanced region has nothing under it
        const bed = data.bedScene(), under = await composeSquare(bed, key >> 8, key & 255, chunks);
        bed.dynamicMode = true;
        if (under.found) bed.setDynamicSquare(key >> 8, key & 255, under.terrain, under.placements); else bed.dropDynamicSquare(key >> 8, key & 255);
        this.dynSig.set(key, sig); changedDyn.push(key); this.stats.composed++;
      }
    } else {
      if (data.dynamicMode) { data.dynamicMode = false; data.clearDynamic(); this.dynSig.clear(); }
      squares = rb ? [...rb.keys.keys()] : [];
      if (!squares.length) for (let sx = this.px - 1; sx <= this.px + 1; sx++) for (let sy = this.py - 1; sy <= this.py + 1; sy++) squares.push((sx << 8) | sy);
    }
    // the lighting / fog record of the composed square under the player (the px/py change came before the new templates)
    if (rb?.dynamic) scene.setEnvironment(this.px, this.py);
    const target = new Set(squares);
    // evict what left the window
    const entered = squares.filter(sq => !this.target.has(sq) || changedDyn.includes(sq));
    this.target = target; data.window = target;
    for (const sq of [...this.known]) if (!target.has(sq)) this.drop(sq);
    for (const sq of changedDyn) if (this.known.has(sq)) this.onSquare?.(sq >> 8, sq & 255, 'removed'); // same square, new contents
    // inputs of the new squares: loc files, terrain of the squares and their one-square ring (blending, heights)
    const need = new Set<number>(); for (const sq of squares) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) need.add((((sq >> 8) + dx) << 8) | ((sq & 255) + dy));
    const sources = new Set<number>();
    if (rb?.dynamic && rb.templates) for (const d of rb.templates) if (d !== null) sources.add((((d >>> 14) & 0x3ff) >> 3 << 8) | (((d >>> 3) & 0x7ff) >> 3));
    // Two phases: the squares within the visible radius (and their ring) are fetched, decoded and queued first, so the first mesh does not
    // wait for the loc/terrain files of the whole window (cold JS5: ~1 s for 9 + 16 files); the rest follows while those build.
    const w = this.src, near = squares.filter(sq => squareDistance(sq >> 8, sq & 255, w.x, w.y) <= this.radius());
    const far = squares.filter(sq => !near.includes(sq));
    const ringOf = (list: number[]) => { const r = new Set<number>(); for (const sq of list) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) r.add((((sq >> 8) + dx) << 8) | ((sq & 255) + dy)); return [...r]; };
    const load = async (list: number[]) => {
      const ring = ringOf(list);
      const [, terrains] = await Promise.all([Promise.all(list.map(sq => data.placements(sq >> 8, sq & 255))), Promise.all(ring.map(sq => data.terrain(sq >> 8, sq & 255)))]);
      ring.forEach((sq, i) => data.terrainSync.set(sq, terrains[i]));
    };
    if (RegionStreamer.nearOnly) this.makeRoom(near.filter(sq => !this.known.has(sq)).length, sq => this.distance(sq) > this.radius());
    await load(near);
    this.queueSquares(near, changedDyn);
    this.applied = rb; this.pump();
    if (far.length && token === this.windowToken && !RegionStreamer.nearOnly) { await load(far); this.queueSquares(far, changedDyn); }
    this.loadInputs = load;
    await this.relight(entered, new Set(squares.filter(sq => !entered.includes(sq))));
    // drop decode caches outside the window ring
    for (const sq of data.cachedSquareKeys()) if (!need.has(sq) && !sources.has(sq) && !target.has(sq)) data.evictSquare(sq >> 8, sq & 255);
    this.stats.window = squares.slice(); this.stats.lastEvent = `window ${rb?.dynamic ? 'dynamic' : 'normal'} ${squares.length} squares (${near.length} near) in ${(performance.now() - t0).toFixed(0)}ms`;
    this.pump();
  }
  /** Squares meshed before a neighbour entered the window lack the occlusion of its locs along the shared edge: mesh their affected levels again. */
  private async relight(entered: number[], stayed: ReadonlySet<number>) {
    const data = this.scene.data, near = new Set<number>();
    for (const sq of entered) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const n = (((sq >> 8) + dx) << 8) | ((sq & 255) + dy); if (stayed.has(n) && this.known.has(n)) near.add(n); }
    for (const sq of near) {
      const sx = sq >> 8, sy = sq & 255, levels = new Set<number>();
      for (const p of await data.borderOccluders(sx, sy)) if (entered.includes(((p.x >> 6) << 8) | (p.y >> 6))) levels.add(data.levelOf(p.plane, p.x, p.y));
      for (const level of levels) {
        const k = tkey(level, sx, sy);
        if (this.gone(sq) || this.queue.has(k) || !this.current.has(k) && !this.scene.hasSquare(sx, sy, level)) continue; // empty, or a queued build that will see the neighbour
        this.forced.add(k); this.enqueue({ kind: 'rebuild', sx, sy, level, relight: true });
      }
    }
  }
  private queueSquares(squares: number[], changedDyn: number[]) {
    const scene = this.scene;
    for (const sq of squares) {
      for (let level = 0; level < 4; level++) {
        const replace = changedDyn.includes(sq) && scene.hasSquare(sq >> 8, sq & 255, level);
        if (replace) { this.forced.add(tkey(level, sq >> 8, sq & 255)); this.recomposed.add(tkey(level, sq >> 8, sq & 255)); this.enqueue({ kind: 'rebuild', sx: sq >> 8, sy: sq & 255, level }); }
        else if (!scene.hasSquare(sq >> 8, sq & 255, level) && !this.attempted.has(tkey(level, sq >> 8, sq & 255))) this.enqueue({ kind: 'build', sx: sq >> 8, sy: sq & 255, level });
      }
      this.known.add(sq);
    }
  }

  /** An option that changes what is meshed (ground decoration) was switched: every loaded level again. */
  remeshAll() {
    for (const sq of this.known) for (let level = 0; level < 4; level++) {
      const sx = sq >> 8, sy = sq & 255;
      if (!this.scene.hasSquare(sx, sy, level) && !this.current.has(tkey(level, sx, sy))) continue;
      this.forced.add(tkey(level, sx, sy)); this.enqueue({ kind: 'rebuild', sx, sy, level });
    }
    this.pump();
  }

  // ---- queue ---------------------------------------------------------------------------------------------------
  private enqueue(t: Task) {
    const k = tkey(t.level, t.sx, t.sy), old = this.queue.get(k);
    if (old?.kind === 'rebuild') { if (!t.relight) old.relight = false; return; }
    this.queue.set(k, t);
  }
  /**
   * Lower runs first. Live-state rebuilds first; then every level of the squares within the visible radius (nearest edge first, the player's
   * plane before the others: the loading gate waits for these); then the rest, ground level first, squares in front of the camera and in the
   * walking direction before those behind.
   */
  private priority(t: Task): number {
    const w = this.src, d = squareDistance(t.sx, t.sy, w.x, w.y);
    if (t.kind === 'rebuild') return t.relight ? 5 + d * 0.01 : d * 0.001; // relight: after the squares in view, before the rest
    const lv = Math.abs(t.level - w.plane);
    if (d <= this.radius()) return 1 + d * 0.01 + (t.level === 0 ? 0 : 0.5 + lv * 0.1);
    const cx = t.sx * 64 + 32 - w.x, cy = t.sy * 64 + 32 - w.y, cl = Math.hypot(cx, cy) || 1;
    let ahead = 0;
    const yaw = this.cameraYaw?.(); if (yaw !== undefined) ahead += (-Math.sin(yaw) * cx + Math.cos(yaw) * cy) / cl; // camera forward = (-sin yaw, cos yaw) in tiles (x east, y north)
    const hl = Math.hypot(this.headX, this.headY); if (hl > 0.5) ahead += (this.headX * cx + this.headY * cy) / (hl * cl);
    return (t.level === 0 ? 10 : 100 + lv * 20) + d / 64 - ahead * 0.5;
  }
  /**
   * Runs the queue, best priority first, with up to `buildConcurrency` builds in flight (1 on the main thread; one per scene worker).
   * A task is never started while the same (square, level) is still building. Calls while running add lanes up to the limit (tasks
   * queued after some lanes found nothing to do).
   */
  private lanes = 0;
  private pump() {
    const limit = Math.max(1, (this.scene as { buildConcurrency?: number }).buildConcurrency ?? 1);
    this.running = true;
    while (this.lanes < limit && this.lanes < this.queue.size) { this.lanes++; void this.lane(limit); }
    if (!this.lanes) this.drained();
  }
  private async lane(limit: number) {
    try {
      for (;;) {
        let best: Task | undefined, bp = Infinity;
        for (const t of this.queue.values()) { if (this.current.has(tkey(t.level, t.sx, t.sy))) continue; const p = this.priority(t); if (p < bp) { bp = p; best = t; } }
        if (!best) return;
        const k = tkey(best.level, best.sx, best.sy);
        this.queue.delete(k); this.stats.queue = this.queue.size;
        this.current.set(k, best);
        if (limit === 1) this.prefetchNext();
        try { await this.run(best); } finally { this.current.delete(k); }
      }
    } finally {
      if (--this.lanes === 0) { if (this.queue.size) this.pump(); else this.drained(); }
    }
  }
  private drained() {
    this.running = false; this.stats.queue = this.queue.size;
    const w = this.waiters.splice(0); for (const r of w) r();
  }
  /**
   * I/O of the next queued squares (loc definitions and models: JS5 / IndexedDB round trips) overlaps the CPU-bound meshing of the current
   * one, so each build finds its inputs decoded instead of waiting 50-250 ms on fetches. Only fetches; meshing stays serial and sliced.
   */
  private warming = new Set<number>();
  private prefetchNext() {
    const data = this.scene.data as { warmModels?: (sx: number, sy: number, level: number) => Promise<void> };
    if (!data.warmModels) return;
    const next = [...this.queue.values()].filter(t => t.kind === 'build').sort((a, b) => this.priority(a) - this.priority(b)).slice(0, 2);
    for (const t of next) {
      const k = tkey(t.level, t.sx, t.sy); if (this.warming.has(k)) continue;
      this.warming.add(k);
      void data.warmModels(t.sx, t.sy, t.level).catch(() => {}).finally(() => this.warming.delete(k));
    }
  }
  /** left the window, or (lean) dropped inside it */
  private gone(sq: number) { return !this.target.has(sq) || RegionStreamer.nearOnly && !this.known.has(sq); }
  private async run(t: Task) {
    const sq = (t.sx << 8) | t.sy, key = tkey(t.level, t.sx, t.sy);
    if (this.gone(sq)) return;
    const sig = this.scene.data.liveSignature(t.sx, t.sy);
    // a rebuild with unchanged loc overrides is skipped, unless a variable change / composed template asked for it
    if (t.kind === 'rebuild' && !this.forced.delete(key) && this.builtSig.get(key) === sig) return;
    const t0 = performance.now();
    try {
      const had = this.scene.hasSquare(t.sx, t.sy, t.level);
      this.builtSig.set(key, sig); this.attempted.add(key);
      const ok = await this.scene.buildLevel(t.sx, t.sy, t.level, t.kind === 'rebuild');
      if (this.gone(sq)) { this.scene.removeSquare(t.sx, t.sy); this.attempted.delete(key); return; } // left the window (lean: dropped) while meshing
      if (t.kind === 'rebuild') this.stats.rebuilt++; else this.stats.built++;
      const again = this.recomposed.delete(key);
      // any level: instanced regions (player house: plane 1) leave level 0 empty
      if (ok && (!had || again)) this.onSquare?.(t.sx, t.sy, 'loaded');
    } catch (e) {
      this.stats.failed++; console.error(`square ${t.sx}_${t.sy} level ${t.level} failed`, e);
    }
    const ms = performance.now() - t0; this.stats.lastBuildMs = ms; this.stats.maxTaskMs = Math.max(this.stats.maxTaskMs, ms);
    this.stats.sqLoaded = this.scene.loadedSquares().length;
  }
  private forced = new Set<number>();
}
