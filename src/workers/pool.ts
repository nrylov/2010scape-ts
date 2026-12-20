/**
 * Main-thread side of the scene workers: a pool of navigator.hardwareConcurrency - 1 workers (at most 4) that mesh map-square levels.
 * Workers fetch raw cache containers through `remote` (the page's JS5 connection) and keep their own decode caches; a build is sent to the
 * least busy worker together with the main-thread state it reads (BuildState). The vertex buffer comes back transferred (zero copy) and
 * goes back to that worker's pool after the GPU upload. `scenePool()` returns undefined when workers are unavailable (creation failed, no
 * Worker global, `?noworkers`): the renderer then meshes on the main thread as before.
 */
import type { GroupSource, PublicKey } from '../cache/repository.ts';
import type { LocMesh } from '../scene/region.ts';
import type { BuildState, FromWorker, ToWorker, WireBuild } from './scene-wire.ts';
import { time } from '../scene/prof.ts';

interface Slot { w: Worker; busy: number; broken: boolean }
export interface PoolBuild { result: WireBuild; slot: number }

export class ScenePool {
  private slots: Slot[] = [];
  private nextId = 0;
  private waits = new Map<number, { resolve: (r: PoolBuild) => void; reject: (e: Error) => void; slot: number }>();
  private meshSinks = new Map<number, (key: string, mesh: LocMesh) => void>();
  private nextClient = 0;
  readonly stats = { builds: 0, failed: 0, workerMs: 0, raw: 0 };

  constructor(private readonly remote: { source: GroupSource; key: PublicKey }, size: number, factory: () => Worker) {
    const nocache = typeof location !== 'undefined' && /[?&]nocache(=|&|$)/.test(location.search);
    for (let i = 0; i < size; i++) {
      const w = factory(), slot: Slot = { w, busy: 0, broken: false }, index = i;
      w.onmessage = (e: MessageEvent<FromWorker>) => time('pool.receive', () => this.receive(index, e.data)); // e.data: the structured-clone read happens here
      w.onerror = e => { slot.broken = true; console.warn('scene worker failed', e.message); for (const [id, x] of this.waits) if (x.slot === index) { this.waits.delete(id); x.reject(new Error('scene worker failed')); } };
      w.postMessage({ t: 'init', key: remote.key, nocache } satisfies ToWorker);
      this.slots.push(slot);
    }
  }
  get size() { return this.slots.filter(s => !s.broken).length; }
  /** A renderer's id in the workers; `onMesh` receives the loc meshes its picking entries reference. */
  client(onMesh: (key: string, mesh: LocMesh) => void): number { const id = ++this.nextClient; this.meshSinks.set(id, onMesh); return id; }
  dispose(client: number) { this.meshSinks.delete(client); this.broadcast({ t: 'dispose', client }); }
  evict(client: number, sx: number, sy: number) { this.broadcast({ t: 'evict', client, sx, sy }); }
  private broadcast(m: ToWorker) { for (const s of this.slots) if (!s.broken) s.w.postMessage(m); }

  build(client: number, sx: number, sy: number, level: number, state: BuildState): Promise<PoolBuild> {
    let best = -1;
    for (let i = 0; i < this.slots.length; i++) { const s = this.slots[i]; if (!s.broken && (best < 0 || s.busy < this.slots[best].busy)) best = i; }
    if (best < 0) return Promise.reject(new Error('no scene worker'));
    const id = ++this.nextId, slot = this.slots[best];
    slot.busy++;
    return new Promise<PoolBuild>((resolve, reject) => {
      this.waits.set(id, { resolve, reject, slot: best });
      slot.w.postMessage({ t: 'build', id, client, sx, sy, level, state } satisfies ToWorker);
    }).finally(() => { slot.busy--; });
  }
  /** Hands a vertex buffer back to the worker that filled it (its pooled stores, scene/mesh.ts). */
  recycle(slot: number, buf: ArrayBufferLike) { const s = this.slots[slot]; if (s && !s.broken && buf instanceof ArrayBuffer && buf.byteLength) s.w.postMessage({ t: 'recycle', buf } satisfies ToWorker, [buf]); }

  private receive(slot: number, m: FromWorker) {
    if (m.t === 'raw') {
      this.stats.raw++;
      const w = this.slots[slot].w;
      this.remote.source.request(m.archive, m.group).then(raw => { const copy = raw.slice(); w.postMessage({ t: 'raw', id: m.id, raw: copy } satisfies ToWorker, [copy.buffer]); },
        e => w.postMessage({ t: 'raw', id: m.id, err: String((e as Error)?.message ?? e) } satisfies ToWorker));
    } else if (m.t === 'meshes') {
      const sink = this.meshSinks.get(m.client); if (sink) for (const [k, mesh] of m.list) sink(k, mesh);
    } else if (m.t === 'built') {
      const w = this.waits.get(m.id); if (!w) return; this.waits.delete(m.id);
      if (m.result) { this.stats.builds++; this.stats.workerMs += m.result.ms; w.resolve({ result: m.result, slot }); } else { this.stats.failed++; w.reject(new Error(m.err ?? 'build failed')); }
    }
  }
}

let shared: ScenePool | null | undefined;
/** The page's pool (created on first use), or undefined when the scene must be meshed on the main thread. */
export function scenePool(remote: { source: GroupSource; key: PublicKey } | undefined): ScenePool | undefined {
  if (shared !== undefined) return shared ?? undefined;
  shared = null;
  try {
    if (!remote || typeof Worker === 'undefined') return undefined;
    if (typeof location !== 'undefined' && /[?&]noworkers(=|&|$)/.test(location.search)) return undefined;
    const n = Math.max(1, Math.min(4, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) - 1));
    shared = new ScenePool(remote, n, () => new Worker(new URL('./scene-worker.ts', import.meta.url), { type: 'module' }));
  } catch (e) { console.warn('scene workers unavailable, meshing on the main thread', e); shared = null; }
  return shared ?? undefined;
}
