/**
 * The persistent JS5 group store the repository uses: containers exactly as the server sent them, keyed by (archive, group).
 * Backends, best first (the choice is reported by `info()` and in the diagnostics beacons):
 *   fsa  a folder the user picked on Chromium desktop (src/cache/fsa.ts), same file layout as opfs
 *   opfs the Origin Private File System: `.2010scape/main_file_cache.dat2` + `.idx0..255` in the genuine Jagex store format
 *        (src/cache/jagex-store.ts), read/written by a dedicated worker (src/cache/storage-worker.ts)
 *   idb  IndexedDB (browsers without OPFS access, e.g. some private modes)
 *   none storage unavailable, locked by another tab, over quota or switched off: the game runs on the network alone
 * CacheRepository re-verifies every stored container (CRC32 + whirlpool of the signed reference tables) like network data, so a stale or
 * damaged entry costs one refetch and the store can never change what the game shows. Reads are on demand; nothing is held in RAM here.
 */
import { openIdbStore, deleteIdbCaches, type GroupStore, type IdbStore } from './idb-store.ts';
import type { Backend, StorageIn, StorageOut, StorageStatus } from './storage-wire.ts';
import { loadFolder, folderPermission, fsaSupported } from './fsa.ts';
export type { GroupStore } from './idb-store.ts';

export type BackendName = Backend | 'idb' | 'none';
export interface StoreInfo {
  backend: BackendName; reason?: string;
  /** bytes of the data file (opfs/fsa), 0 for idb */
  bytes: number; wasted: number; entries: { reads: number; writes: number; rejected: number; errors: number };
  quota: boolean; persisted?: boolean; usage?: number; quotaBytes?: number;
  folder?: string; folderNeedsPermission?: boolean; fsaSupported: boolean; locked: boolean;
}

export interface PersistentStore extends GroupStore {
  readonly backend: BackendName;
  readonly ready: Promise<BackendName>;
  info(): Promise<StoreInfo>;
  /** empties every backend (files, IndexedDB, derived textures); the page should reload afterwards */
  clear(): Promise<{ blocked: string[] }>;
  /** closes the files for a directory-level operation (export/import) and reopens them */
  pause(): Promise<void>; resume(): Promise<void>;
  importChunk(name: string, offset: number, data: Uint8Array, last: boolean): Promise<void>;
  /** switches to a (newly picked or re-granted) folder, copying the OPFS cache into an empty one */
  useFolder(handle: unknown, copy: boolean): Promise<BackendName>;
  /** the OPFS directory (for export on the main thread) */
  storage?: unknown;
}

/** What the store needs of the thread that owns the files: a Worker, or the storage part of the scene worker (src/workers/shared.ts). */
export interface StorageTransport {
  postMessage(m: StorageIn, transfer?: Transferable[]): void; terminate(): void;
  onmessage: ((e: { data: unknown }) => void) | null; onerror: ((e: ErrorEvent) => void) | null;
}
let transport = (): StorageTransport => new Worker(new URL('./storage-worker.ts', import.meta.url), { type: 'module' }) as unknown as StorageTransport;
/** Selects where the storage runs; call before the first store is opened (main.ts). */
export function setStorageTransport(factory: () => StorageTransport) { transport = factory; }

const supportsOpfs = () => typeof Worker !== 'undefined' && typeof navigator !== 'undefined' && typeof (navigator as any).storage?.getDirectory === 'function';
let shared: PersistentStore | null | undefined;

/** The page's store (one per page; null/undefined when persistence is switched off or impossible). */
export function openGroupStore(): GroupStore | undefined {
  if (shared !== undefined) return shared ?? undefined;
  const loc = (globalThis as any).location as Location | undefined;
  if (loc && /[?&]nocache(=|&|$)/.test(loc.search)) { shared = null; return undefined; } // cold-cache measurements
  if (!supportsOpfs() && !(globalThis as any).indexedDB) { shared = null; return undefined; }
  shared = createStore();
  return shared;
}
/** The store when the page has one (diagnostics, panel). */
export const currentStore = (): PersistentStore | undefined => shared ?? undefined;

function createStore(): PersistentStore {
  const stats = { hits: 0, misses: 0, writes: 0, errors: 0 };
  let worker: StorageTransport | undefined, idb: IdbStore | undefined, backend: BackendName = 'none', reason: string | undefined, locked = false, persisted: boolean | undefined, folderName: string | undefined, folderNeeds = false;
  let nextId = 0, timeouts = 0; const waits = new Map<number, (m: StorageOut) => void>();
  let wstatus: StorageStatus | undefined;

  const send = (m: StorageIn, transfer: Transferable[] = []) => worker!.postMessage(m, transfer);
  const call = <T extends StorageOut>(make: (id: number) => StorageIn, ms = 8000, transfer: Transferable[] = []) => new Promise<T | undefined>(resolve => {
    if (!worker) return resolve(undefined);
    const id = ++nextId, timer = setTimeout(() => { waits.delete(id); resolve(undefined); }, ms);
    waits.set(id, m => { clearTimeout(timer); resolve(m as T); }); send(make(id), transfer);
  });
  const startWorker = (init: StorageIn) => new Promise<StorageOut>(resolve => {
    worker?.terminate(); waits.clear();
    const w = worker = transport();
    const timer = setTimeout(() => { resolve({ t: 'failed', reason: 'storage worker did not start', locked: false }); }, 12000);
    w.onmessage = e => {
      const m = e.data as StorageOut;
      if (m.t === 'ready' || m.t === 'failed') { clearTimeout(timer); resolve(m); return; }
      const id = (m as { id?: number }).id; if (id !== undefined) { const r = waits.get(id); waits.delete(id); r?.(m); }
    };
    w.onerror = ev => { clearTimeout(timer); resolve({ t: 'failed', reason: String(ev.message ?? 'worker error').slice(0, 160), locked: false }); };
    w.postMessage(init);
  });
  const fallbackIdb = async (why: string) => {
    worker?.terminate(); worker = undefined;
    idb = openIdbStore();
    if (idb && await idb.ready) { backend = 'idb'; reason = why; } else { idb = undefined; backend = 'none'; reason = why + '; no IndexedDB'; }
    return backend;
  };
  const adopt = async (init: StorageIn, label: Backend): Promise<boolean> => {
    const r = await startWorker(init);
    if (r.t === 'ready') { backend = label; wstatus = r.status; reason = undefined; locked = false; return true; }
    if (r.t === 'failed') { reason = r.reason; locked = r.locked; }
    worker?.terminate(); worker = undefined; return false;
  };
  const ready = (async (): Promise<BackendName> => {
    try {
      try { if (typeof navigator !== 'undefined' && (navigator as any).storage?.persist) persisted = await (navigator as any).storage.persist(); } catch { /* unsupported */ }
      if (fsaSupported()) {
        try {
          const h = await loadFolder();
          if (h) { folderName = h.name; if (await folderPermission(h) === 'granted') { if (await adopt({ t: 'init', backend: 'fsa', dir: h }, 'fsa')) return backend; } else folderNeeds = true; }
        } catch { /* fall through to OPFS */ }
      }
      if (supportsOpfs()) {
        if (await adopt({ t: 'init', backend: 'opfs' }, 'opfs')) return backend;
        if (locked) { backend = 'none'; return backend; } // another tab owns the files: this one runs on the network alone (never two copies of the cache)
      }
      return await fallbackIdb(reason ?? 'no OPFS');
    } catch (e) { return await fallbackIdb(String((e as Error)?.message ?? e)); }
  })();

  const store: PersistentStore = {
    stats, ready,
    get backend() { return backend; },
    async get(archive, group, crc, version) {
      const b = await Promise.race([ready, new Promise<BackendName>(r => setTimeout(() => r('none'), 6000))]);
      if (b === 'idb') return idb!.get(archive, group, crc, version);
      if (b === 'none' || !worker) return undefined;
      const m = await call<Extract<StorageOut, { t: 'got' }>>(id => ({ t: 'get', id, archive, group, version }), 5000);
      if (!m) { if (++timeouts >= 3) { backend = 'none'; reason = 'storage worker stopped answering'; worker?.terminate(); worker = undefined; } stats.errors++; return undefined; }
      timeouts = 0;
      if (m.raw) { stats.hits++; return m.raw; }
      stats.misses++; return undefined;
    },
    put(archive, group, crc, raw, version) {
      if (backend === 'idb') { idb!.put(archive, group, crc, raw, version); stats.writes++; return; }
      if (backend === 'none' || !worker) return;
      const copy = raw.slice(); stats.writes++;
      send({ t: 'put', archive, group, version, raw: copy }, [copy.buffer as ArrayBuffer]);
    },
    async info() {
      await ready;
      let est: { usage?: number; quota?: number } = {};
      try { est = (await (navigator as any).storage?.estimate?.()) ?? {}; } catch { /* unsupported */ }
      if (backend === 'opfs' || backend === 'fsa') { const m = await call<Extract<StorageOut, { t: 'status' }>>(id => ({ t: 'status', id }), 4000); if (m) wstatus = m.status; }
      return { backend, reason, bytes: wstatus && (backend === 'opfs' || backend === 'fsa') ? wstatus.bytes : 0, wasted: wstatus?.wasted ?? 0,
        entries: { reads: wstatus?.reads ?? stats.hits, writes: wstatus?.writes ?? stats.writes, rejected: wstatus?.rejected ?? 0, errors: (wstatus?.errors ?? 0) + stats.errors },
        quota: !!wstatus?.quota || !!idb?.quota(), persisted, usage: est.usage, quotaBytes: est.quota, folder: folderName, folderNeedsPermission: folderNeeds, fsaSupported: fsaSupported(), locked };
    },
    async clear() {
      await ready; let blocked: string[] = [];
      if (worker) await call(id => ({ t: 'clear', id }), 60000);
      idb?.close(); blocked = (await deleteIdbCaches()).blocked;
      if (backend === 'idb') { idb = openIdbStore(); await idb?.ready; } // the page keeps running: reopen the emptied database
      try { for (const k of await (globalThis as any).caches?.keys?.() ?? []) if (/^rs623-/.test(k)) await (globalThis as any).caches.delete(k); } catch { /* none */ }
      return { blocked };
    },
    async pause() { await ready; if (worker) await call(id => ({ t: 'pause', id }), 30000); },
    async resume() { if (worker) await call(id => ({ t: 'resume', id }), 30000); },
    async importChunk(name, offset, data, last) { const m = await call<Extract<StorageOut, { t: 'done' }>>(id => ({ t: 'import', id, name, offset, data, last }), 60000, [data.buffer as ArrayBuffer]); if (!m || m.error) throw new Error(m?.error ?? 'import timed out'); },
    async useFolder(handle, copy) {
      const h = handle as { name: string };
      if (await adopt({ t: 'init', backend: 'fsa', dir: handle, copyFromOpfs: copy }, 'fsa')) { folderName = h.name; folderNeeds = false; return backend; }
      // the folder cannot be used: back to OPFS
      if (!(await adopt({ t: 'init', backend: 'opfs' }, 'opfs'))) await fallbackIdb(reason ?? 'folder unusable');
      return backend;
    },
  };
  return store;
}
