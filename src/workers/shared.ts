/**
 * WebKit runs one worker per page: the scene worker also hosts the storage (src/cache/storage-host.ts); other engines keep a dedicated
 * storage worker. Introduced against page hangs (tests/boot-loop.ts: 3 of 10 boots with two workers) whose cause turned out to be the gzip
 * decoder's releaseLock() (docs/RENDERER.md, "WebKit hang"); kept, one worker also needs less memory on phones.
 */
import type { StorageIn, StorageOut } from '../cache/storage-wire.ts';
import type { StorageTransport } from '../cache/store.ts';

export function isWebKit(): boolean {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  return /AppleWebKit/.test(ua) && !/Chrome|Chromium|CriOS|Edg|Firefox/.test(ua) || /\b(CriOS|FxiOS|EdgiOS)\b/.test(ua); // every iOS browser is WebKit
}

export const createSceneWorker = () => new Worker(new URL('./scene-worker.ts', import.meta.url), { type: 'module' });
let shared: Worker | undefined;
/** The page's one worker on WebKit, whoever asks first (the storage at boot, the scene pool with the first renderer). */
export const sharedSceneWorker = (): Worker => shared ??= createSceneWorker();

/** The storage protocol tunnelled through the scene worker; `terminate` closes the files, the worker lives on for the scenes. */
export function sharedStorageTransport(): StorageTransport {
  const w = sharedSceneWorker();
  const onMessage = (e: MessageEvent) => { const d = e.data as { t: string; m: StorageOut }; if (d.t === 'storage') t.onmessage?.({ data: d.m }); };
  const onError = (e: ErrorEvent) => t.onerror?.(e);
  const t: StorageTransport = {
    onmessage: null, onerror: null,
    postMessage: (m: StorageIn, transfer: Transferable[] = []) => w.postMessage({ t: 'storage', m }, transfer),
    terminate: () => { w.removeEventListener('message', onMessage); w.removeEventListener('error', onError); w.postMessage({ t: 'storage', m: { t: 'close' } satisfies StorageIn }); },
  };
  w.addEventListener('message', onMessage); w.addEventListener('error', onError);
  return t;
}
