/**
 * Main-thread side of the scene workers: a pool of navigator.hardwareConcurrency - 1 workers (at most 4) that mesh map-square levels.
 * Workers fetch raw cache containers through `remote` (the page's JS5 connection) and keep their own decode caches; a build is sent to the
 * least busy worker together with the main-thread state it reads (BuildState). The vertex buffer comes back transferred (zero copy) and
 * goes back to that worker's pool after the GPU upload. `scenePool()` returns undefined when workers are unavailable (creation failed, no
 * Worker global, `?noworkers`): the renderer then meshes on the main thread as before.
 */
import type { GroupSource, PublicKey } from '../cache/repository.ts';
import type { GroupStore } from '../cache/store.ts';
import type { LocMesh } from '../scene/region.ts';
import type { BuildState, FromWorker, ToWorker, WireBuild } from './scene-wire.ts';
import { time } from '../scene/prof.ts';
import { setBzip2Offload } from '../cache/container.ts';
import { memoryHooks, diagHook } from '../debug/memory.ts';
import { budget } from '../render/budget.ts';
import { createSceneWorker, isWebKit, sharedSceneWorker } from './shared.ts';
import { vertexPoolStats } from '../scene/mesh.ts';

interface Slot { w: Worker; busy: number; tex: number; broken: boolean; alive?: boolean; watchdog?: ReturnType<typeof setTimeout>; started?: number }
export interface PoolBuild { result: WireBuild; slot: number }

export class ScenePool {
  private slots: Slot[] = [];
  private nextId = 0;
  private waits = new Map<number, { resolve: (r: PoolBuild) => void; reject: (e: Error) => void; slot: number }>();
  private meshSinks = new Map<number, (key: string, mesh: LocMesh) => void>();
  private nextClient = 0;
  readonly stats = { builds: 0, failed: 0, workerMs: 0, raw: 0 };
  /** per worker: its cumulative sync time per prof.ts bucket (diagnostics) */
  readonly prof: Record<string, number>[] = [];

  /** `socket`: JS5 relay URL the workers open their own connections to (absent: every container goes through `remote`) */
  constructor(private readonly remote: { source: GroupSource; key: PublicKey; store?: GroupStore }, size: number, factory: () => Worker, socket?: string) {
    const nocache = typeof location !== 'undefined' && /[?&]nocache(=|&|$)/.test(location.search);
    for (let i = 0; i < size; i++) {
      const w = factory(), slot: Slot = { w, busy: 0, tex: 0, broken: false }, index = i;
      w.onmessage = (e: MessageEvent<FromWorker>) => time('pool.receive', () => this.receive(index, e.data)); // e.data: the structured-clone read happens here
      w.onerror = e => { e.preventDefault?.(); this.fail(index, `scene worker failed: ${e.message} (${String(e.filename ?? '').split('/').pop()}:${e.lineno}:${e.colno})`); };
      w.onmessageerror = () => diagHook.event?.('worker-messageerror', { slot: index });
      // a worker whose script never starts (seen in WebKit: a second page of the same context got no running workers) must not hold builds
      slot.watchdog = setTimeout(() => { if (!slot.alive) this.fail(index, 'scene worker did not start'); }, 8000);
      w.postMessage({ t: 'init', key: remote.key, nocache, socket, store: !!remote.store, lowMemory: budget.lowMemory, lean: budget.leanLevel } satisfies ToWorker);
      this.slots.push(slot);
    }
  }
  get size() { return this.slots.filter(s => !s.broken).length; }
  /** Retires a worker: its build is rejected (the renderer meshes it on the main thread), other waits settle, later work goes elsewhere. */
  private fail(index: number, why: string) {
    const slot = this.slots[index]; if (!slot || slot.broken) return;
    slot.broken = true; clearTimeout(slot.watchdog); console.warn(why); diagHook.event?.('worker-fail', { slot: index, why });
    slot.w.onmessage = null; // not terminated: terminating a worker stuck inside WebKit can block the page thread; it is simply dropped
    for (const [id, x] of this.waits) if (x.slot === index) { this.waits.delete(id); x.reject(new Error(why)); }
    for (const x of this.unzipWaits.values()) x.reject(new Error(why)); this.unzipWaits.clear(); // callers decompress themselves
    for (const r of this.texWaits.values()) r(null); this.texWaits.clear();
    this.dispatch();
  }
  /** a build that takes longer than this (ms) retires its worker (fallback: main thread); a cold square under heavy machine load takes ~2-3 s */
  static buildTimeoutMs = 15000;
  /** A renderer's id in the workers; `onMesh` receives the loc meshes its picking entries reference. */
  client(onMesh: (key: string, mesh: LocMesh) => void): number { const id = ++this.nextClient; this.meshSinks.set(id, onMesh); return id; }
  dispose(client: number) { this.meshSinks.delete(client); this.broadcast({ t: 'dispose', client }); }
  /** The main thread dropped these loc meshes: the workers send them again when a build needs them. */
  forget(client: number, keys: string[]) { if (keys.length) this.broadcast({ t: 'forget', client, keys }); }
  /** Resolves once every build that is in flight now has answered (later builds were dispatched after any message posted before this call). */
  inflightDone(): Promise<void> { const ids = [...this.waits.keys()]; return new Promise(r => { const check = () => (ids.some(id => this.waits.has(id)) ? setTimeout(check, 50) : r()); check(); }); }
  evict(client: number, sx: number, sy: number) { this.broadcast({ t: 'evict', client, sx, sy }); }
  private broadcast(m: ToWorker) { for (const s of this.slots) if (!s.broken) s.w.postMessage(m); }

  /**
   * Queues a build; one build is in flight per worker (the worker runs them serially anyway, and a queued build must stay re-orderable).
   * The newest renderer goes first (the game scene before a title scene still loading behind the login box), FIFO within a renderer.
   */
  build(client: number, sx: number, sy: number, level: number, state: BuildState): Promise<PoolBuild> {
    return new Promise<PoolBuild>((resolve, reject) => { this.pending.push({ client, sx, sy, level, state, resolve, reject }); this.dispatch(); });
  }
  private pending: { client: number; sx: number; sy: number; level: number; state: BuildState; resolve: (r: PoolBuild) => void; reject: (e: Error) => void }[] = [];
  private dispatch() {
    for (;;) {
      if (!this.pending.length) return;
      let best = -1;
      for (let i = 0; i < this.slots.length; i++) { const s = this.slots[i]; if (!s.broken && s.alive && !s.busy && (best < 0 || s.tex < this.slots[best].tex)) best = i; }
      if (best < 0) { if (!this.size) for (const j of this.pending.splice(0)) j.reject(new Error('no scene worker')); return; }
      let pick = 0; for (let i = 1; i < this.pending.length; i++) if (this.pending[i].client > this.pending[pick].client) pick = i;
      const job = this.pending.splice(pick, 1)[0], id = ++this.nextId, slot = this.slots[best], slotIndex = best;
      slot.busy++;
      this.waits.set(id, { resolve: r => { slot.busy--; job.resolve(r); this.dispatch(); }, reject: e => { slot.busy--; job.reject(e); this.dispatch(); }, slot: slotIndex });
      slot.w.postMessage({ t: 'build', id, client: job.client, sx: job.sx, sy: job.sy, level: job.level, state: job.state } satisfies ToWorker);
      clearTimeout(slot.watchdog); slot.watchdog = setTimeout(() => { if (this.waits.has(id)) this.fail(slotIndex, 'scene worker build timed out'); }, ScenePool.buildTimeoutMs);
    }
  }
  private texWaits = new Map<number, (a: Int32Array | null) => void>();
  /** Procedural material pixels from the least busy worker (TextureAtlas.offload). */
  texture(tex: number, size: number, flipV: boolean | undefined, brightness: number): Promise<Int32Array | null> {
    let best = -1;
    for (let i = 0; i < this.slots.length; i++) { const s = this.slots[i]; if (!s.broken && s.alive && (best < 0 || s.busy + s.tex < this.slots[best].busy + this.slots[best].tex)) best = i; }
    if (best < 0) return Promise.resolve(null); // none running (yet): the atlas generates it
    const id = ++this.nextId, slot = this.slots[best];
    slot.tex++;
    // no answer in 4 s (a stalled worker): null, the atlas generates it on the main thread rather than keep the square waiting
    return new Promise<Int32Array | null>(resolve => {
      const timer = setTimeout(() => { if (this.texWaits.delete(id)) { console.warn('scene worker texture timed out', tex, best); slot.w.postMessage({ t: 'probe' } satisfies ToWorker); resolve(null); } }, 4000);
      this.texWaits.set(id, a => { clearTimeout(timer); resolve(a); });
      slot.w.postMessage({ t: 'tex', id, tex, size, flipV, brightness } satisfies ToWorker);
    }).finally(() => { slot.tex--; });
  }
  private unzipWaits = new Map<number, { resolve: (b: Uint8Array) => void; reject: (e: Error) => void }>();
  private unzipNext = 0;
  /** bzip2 decompression for the main thread's cache (container.ts offload), round-robin over the workers. */
  bunzip2(payload: Uint8Array, length: number): Promise<Uint8Array> {
    const live = this.slots.filter(s => !s.broken && s.alive); if (!live.length) return Promise.reject(new Error('no scene worker running'));
    const slot = live[this.unzipNext++ % live.length], id = ++this.nextId, copy = payload.slice();
    return new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => { if (this.unzipWaits.delete(id)) reject(new Error('scene worker bunzip2 timed out')); }, 5000); // the caller decompresses itself
      this.unzipWaits.set(id, { resolve: b => { clearTimeout(timer); resolve(b); }, reject: e => { clearTimeout(timer); reject(e); } });
      slot.w.postMessage({ t: 'bunzip', id, payload: copy, length } satisfies ToWorker, [copy.buffer]);
    });
  }
  private memWaits = new Map<number, (info: Record<string, unknown>) => void>();
  /** Each running worker's memory counters (vertex pool, decode caches, decoded groups); null for a worker that does not answer in 2 s. */
  memory(): Promise<(Record<string, unknown> | null)[]> {
    return Promise.all(this.slots.map((s, i) => s.broken || !s.alive ? Promise.resolve(null) : new Promise<Record<string, unknown> | null>(resolve => {
      const timer = setTimeout(() => { this.memWaits.delete(i); resolve(null); }, 2000);
      this.memWaits.set(i, info => { clearTimeout(timer); resolve(info); });
      s.w.postMessage({ t: 'probe', quiet: true } satisfies ToWorker);
    })));
  }
  /** Hands a vertex buffer back to the worker that filled it (its pooled stores, scene/mesh.ts). */
  recycle(slot: number, buf: ArrayBufferLike) { const s = this.slots[slot]; if (s && !s.broken && buf instanceof ArrayBuffer && buf.byteLength) s.w.postMessage({ t: 'recycle', buf } satisfies ToWorker, [buf]); }

  private receive(slot: number, m: FromWorker) {
    const sl = this.slots[slot];
    if (!sl.alive) { sl.alive = true; if (!sl.busy) clearTimeout(sl.watchdog); this.dispatch(); }
    if (m.t === 'hello' || m.t === 'storage') return; // storage answers go to the store's own listener
    if (m.t === 'sget') {
      const w = sl.w, st = this.remote.store;
      void (st ? st.get(m.archive, m.group, m.crc, m.version) : Promise.resolve(undefined)).then(raw => { const copy = raw?.slice(); w.postMessage({ t: 'sget', id: m.id, raw: copy } satisfies ToWorker, copy ? [copy.buffer] : []); }, () => w.postMessage({ t: 'sget', id: m.id } satisfies ToWorker));
      return;
    }
    if (m.t === 'sput') { this.remote.store?.put(m.archive, m.group, m.crc, m.raw, m.version); return; }
    if (m.t === 'probe') { const w = this.memWaits.get(slot); if (m.info.quiet && w) { this.memWaits.delete(slot); w(m.info); } else console.warn('scene worker probe', slot, JSON.stringify(m.info)); return; }
    if (m.t === 'raw') {
      this.stats.raw++;
      const w = this.slots[slot].w;
      this.remote.source.request(m.archive, m.group).then(raw => { const copy = raw.slice(); w.postMessage({ t: 'raw', id: m.id, raw: copy } satisfies ToWorker, [copy.buffer]); },
        e => w.postMessage({ t: 'raw', id: m.id, err: String((e as Error)?.message ?? e) } satisfies ToWorker));
    } else if (m.t === 'meshes') {
      const sink = this.meshSinks.get(m.client); if (sink) for (const [k, mesh] of m.list) sink(k, mesh);
    } else if (m.t === 'bunzip') {
      const r = this.unzipWaits.get(m.id); this.unzipWaits.delete(m.id); if (r) { if (m.out) r.resolve(m.out); else r.reject(new Error(m.err ?? 'bunzip2 failed')); }
    } else if (m.t === 'tex') {
      const r = this.texWaits.get(m.id); this.texWaits.delete(m.id); if (r) r(m.argb); else console.warn('scene worker texture answered after its timeout');
    } else if (m.t === 'built') {
      const w = this.waits.get(m.id); if (!w) return; this.waits.delete(m.id); clearTimeout(sl.watchdog);
      if (m.result) { this.stats.builds++; this.stats.workerMs += m.result.ms; if (m.result.prof) this.prof[slot] = m.result.prof; w.resolve({ result: m.result, slot }); } else { this.stats.failed++; w.reject(new Error(m.err ?? 'build failed')); }
    }
  }
}

let shared: ScenePool | null | undefined;
/** The page's pool (created on first use), or undefined when the scene must be meshed on the main thread. */
export function scenePool(remote: { source: GroupSource; key: PublicKey; store?: GroupStore } | undefined): ScenePool | undefined {
  if (shared !== undefined) return shared ?? undefined;
  shared = null;
  try {
    if (!remote || typeof Worker === 'undefined') return undefined;
    if (typeof location !== 'undefined' && /[?&]noworkers(=|&|$)/.test(location.search)) return undefined;
    const forced = typeof location !== 'undefined' ? Number(/[?&]workers=(\d+)/.exec(location.search)?.[1] ?? NaN) : NaN;
    if (forced === 0) return undefined;
    // WebKit (JavaScriptCore): with two or more worker VMs the page intermittently deadlocks for good: every thread's GC waits in
    // JITWorklist::suspendAllThreads (macOS `sample` of a hung page, tests/world-entry-loop.ts SAMPLE=1: ~1 in 10 entries with 2 or 4
    // workers, 0 in 45 with one). One worker there; Chromium / Firefox get hardwareConcurrency - 1 (at most 4).
    // That one also hosts the persistent storage (src/workers/shared.ts): a separate storage worker brought the deadlock back.
    const webkit = isWebKit();
    const n = forced > 0 ? Math.min(8, forced) : webkit ? 1 : Math.max(1, Math.min(4, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) - 1));
    const socket = typeof location !== 'undefined' && !/[?&]noworkersocket(=|&|$)/.test(location.search) ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/socket` : undefined; // main.ts' relay
    const pool = shared = new ScenePool(remote, n, () => webkit && n === 1 ? sharedSceneWorker() : createSceneWorker(), socket);
    memoryHooks.workers = () => pool.memory(); memoryHooks.vertexPool = vertexPoolStats;
    setBzip2Offload((payload, length) => pool.size ? pool.bunzip2(payload, length) : Promise.reject(new Error('no scene worker')));
  } catch (e) { console.warn('scene workers unavailable, meshing on the main thread', e); shared = null; }
  return shared ?? undefined;
}
