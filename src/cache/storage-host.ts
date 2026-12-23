/**
 * Storage host (worker side): owns the persistent Jagex store (jagex-store.ts) in OPFS (`.2010scape/`) or in a folder the user picked, because OPFS
 * synchronous access handles exist only in dedicated workers. The page talks to it by message (src/cache/store.ts). Reads strip and check
 * the revision trailer; every failure answers "missing" so the game falls back to the network and never breaks. It runs in its own worker
 * (storage-worker.ts) or, on WebKit, inside the scene worker (src/workers/scene-worker.ts): a second worker VM there deadlocks the page.
 */
import { JagexStore, stripRevision, withRevision, type FileProvider } from './jagex-store.ts';
import { opfsRoot, opfsProvider, fsaProvider, type DirHandle } from './rafs.ts';
import { isCacheFile, type StorageIn, type StorageOut, type StorageStatus, type Backend } from './storage-wire.ts';

export type StoragePost = (m: StorageOut, t?: Transferable[]) => void;

export function createStorageHost(post: StoragePost) {
  let store: JagexStore | undefined, backend: Backend = 'opfs', provider: FileProvider | undefined, dirHandle: DirHandle | undefined;
  let flushTimer: ReturnType<typeof setTimeout> | undefined, errors = 0, quota = false;
  const isQuota = (e: unknown) => /quota/i.test(String((e as Error)?.name ?? e));
  const scheduleFlush = () => { flushTimer ??= setTimeout(() => { flushTimer = undefined; void store?.flush().catch(() => { errors++; }); }, 1000); };
  const status = async (): Promise<StorageStatus> => ({ backend, bytes: store ? await store.bytes().catch(() => 0) : 0, wasted: store?.stats.wasted ?? 0, writes: store?.stats.writes ?? 0, reads: store?.stats.reads ?? 0, rejected: store?.stats.rejected ?? 0, errors, quota });

  async function open(b: Backend, dir: unknown) {
    backend = b;
    if (b === 'fsa') { dirHandle = dir as DirHandle; provider = fsaProvider(dirHandle); }
    else { dirHandle = await opfsRoot(); provider = opfsProvider(dirHandle); }
    store = new JagexStore(provider);
    await store.bytes(); // opens (and so locks) the data file now: a second tab fails here, not at its first read
  }
  async function copyFromOpfs(to: DirHandle) {
    const from = await opfsRoot(); const names: string[] = [];
    for await (const [name, h] of from.entries!()) if ((h as { kind?: string }).kind === 'file' && isCacheFile(name)) names.push(name);
    if (!names.includes('main_file_cache.dat2')) return;
    await store?.close(); store = undefined;
    for (const name of names) {
      const src = await (await from.getFileHandle(name)).getFile(), w = await (await to.getFileHandle(name, { create: true })).createWritable!({ keepExistingData: false });
      try { for (let o = 0; o < src.size; o += 4 << 20) await w.write(new Uint8Array(await src.slice(o, Math.min(src.size, o + (4 << 20))).arrayBuffer())); } finally { await w.close(); }
    }
  }
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

  const handle = async (m: StorageIn) => {
    try {
      switch (m.t) {
        case 'init': {
          let last: unknown;
          for (let attempt = 0; attempt < 4; attempt++) { // a reloading page's previous worker may still hold the file locks for a moment
            try {
              if (m.backend === 'fsa' && m.copyFromOpfs) { const to = m.dir as DirHandle; let has = true; try { await to.getFileHandle('main_file_cache.dat2'); } catch { has = false; } if (!has) await copyFromOpfs(to); }
              await open(m.backend, m.dir); post({ t: 'ready', status: await status() }); return;
            } catch (err) { last = err; if (!/NoModificationAllowed|locked|Access Handle/i.test(String((err as Error)?.name ?? err) + String((err as Error)?.message))) break; await sleep(250 * (attempt + 1)); }
          }
          const text = String((last as Error)?.name ?? '') + ': ' + String((last as Error)?.message ?? last);
          post({ t: 'failed', reason: text.slice(0, 200), locked: /NoModificationAllowed|locked|Access Handle/i.test(text) });
          return;
        }
        case 'get': {
          const raw = await read(m.archive, m.group, m.version);
          post({ t: 'got', id: m.id, raw }, raw ? [raw.buffer as ArrayBuffer] : []); return;
        }
        case 'put': {
          if (!store || quota) return;
          try { await store.write(m.archive, m.group, m.archive === 255 ? m.raw : withRevision(m.raw, m.version ?? 0)); scheduleFlush(); }
          catch (err) { errors++; if (isQuota(err)) quota = true; }
          return;
        }
        case 'close': { clearTimeout(flushTimer); flushTimer = undefined; const s = store; store = undefined; await s?.close().catch(() => {}); return; }
        case 'status': post({ t: 'status', id: m.id, status: await status() }); return;
        case 'clear': { try { await store?.clear(); quota = false; post({ t: 'done', id: m.id }); } catch (err) { post({ t: 'done', id: m.id, error: String(err) }); } return; }
        case 'pause': { try { await store?.close(); store = undefined; post({ t: 'done', id: m.id }); } catch (err) { post({ t: 'done', id: m.id, error: String(err) }); } return; }
        case 'resume': { try { if (!store && provider) { store = new JagexStore(provider); await store.bytes(); } post({ t: 'done', id: m.id }); } catch (err) { post({ t: 'done', id: m.id, error: String(err) }); } return; }
        case 'import': { // one chunk of one cache file, straight into the directory (the store is paused by the page)
          try {
            if (!dirHandle || !isCacheFile(m.name)) throw new Error('bad import');
            const fh = await dirHandle.getFileHandle(m.name, { create: true });
            if (backend === 'opfs') { const h = await fh.createSyncAccessHandle!(); try { if (m.offset === 0) h.truncate(0); h.write(m.data, { at: m.offset }); h.flush(); } finally { h.close(); } }
            else { const w = await fh.createWritable!({ keepExistingData: m.offset > 0 }); try { await w.write({ type: 'write', position: m.offset, data: m.data }); } finally { await w.close(); } }
            post({ t: 'done', id: m.id });
          } catch (err) { post({ t: 'done', id: m.id, error: String((err as Error)?.message ?? err) }); }
          return;
        }
      }
    } catch (err) { if (m.t === 'get') post({ t: 'got', id: m.id }); else if ('id' in m) post({ t: 'done', id: (m as { id: number }).id, error: String(err) }); }
  };
  /** a stored container without its revision trailer (undefined: missing, other revision or unreadable) */
  const read = async (archive: number, group: number, version?: number): Promise<Uint8Array | undefined> => {
    try { const s = store && await store.read(archive, group); return s ? (archive === 255 ? s : stripRevision(s, version)) : undefined; } catch { errors++; return undefined; }
  };
  return { handle, read, get open() { return !!store; } };
}
export type StorageHost = ReturnType<typeof createStorageHost>;
