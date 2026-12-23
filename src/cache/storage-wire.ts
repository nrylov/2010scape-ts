/** Messages between the page (src/cache/store.ts) and the storage worker (storage-worker.ts), which owns the Jagex store files. */
export type Backend = 'opfs' | 'fsa';
export type StorageIn =
  | { t: 'init'; backend: Backend; dir?: unknown; copyFromOpfs?: boolean }
  | { t: 'get'; id: number; archive: number; group: number; version?: number }
  | { t: 'put'; archive: number; group: number; version?: number; raw: Uint8Array }
  | { t: 'status'; id: number }
  | { t: 'clear'; id: number }
  | { t: 'pause'; id: number }
  | { t: 'resume'; id: number }
  | { t: 'close' }
  | { t: 'import'; id: number; name: string; offset: number; data: Uint8Array; last: boolean };
export interface StorageStatus { backend: Backend; bytes: number; wasted: number; writes: number; reads: number; rejected: number; errors: number; quota: boolean }
export type StorageOut =
  | { t: 'ready'; status: StorageStatus }
  | { t: 'failed'; reason: string; locked: boolean }
  | { t: 'got'; id: number; raw?: Uint8Array }
  | { t: 'status'; id: number; status: StorageStatus }
  | { t: 'done'; id: number; error?: string };
/** the files of a cache directory (what export/import move around) */
export const cacheFileNames = (): string[] => ['main_file_cache.dat2', ...Array.from({ length: 256 }, (_, i) => `main_file_cache.idx${i}`)];
export const isCacheFile = (name: string) => /^main_file_cache\.(dat2|idx\d{1,3})$/.test(name);
