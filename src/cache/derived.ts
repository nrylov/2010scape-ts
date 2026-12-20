/**
 * Persistent store of DERIVED data (generated material textures), IndexedDB. Unlike the JS5 store (store.ts) the content cannot be verified
 * against the server's tables, so every entry is tied to the exact client build: the namespace is the URL of the hashed production chunk that
 * contains the generator (any code change = new chunk hash = the old entries are dropped). Dev builds (no hashed chunk) never persist.
 * Reads/writes are batched per event-loop turn. Unavailable = misses.
 */
export interface DerivedStore {
  getMany(keys: string[]): Promise<(ArrayBuffer | undefined)[]>;
  put(key: string, value: ArrayBuffer): void;
  readonly stats: { hits: number; misses: number; writes: number };
}

const DB = '2010scape-derived', STORE = 'entries', META = 'meta';

export function openDerivedStore(namespace: string, buildUrl: string): DerivedStore | undefined {
  const idb: IDBFactory | undefined = (globalThis as any).indexedDB;
  const loc = (globalThis as any).location as Location | undefined;
  if (!idb || !loc || /[?&]nocache(=|&|$)/.test(loc.search)) return undefined;
  if (!/-[A-Za-z0-9_-]{6,}\.js$/.test(new URL(buildUrl, loc.href).pathname)) return undefined; // not a hashed production chunk
  const version = `${namespace}|${new URL(buildUrl, loc.href).pathname}`;
  const stats = { hits: 0, misses: 0, writes: 0 };
  const db = new Promise<IDBDatabase | undefined>(resolve => {
    try {
      const req = idb.open(DB, 1);
      req.onupgradeneeded = () => { const d = req.result; if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE); if (!d.objectStoreNames.contains(META)) d.createObjectStore(META); };
      req.onerror = () => resolve(undefined); req.onblocked = () => resolve(undefined);
      req.onsuccess = () => {
        const d = req.result;
        try { // another build wrote this store: drop its entries (one namespace per build)
          const tx = d.transaction([STORE, META], 'readwrite'), meta = tx.objectStore(META), g = meta.get(namespace);
          g.onsuccess = () => { if (g.result !== version) { tx.objectStore(STORE).clear(); meta.put(version, namespace); } };
          tx.oncomplete = () => resolve(d); tx.onerror = () => resolve(undefined); tx.onabort = () => resolve(undefined);
        } catch { resolve(undefined); }
      };
    } catch { resolve(undefined); }
  });
  let writes = new Map<string, ArrayBuffer>(), timer: ReturnType<typeof setTimeout> | undefined;
  const k = (key: string) => `${namespace}:${key}`;
  return {
    stats,
    async getMany(keys) {
      const d = await db; if (!d || !keys.length) return keys.map(() => undefined);
      return new Promise(resolve => {
        const out: (ArrayBuffer | undefined)[] = new Array(keys.length).fill(undefined);
        try {
          const tx = d.transaction(STORE, 'readonly'), os = tx.objectStore(STORE);
          keys.forEach((key, i) => { const g = os.get(k(key)); g.onsuccess = () => { const v = g.result; if (v instanceof ArrayBuffer) { out[i] = v; stats.hits++; } else stats.misses++; }; });
          tx.oncomplete = () => resolve(out); tx.onerror = () => resolve(out); tx.onabort = () => resolve(out);
        } catch { resolve(out); }
      });
    },
    put(key, value) {
      writes.set(k(key), value);
      timer ??= setTimeout(async () => {
        timer = undefined; const batch = writes; writes = new Map();
        const d = await db; if (!d) return;
        try { const tx = d.transaction(STORE, 'readwrite'), os = tx.objectStore(STORE); for (const [kk, v] of batch) os.put(v, kk); tx.oncomplete = () => { stats.writes += batch.size; }; } catch { /* quota / closed: drop */ }
      }, 300);
    },
  };
}
