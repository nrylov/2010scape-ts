/**
 * Region streaming. The server's RebuildNormal / RebuildDynamic packet defines the loaded window (the squares it sent keys for); this keeps the
 * renderer's squares in step with it: builds every render level of the squares that entered the window (nearest first, ground level first, the
 * levels around the player's plane before the others), evicts the squares that left it (GPU buffers, shadow maps, decode caches), composes
 * instanced regions from their chunk templates, and re-meshes only the squares touched by live loc changes (ObjectAdd/Remove, varp/varbit
 * driven multi-state locs). Everything is a single serialised queue; the builders slice their work (sched.ts) so frames keep running.
 */
import type { SceneRenderer } from '../render/index.ts';
import { composeSquare, destinationSquares, squareSignature } from './dynamic.ts';
import type { LiveLoc } from './region.ts';

export interface StreamRebuild {
  keys: ReadonlyMap<number, readonly number[]>;
  baseX: number; baseY: number;
  dynamic?: boolean;
  templates?: readonly (number | null)[];
}
export interface StreamSource { x: number; y: number; plane: number; lastRebuild?: StreamRebuild; readonly varps: ReadonlyMap<number, number>; readonly varbits: ReadonlyMap<number, number>; }
type Task = { kind: 'build' | 'rebuild'; sx: number; sy: number; level: number };
const tkey = (level: number, sx: number, sy: number) => (level << 16) | (sx << 8) | sy;

export interface StreamStats { window: number[]; built: number; evicted: number; rebuilt: number; composed: number; failed: number; maxTaskMs: number; lastBuildMs: number; queue: number; sqLoaded: number; lastEvent: string; }

export class RegionStreamer {
  /** called when a square gets its first mesh / is removed (minimap, picking) */
  onSquare?: (sx: number, sy: number, what: 'loaded' | 'removed') => void;
  readonly stats: StreamStats = { window: [], built: 0, evicted: 0, rebuilt: 0, composed: 0, failed: 0, maxTaskMs: 0, lastBuildMs: 0, queue: 0, sqLoaded: 0, lastEvent: '' };
  private target = new Set<number>();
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

  constructor(private readonly scene: SceneRenderer, private readonly src: StreamSource) {
    const o = scene.data.options;
    o.varbit = id => src.varbits.get(id);
    o.varp = id => src.varps.get(id) ?? 0;
  }

  /** Cheap; call on every world change. Applies plane changes at once and a new region packet asynchronously. */
  sync() {
    const w = this.src; if (!w.x && !w.y) return;
    this.scene.setPlane(w.plane);
    const px = w.x >> 6, py = w.y >> 6;
    if (px !== this.px || py !== this.py) { this.px = px; this.py = py; this.scene.setEnvironment(px, py); }
    const rb = w.lastRebuild;
    if (rb !== this.seen || (!rb && !this.seen && this.target.size === 0)) {
      this.seen = rb;
      const token = ++this.windowToken;
      this.windowRun = this.windowRun.then(() => (token === this.windowToken ? this.applyWindow(rb) : undefined)).catch(e => { this.stats.failed++; console.error('region window failed', e); });
    }
  }
  /** Resolves once every queued build finished (the window applied and meshed). */
  async settled(): Promise<void> {
    await this.windowRun;
    if (!this.running && !this.queue.size) return;
    await new Promise<void>(r => this.waiters.push(r));
  }
  /** Squares of the current window (sx << 8 | sy). */
  get window(): ReadonlySet<number> { return this.target; }

  // ---- live changes ---------------------------------------------------------------------------------------------
  /** ObjectAdd / ObjectRemove from the world model: re-mesh the level of the touched square. */
  objectChanged(o: LiveLoc) {
    const data = this.scene.data, sqs = data.setLive(o);
    if (!sqs.length) return;
    this.markDirty(sqs, [data.levelOf(o.plane, o.x, o.y)], false);
    this.stats.lastEvent = `loc ${o.removed ? 'remove' : 'add'} ${o.id} @${o.x},${o.y},${o.plane}`;
  }
  /** ZoneClear: the server dropped every dynamic loc of the zone, the static map is back. */
  zoneCleared(x: number, y: number, plane: number) {
    const data = this.scene.data, sqs = data.clearLiveZone(x, y, plane);
    if (sqs.length) this.markDirty(sqs, [0, 1, 2, 3], false);
  }
  /** varp / varbit changed: re-mesh the squares whose multi-state locs now resolve to another state. */
  async varChanged(kind: 'varp' | 'varbit', id: number) {
    const data = this.scene.data; if (!data.locDeps.size) return;
    const sqs = await data.varChanged(kind, id);
    if (sqs.length) { this.markDirty(sqs, [0, 1, 2, 3], true); this.stats.lastEvent = `${kind} ${id} -> ${sqs.length} squares`; }
  }
  /** Queues re-meshing of levels of squares in the window (also creates a level that was empty before). `force`: rebuild even if the loc overrides are unchanged. */
  private markDirty(sqs: number[], levels: number[], force: boolean) {
    for (const sq of sqs) {
      if (!this.target.has(sq)) continue;
      for (const level of levels) { if (force) this.forced.add(tkey(level, sq >> 8, sq & 255)); this.enqueue({ kind: 'rebuild', sx: sq >> 8, sy: sq & 255, level }); }
    }
    void this.pump();
  }

  // ---- window --------------------------------------------------------------------------------------------------
  private async applyWindow(rb: StreamRebuild | undefined) {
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
        this.dynSig.set(key, sig); changedDyn.push(key); this.stats.composed++;
      }
    } else {
      if (data.dynamicMode) { data.dynamicMode = false; data.clearDynamic(); this.dynSig.clear(); }
      squares = rb ? [...rb.keys.keys()] : [];
      if (!squares.length) for (let sx = this.px - 1; sx <= this.px + 1; sx++) for (let sy = this.py - 1; sy <= this.py + 1; sy++) squares.push((sx << 8) | sy);
    }
    const target = new Set(squares);
    // evict what left the window
    for (const sq of [...this.known]) if (!target.has(sq)) {
      scene.removeSquare(sq >> 8, sq & 255); this.known.delete(sq); this.stats.evicted++;
      for (let l = 0; l < 4; l++) { const k = tkey(l, sq >> 8, sq & 255); this.queue.delete(k); this.builtSig.delete(k); this.attempted.delete(k); }
      this.onSquare?.(sq >> 8, sq & 255, 'removed');
    }
    this.target = target;
    // inputs of the new squares: loc files, terrain of the squares and their one-square ring (blending, heights)
    const need = new Set<number>(); for (const sq of squares) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) need.add((((sq >> 8) + dx) << 8) | ((sq & 255) + dy));
    const sources = new Set<number>();
    if (rb?.dynamic && rb.templates) for (const d of rb.templates) if (d !== null) sources.add((((d >>> 14) & 0x3ff) >> 3 << 8) | (((d >>> 3) & 0x7ff) >> 3));
    const needList = [...need];
    const [, terrains] = await Promise.all([Promise.all(squares.map(sq => data.placements(sq >> 8, sq & 255))), Promise.all(needList.map(sq => data.terrain(sq >> 8, sq & 255)))]);
    needList.forEach((sq, i) => data.terrainSync.set(sq, terrains[i]));
    // drop decode caches outside the window ring
    for (const sq of data.cachedSquareKeys()) if (!need.has(sq) && !sources.has(sq) && !target.has(sq)) data.evictSquare(sq >> 8, sq & 255);
    for (const sq of squares) {
      for (let level = 0; level < 4; level++) {
        const replace = changedDyn.includes(sq) && scene.hasSquare(sq >> 8, sq & 255, level);
        if (replace) { this.forced.add(tkey(level, sq >> 8, sq & 255)); this.enqueue({ kind: 'rebuild', sx: sq >> 8, sy: sq & 255, level }); }
        else if (!scene.hasSquare(sq >> 8, sq & 255, level) && !this.attempted.has(tkey(level, sq >> 8, sq & 255))) this.enqueue({ kind: 'build', sx: sq >> 8, sy: sq & 255, level });
      }
      this.known.add(sq);
    }
    this.stats.window = squares.slice(); this.stats.lastEvent = `window ${rb?.dynamic ? 'dynamic' : 'normal'} ${squares.length} squares in ${(performance.now() - t0).toFixed(0)}ms`;
    void this.pump();
  }

  // ---- queue ---------------------------------------------------------------------------------------------------
  private enqueue(t: Task) {
    const k = tkey(t.level, t.sx, t.sy), old = this.queue.get(k);
    if (old?.kind === 'rebuild') return;
    this.queue.set(k, t);
  }
  private priority(t: Task): number {
    const d = Math.hypot(t.sx - (this.src.x / 64), t.sy - (this.src.y / 64));
    if (t.kind === 'rebuild') return d * 0.01;
    if (t.level === 0) return 1 + d;
    return 10 + Math.abs(t.level - this.src.plane) * 20 + d;
  }
  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        let best: Task | undefined, bp = Infinity;
        for (const t of this.queue.values()) { const p = this.priority(t); if (p < bp) { bp = p; best = t; } }
        if (!best) break;
        this.queue.delete(tkey(best.level, best.sx, best.sy)); this.stats.queue = this.queue.size;
        await this.run(best);
      }
    } finally {
      this.running = false; this.stats.queue = this.queue.size;
      if (!this.queue.size) { const w = this.waiters.splice(0); for (const r of w) r(); } else void this.pump();
    }
  }
  private async run(t: Task) {
    const sq = (t.sx << 8) | t.sy, key = tkey(t.level, t.sx, t.sy);
    if (!this.target.has(sq)) return;
    const sig = this.scene.data.liveSignature(t.sx, t.sy);
    // a rebuild with unchanged loc overrides is skipped, unless a variable change / composed template asked for it
    if (t.kind === 'rebuild' && !this.forced.delete(key) && this.builtSig.get(key) === sig) return;
    const t0 = performance.now();
    try {
      const had = this.scene.hasSquare(t.sx, t.sy, t.level);
      this.builtSig.set(key, sig); this.attempted.add(key);
      const ok = await this.scene.buildLevel(t.sx, t.sy, t.level, t.kind === 'rebuild');
      if (!this.target.has(sq)) { this.scene.removeSquare(t.sx, t.sy); return; } // left the window while meshing
      if (t.kind === 'rebuild') this.stats.rebuilt++; else this.stats.built++;
      if (t.level === 0 && !had && ok) this.onSquare?.(t.sx, t.sy, 'loaded');
    } catch (e) {
      this.stats.failed++; console.error(`square ${t.sx}_${t.sy} level ${t.level} failed`, e);
    }
    const ms = performance.now() - t0; this.stats.lastBuildMs = ms; this.stats.maxTaskMs = Math.max(this.stats.maxTaskMs, ms);
    this.stats.sqLoaded = this.scene.loadedSquares().length;
  }
  private forced = new Set<number>();
}
