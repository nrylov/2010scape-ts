/**
 * Cache management for the page: status line, clear (?clearcache=1 and the panel), export / import of the cache directory as a tar file,
 * the optional "folder on disk" (Chromium desktop) and the diagnostics summary. A browser can not write to ~/.2010scape silently: the
 * default location is the origin's private file system (real files, but inside the browser profile); a visible folder needs the user's pick.
 */
import { currentStore, openGroupStore, type PersistentStore, type StoreInfo } from './store.ts';
import { opfsRoot } from './rafs.ts';
import { tarHeader, tarPadding, tarEnd, tarEntries } from './tar.ts';
import { isCacheFile } from './storage-wire.ts';
import { pickFolder, saveFolder, regrant, loadFolder, fsaSupported } from './fsa.ts';
import { deleteIdbCaches } from './idb-store.ts';

/** `?clearcache=1`: empties every cache before the game starts, then removes the parameter so a reload keeps what it downloads next. */
export async function applyClearParam(): Promise<boolean> {
  const url = new URL(location.href);
  if (!url.searchParams.has('clearcache') || url.searchParams.get('clearcache') === '0') return false;
  const store = openGroupStore() as PersistentStore | undefined;
  try { if (store) await store.clear(); else await deleteIdbCaches(); } catch (e) { console.warn('clear cache failed', e); }
  url.searchParams.delete('clearcache'); history.replaceState(null, '', url.pathname + (url.search || '') + url.hash);
  return true;
}

export async function cacheInfo(): Promise<StoreInfo | undefined> { openGroupStore(); return currentStore()?.info(); }
const mb = (n: number) => n >= 1 << 30 ? (n / (1 << 30)).toFixed(2) + ' GB' : (n / (1 << 20)).toFixed(1) + ' MB';
export function describe(i: StoreInfo | undefined): string {
  if (!i) return 'Cache storage: unavailable (network only)';
  const where = i.backend === 'fsa' ? `folder "${i.folder}" on disk` : i.backend === 'opfs' ? 'browser file storage (.2010scape, OPFS)' : i.backend === 'idb' ? 'browser database (IndexedDB)' : `none (${i.locked ? 'another tab is using it' : i.reason ?? 'unavailable'})`;
  return `Cache: ${where}; ${i.backend === 'idb' ? 'size not tracked' : mb(i.bytes)} stored${i.quota ? ' (storage full)' : ''}; kept by the browser: ${i.persisted === undefined ? 'unknown' : i.persisted ? 'yes' : 'not guaranteed'}${i.usage !== undefined ? `; site usage ${mb(i.usage)} of ${mb(i.quotaBytes ?? 0)}` : ''}`;
}
/** compact record for the diagnostics beacons */
export async function diagSummary(): Promise<Record<string, unknown>> {
  const i = await cacheInfo().catch(() => undefined);
  return i ? { backend: i.backend, bytes: i.bytes, wasted: i.wasted, persisted: i.persisted, usage: i.usage, quota: i.quotaBytes, full: i.quota, locked: i.locked, reason: i.reason, folderPerm: i.folderNeedsPermission, ...i.entries } : { backend: 'unavailable' };
}

/** Downloads the cache directory as one tar file (OPFS/folder backends). */
export async function exportCache(): Promise<string> {
  const store = currentStore(); const info = await store?.info();
  if (!store || !info || (info.backend !== 'opfs' && info.backend !== 'fsa')) throw new Error('Export needs the file-based cache (this browser uses ' + (info?.backend ?? 'none') + ')');
  if (info.backend === 'fsa') return `The cache already is a normal folder on disk: "${info.folder}". Copy it from there.`;
  await store.pause();
  try {
    const dir = await opfsRoot(), parts: any[] = []; let total = 0;
    for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, any]>) {
      if (h.kind !== 'file' || !isCacheFile(name)) continue;
      const f: File = await h.getFile(); if (!f.size) continue;
      parts.push(tarHeader(name, f.size), f, tarPadding(f.size)); total += f.size;
    }
    parts.push(tarEnd());
    const url = URL.createObjectURL(new Blob(parts, { type: 'application/x-tar' })), a = document.createElement('a');
    a.href = url; a.download = '2010scape-cache.tar'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    return `Exporting ${mb(total)}`;
  } finally { await store.resume(); }
}
/** Replaces the cache directory with the files of a tar made by exportCache (or a tar of a genuine main_file_cache.* directory). */
export async function importCache(file: File): Promise<string> {
  const store = currentStore(); const info = await store?.info();
  if (!store || !info || (info.backend !== 'opfs' && info.backend !== 'fsa')) throw new Error('Import needs the file-based cache');
  const entries = (await tarEntries(async (o, l) => new Uint8Array(await file.slice(o, o + l).arrayBuffer()), file.size)).filter(e => isCacheFile(e.name));
  if (!entries.some(e => e.name === 'main_file_cache.dat2')) throw new Error('No main_file_cache.dat2 in this file');
  await store.pause();
  try {
    let n = 0;
    for (const e of entries) {
      for (let o = 0; o < Math.max(1, e.size); o += 4 << 20) { const len = Math.min(4 << 20, e.size - o); await store.importChunk(e.name, o, new Uint8Array(await file.slice(e.offset + o, e.offset + o + len).arrayBuffer()), o + len >= e.size); }
      n++;
    }
    return `Imported ${n} files`;
  } finally { await store.resume(); }
}
/** Chromium desktop: choose (or re-grant) the folder that holds the cache. Must run in a click handler. */
export async function chooseFolder(): Promise<string> {
  const store = currentStore(); if (!store || !fsaSupported()) throw new Error('This browser cannot use a folder on disk');
  const h = await pickFolder(); await saveFolder(h);
  const b = await store.useFolder(h, true);
  return b === 'fsa' ? `Cache now in folder "${(h as { name: string }).name}"` : 'Could not use that folder; keeping the browser storage';
}
export async function regrantFolder(): Promise<string> {
  const store = currentStore(), h = await loadFolder(); if (!store || !h) throw new Error('No folder chosen yet');
  if (!(await regrant(h))) throw new Error('Permission not granted');
  return (await store.useFolder(h, false)) === 'fsa' ? `Using folder "${h.name}"` : 'Could not use the folder';
}
export async function forgetFolder(): Promise<void> { await saveFolder(undefined); }

if (typeof window !== 'undefined') (window as any).__cacheManage = { cacheInfo, describe, exportCache, importCache, diagSummary };
