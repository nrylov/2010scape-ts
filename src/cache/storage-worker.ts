/** Dedicated storage worker (every browser but WebKit): storage-host.ts behind plain messages. */
import { createStorageHost } from './storage-host.ts';
import type { StorageIn } from './storage-wire.ts';

const host = createStorageHost((m, t = []) => (self as unknown as Worker).postMessage(m, t));
self.onmessage = (e: MessageEvent<StorageIn>) => { void host.handle(e.data); };
