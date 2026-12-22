/**
 * Random-access file backends for the Jagex store (jagex-store.ts):
 *  - OPFS: the Origin Private File System, through synchronous access handles (dedicated workers only; exclusive per file, so one tab/worker
 *    at a time owns the cache). Real files, in a `.2010scape` directory inside the origin's private file system.
 *  - File System Access: a folder the user picked (Chromium desktop `showDirectoryPicker`); async, so writes are buffered and flushed in
 *    one createWritable() per file every few hundred milliseconds, reads see the buffered writes.
 * Neither can reach an arbitrary folder like ~/.2010scape without the user's explicit pick: a browser cannot write there silently.
 */
import type { FileProvider, Raf } from './jagex-store.ts';

export const ROOT_DIR = '.2010scape';

interface SyncHandle { getSize(): number; read(b: ArrayBufferView, o?: { at?: number }): number; write(b: ArrayBufferView, o?: { at?: number }): number; truncate(n: number): void; flush(): void; close(): void }

export function syncHandleRaf(h: SyncHandle): Raf {
  return {
    size: () => h.getSize(),
    read(offset, length) {
      const size = h.getSize(); if (offset >= size) return new Uint8Array(0);
      const out = new Uint8Array(Math.min(length, size - offset)); let n = 0;
      while (n < out.length) { const r = h.read(out.subarray(n), { at: offset + n }); if (r <= 0) break; n += r; }
      return n === out.length ? out : out.subarray(0, n);
    },
    write(offset, data) { let n = 0; while (n < data.length) { const w = h.write(data.subarray(n), { at: offset + n }); if (w <= 0) throw new Error('short write'); n += w; } },
    flush: () => h.flush(), truncate: n => h.truncate(n), close: () => h.close(),
  };
}

/** A directory handle (OPFS root or a picked folder), as the minimal surface used here. */
export interface DirHandle {
  getFileHandle(name: string, o?: { create?: boolean }): Promise<FileHandle>;
  getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<DirHandle>;
  removeEntry(name: string, o?: { recursive?: boolean }): Promise<void>;
  entries?(): AsyncIterable<[string, FileHandle | DirHandle]>;
  name: string;
}
export interface FileHandle { kind?: string; name: string; getFile(): Promise<File>; createSyncAccessHandle?(): Promise<SyncHandle>; createWritable?(o?: { keepExistingData?: boolean }): Promise<{ write(d: unknown): Promise<void>; close(): Promise<void> }> }

export async function opfsRoot(): Promise<DirHandle> {
  const get = (navigator as unknown as { storage?: { getDirectory?: () => Promise<DirHandle> } }).storage?.getDirectory;
  if (!get) throw new Error('no OPFS');
  return (await get.call(navigator.storage)).getDirectoryHandle(ROOT_DIR, { create: true });
}
export function opfsProvider(dir: DirHandle): FileProvider {
  return { async open(name) { const fh = await dir.getFileHandle(name, { create: true }); if (!fh.createSyncAccessHandle) throw new Error('no sync access handles'); return syncHandleRaf(await fh.createSyncAccessHandle()); } };
}

export function fsaRaf(fh: FileHandle, flushMs = 400): Raf {
  let pending: { offset: number; data: Uint8Array }[] = [], pendingBytes = 0, timer: ReturnType<typeof setTimeout> | undefined, size = -1, chain: Promise<unknown> = Promise.resolve();
  const sizeNow = async () => size < 0 ? (size = (await fh.getFile()).size) : size;
  const doFlush = () => {
    if (timer) { clearTimeout(timer); timer = undefined; }
    const batch = pending; pending = []; pendingBytes = 0;
    if (!batch.length) return chain;
    return chain = chain.then(async () => {
      const w = await fh.createWritable!({ keepExistingData: true });
      try { for (const b of batch) await w.write({ type: 'write', position: b.offset, data: b.data }); } finally { await w.close(); }
    });
  };
  return {
    size: sizeNow,
    async read(offset, length) {
      await chain;
      const end = Math.min(await sizeNow(), offset + length); if (end <= offset) return new Uint8Array(0);
      const base = offset < (await fh.getFile()).size ? new Uint8Array(await (await fh.getFile()).slice(offset, end).arrayBuffer()) : new Uint8Array(0);
      const out = new Uint8Array(end - offset); out.set(base);
      for (const p of pending) { const a = Math.max(p.offset, offset), b = Math.min(p.offset + p.data.length, end); if (b > a) out.set(p.data.subarray(a - p.offset, b - p.offset), a - offset); }
      return out;
    },
    async write(offset, data) {
      const cur = await sizeNow(); size = Math.max(cur, offset + data.length);
      pending.push({ offset, data: data.slice() }); pendingBytes += data.length;
      if (pendingBytes > 8 << 20) await doFlush(); else timer ??= setTimeout(() => { void doFlush().catch(() => {}); }, flushMs);
    },
    flush: async () => { await doFlush(); await chain; },
    async truncate(n) { await doFlush(); await chain; chain = chain.then(async () => { const w = await fh.createWritable!({ keepExistingData: true }); try { await w.write({ type: 'truncate', size: n }); } finally { await w.close(); } }); await chain; size = n; },
    close: async () => { await doFlush(); await chain; },
  };
}
export function fsaProvider(dir: DirHandle): FileProvider {
  return { async open(name) { return fsaRaf(await dir.getFileHandle(name, { create: true })); } };
}
