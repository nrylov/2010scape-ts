/**
 * Optional on-disk folder for the cache (Chromium desktop, File System Access API). The user picks the folder once (`showDirectoryPicker`
 * needs a click); the handle is kept in IndexedDB and its permission is re-checked at every start (Chrome asks again after a restart unless
 * the user chose "allow on every visit"; re-granting needs a click: the cache panel offers it). Everything feature-detected: Safari, Firefox
 * and phones have no picker and keep the OPFS/IndexedDB cache.
 */
const DB = '2010scape-cache-meta', STORE = 'handles', KEY = 'folder';
type PermHandle = { name: string; queryPermission?(o: { mode: string }): Promise<string>; requestPermission?(o: { mode: string }): Promise<string> };

export const fsaSupported = () => typeof (globalThis as any).showDirectoryPicker === 'function';
const open = () => new Promise<IDBDatabase | undefined>(resolve => {
  const idb: IDBFactory | undefined = (globalThis as any).indexedDB; if (!idb) return resolve(undefined);
  try { const r = idb.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => resolve(r.result); r.onerror = r.onblocked = () => resolve(undefined); } catch { resolve(undefined); }
});
export async function loadFolder(): Promise<PermHandle | undefined> {
  const d = await open(); if (!d) return undefined;
  return new Promise(resolve => { try { const g = d.transaction(STORE).objectStore(STORE).get(KEY); g.onsuccess = () => { d.close(); resolve(g.result); }; g.onerror = () => { d.close(); resolve(undefined); }; } catch { resolve(undefined); } });
}
export async function saveFolder(h: PermHandle | undefined): Promise<void> {
  const d = await open(); if (!d) return;
  await new Promise<void>(resolve => { try { const tx = d.transaction(STORE, 'readwrite'); if (h) tx.objectStore(STORE).put(h, KEY); else tx.objectStore(STORE).delete(KEY); tx.oncomplete = tx.onerror = tx.onabort = () => { d.close(); resolve(); }; } catch { resolve(); } });
}
export const folderPermission = async (h: PermHandle): Promise<'granted' | 'prompt' | 'denied'> => { try { return (await h.queryPermission?.({ mode: 'readwrite' })) as 'granted' | 'prompt' | 'denied' ?? 'prompt'; } catch { return 'denied'; } };
/** must run inside a user gesture */
export async function pickFolder(): Promise<PermHandle> {
  const h = await (globalThis as any).showDirectoryPicker({ id: '2010scape-cache', mode: 'readwrite', startIn: 'documents' });
  return h;
}
export const regrant = async (h: PermHandle): Promise<boolean> => { try { return (await h.requestPermission?.({ mode: 'readwrite' })) === 'granted'; } catch { return false; } };
