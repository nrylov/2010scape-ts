/**
 * Fallback persistent JS5 group store (IndexedDB), used where the Origin Private File System is unavailable (src/cache/store.ts picks the
 * backend). Holds the raw containers exactly as the server sent them, keyed by archive:group with the CRC of
 * the reference-table entry they were verified against. CacheRepository re-verifies every stored container (CRC32 + whirlpool from the
 * server's signed tables) before use, exactly like network data, and refetches on any mismatch, so the store can only ever save round
 * trips, never change content. Reads and writes are batched into one transaction per event-loop turn (thousands of model groups per
 * map square). Unavailable (private mode, quota, non-browser runtimes) = every call resolves undefined / is dropped.
 */
export interface GroupStore {
  /** `version`: the reference table's group version (the file store checks its revision trailer against it; IndexedDB keys by `crc`) */
  get(archive: number, group: number, crc: number, version?: number): Promise<Uint8Array | undefined>;
  put(archive: number, group: number, crc: number, raw: Uint8Array, version?: number): void;
  readonly stats: { hits: number; misses: number; writes: number; errors: number };
}
export interface IdbStore extends GroupStore { readonly quota: () => boolean; readonly ready: Promise<boolean>; close(): void }

const DB = '2010scape-js5', STORE = 'groups', VERSION = 1;
interface Row { crc: number; raw: ArrayBuffer }

export function openIdbStore(): IdbStore | undefined {
  const idb: IDBFactory | undefined = (globalThis as any).indexedDB;
  if (!idb) return undefined;
  let db: Promise<IDBDatabase | undefined> | undefined;
  const open = () => db ??= new Promise<IDBDatabase | undefined>(resolve => {
    // an open that never settles (seen in WebKit workers on a fresh profile while another context upgrades the database) must not stall
    // every cache read: after 3 s the store is treated as unavailable
    const timer = setTimeout(() => { stats.errors++; resolve(undefined); }, 3000);
    const done = resolve; resolve = (v => { clearTimeout(timer); done(v); }) as typeof resolve;
    try {
      const req = idb.open(DB, VERSION);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
      req.onerror = () => resolve(undefined);
      req.onblocked = () => resolve(undefined);
      req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); db = undefined; }; resolve(req.result); }; // another tab clearing / upgrading: let it
    } catch { resolve(undefined); }
  });
  const stats = { hits: 0, misses: 0, writes: 0, errors: 0 };
  let reads: { key: string; crc: number; resolve: (v: Uint8Array | undefined) => void }[] = [];
  let writes = new Map<string, Row>();
  let quotaFull = false, readScheduled = false, writeTimer: ReturnType<typeof setTimeout> | undefined;
  const flushReads = async () => {
    readScheduled = false;
    const batch = reads; reads = [];
    const d = await open();
    if (!d) { for (const r of batch) r.resolve(undefined); return; }
    try {
      const tx = d.transaction(STORE, 'readonly'), os = tx.objectStore(STORE);
      for (const r of batch) {
        const pending = writes.get(r.key);
        if (pending) { r.resolve(pending.crc === r.crc ? new Uint8Array(pending.raw) : undefined); continue; }
        const g = os.get(r.key);
        g.onsuccess = () => { const row = g.result as Row | undefined; if (row && row.crc === r.crc) { stats.hits++; r.resolve(new Uint8Array(row.raw)); } else { stats.misses++; r.resolve(undefined); } };
        g.onerror = () => { stats.errors++; r.resolve(undefined); };
      }
      tx.onabort = () => { for (const r of batch) r.resolve(undefined); };
    } catch { stats.errors++; for (const r of batch) r.resolve(undefined); }
  };
  const flushWrites = async () => {
    writeTimer = undefined;
    const batch = writes; writes = new Map();
    const d = await open(); if (!d || !batch.size) return;
    try {
      const tx = d.transaction(STORE, 'readwrite'), os = tx.objectStore(STORE);
      for (const [k, row] of batch) os.put(row, k);
      tx.oncomplete = () => { stats.writes += batch.size; };
      tx.onerror = () => { stats.errors++; };
      tx.onabort = () => { stats.errors++; if (/quota/i.test(String(tx.error?.name))) quotaFull = true; };
    } catch (e) { stats.errors++; if (/quota/i.test(String((e as Error)?.name))) quotaFull = true; }
  };
  return {
    stats, quota: () => quotaFull, ready: open().then(d => !!d), close() { void open().then(d => d?.close()); },
    get(archive, group, crc) {
      return new Promise(resolve => {
        reads.push({ key: `${archive}:${group}`, crc, resolve });
        if (!readScheduled) { readScheduled = true; queueMicrotask(() => void flushReads()); }
      });
    },
    put(archive, group, crc, raw) {
      if (quotaFull) return; // out of space: network only for what is not stored yet
      writes.set(`${archive}:${group}`, { crc, raw: raw.slice().buffer as ArrayBuffer });
      writeTimer ??= setTimeout(() => void flushWrites(), 200);
    },
  };
}

/** Deletes the IndexedDB databases of the client's caches (JS5 groups, derived textures); `blocked` = another tab still holds one open. */
export async function deleteIdbCaches(): Promise<{ deleted: string[]; blocked: string[] }> {
  const idb: IDBFactory | undefined = (globalThis as any).indexedDB, deleted: string[] = [], blocked: string[] = [];
  if (!idb) return { deleted, blocked };
  for (const name of [DB, '2010scape-derived']) {
    await new Promise<void>(resolve => { try { const r = idb.deleteDatabase(name); r.onsuccess = () => { deleted.push(name); resolve(); }; r.onerror = () => resolve(); r.onblocked = () => { blocked.push(name); resolve(); }; } catch { resolve(); } });
  }
  return { deleted, blocked };
}
