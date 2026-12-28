import { CacheReader } from './binary.ts';
import { bunzip2 } from './bzip2.ts';
import { time } from '../scene/prof.ts';

const MAX_OUTPUT = 32 * 1024 * 1024;
/** bzip2 payloads at least this large go to the offload (scene workers) when one is installed; gzip is native (DecompressionStream) */
const OFFLOAD_MIN = 2048;
let bzip2Offload: ((payload: Uint8Array, length: number) => Promise<Uint8Array>) | undefined;
/** Installs (or removes) off-main-thread bzip2 decompression: same bytes as `bunzip2`, the caller falls back to it on failure. */
export function setBzip2Offload(fn: typeof bzip2Offload) { bzip2Offload = fn; }

/** Decode a complete JS5 cache container; only gzip uses browser-native streams. */
export async function decodeContainer(raw: Uint8Array): Promise<Uint8Array> {
  const r = new CacheReader(raw);
  const compression = r.u8();
  const compressedLength = r.i32() >>> 0;
  if (compressedLength > MAX_OUTPUT) throw new Error('Invalid compressed container length');
  if (compression !== 0 && compression !== 1 && compression !== 2) throw new Error(`Unknown container compression ${compression}`);
  const uncompressedLength = compression === 0 ? compressedLength : r.i32() >>> 0;
  if (uncompressedLength > MAX_OUTPUT) throw new Error('Invalid decompressed container length');
  if (compressedLength > r.remaining || r.remaining - compressedLength > 2) throw new Error('Container length does not match header');
  const payload = r.take(compressedLength);
  // A cache-on-disk container can have a two-byte group version after its payload.
  if (r.remaining === 1) throw new Error('Truncated trailing cache version');
  if (r.remaining === 2) r.take(2);
  let output: Uint8Array;
  if (compression === 0) output = payload.slice();
  else if (compression === 1) output = bzip2Offload && payload.length >= OFFLOAD_MIN ? await bzip2Offload(payload, uncompressedLength).catch(() => time('cache.bzip2', () => bunzip2(payload, uncompressedLength))) : time('cache.bzip2', () => bunzip2(payload, uncompressedLength));
  else output = await gunzipBounded(payload, uncompressedLength);
  if (output.length !== uncompressedLength) throw new Error(`Container decompression length mismatch: ${output.length} != ${uncompressedLength}`);
  return output;
}

async function gunzipBounded(payload: Uint8Array, expectedLength: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('Browser gzip decompression is unavailable');
  // Never call reader.releaseLock() (nor pipeThrough / Blob.stream()) here. WebKit's releaseLock() creates a TypeError while it holds the reader's
  // internal lock; when that allocation starts a garbage collection, the collector waits for the same lock and the thread is stuck for good,
  // and every other thread of the page at its next collection (docs/RENDERER.md, "WebKit hang"). The stream is dropped as a whole instead.
  const { readable, writable } = new DecompressionStream('gzip');
  const writer = writable.getWriter(), reader = readable.getReader();
  const ignore = () => {}; // a corrupt payload also rejects the read below
  writer.write(new Uint8Array(payload)).catch(ignore); writer.close().catch(ignore); writer.closed.catch(ignore); reader.closed.catch(ignore);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_OUTPUT || total > expectedLength) throw new Error('Gzip output exceeds declared cache length'); // unread, the stream stops by itself
    chunks.push(value);
  }
  if (total !== expectedLength) throw new Error(`Gzip length mismatch: ${total} != ${expectedLength}`);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
  return output;
}
