/**
 * Persistent JS5 group store (IndexedDB). Holds the raw containers exactly as the server sent them, keyed by archive:group with the CRC of
 * the reference-table entry they were verified against. CacheRepository re-verifies every stored container (CRC32 + whirlpool from the
 * server's signed tables) before use, exactly like network data, and refetches on any mismatch, so the store can only ever save round
 * trips, never change content. Reads and writes are batched into one transaction per event-loop turn (thousands of model groups per
 * map square). Unavailable (private mode, quota, non-browser runtimes) = every call resolves undefined / is dropped.
 */
export interface GroupStore {
  get(archive: number, group: number, crc: number): Promise<Uint8Array | undefined>;
  put(archive: number, group: number, crc: number, raw: Uint8Array): void;
  readonly stats: { hits: number; misses: number; writes: number; errors: number };
}

const DB = '2010scape-js5', STORE = 'groups', VERSION = 1;
interface Row { crc: number; raw: ArrayBuffer }

export function openGroupStore(): GroupStore | undefined {
  const idb: IDBFactory | undefined = (globalThis as any).indexedDB;
  if (!idb) return undefined;
  const loc = (globalThis as any).location as Location | undefined;
  if (loc && /[?&]nocache(=|&|$)/.test(loc.search)) return undefined; // cold-cache measurements
  let db: Promise<IDBDatabase | undefined> | undefined;
  const open = () => db ??= new Promise<IDBDatabase | undefined>(resolve => {
    // an open that never settles (seen in WebKit workers on a fresh profile while another context upgrades the database) must not stall
    // every cache read: after 3 s the store is treated as unavailable
    const timer = setTimeout(() => { stats.errors++; resolve(undefined); }, 3000);
    const done = resolve; resolve = (v => { clearTimeout(timer); done(v); }) as typeof resolve;
    try {
      const req = idb.open(DB, VERSION);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
      req.onblocked = () => resolve(undefined);
    } catch { resolve(undefined); }
  });
  const stats = { hits: 0, misses: 0, writes: 0, errors: 0 };
  let reads: { key: string; crc: number; resolve: (v: Uint8Array | undefined) => void }[] = [];
  let writes = new Map<string, Row>();
  let readScheduled = false, writeTimer: ReturnType<typeof setTimeout> | undefined;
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
    } catch { stats.errors++; }
  };
  void open();
  return {
    stats,
    get(archive, group, crc) {
      return new Promise(resolve => {
        reads.push({ key: `${archive}:${group}`, crc, resolve });
        if (!readScheduled) { readScheduled = true; queueMicrotask(() => void flushReads()); }
      });
    },
    put(archive, group, crc, raw) {
      writes.set(`${archive}:${group}`, { crc, raw: raw.slice().buffer as ArrayBuffer });
      writeTimer ??= setTimeout(() => void flushWrites(), 200);
    },
  };
}
