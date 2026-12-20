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
  // Not Blob.stream(): headed WebKit loads it through an internal blob: URL and intermittently rejects with 'Cannot load blob: ... due to access control checks'.
  const copy = new Uint8Array(payload);
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({ start(c) { c.enqueue(copy); c.close(); } });
  const stream = source.pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_OUTPUT || total > expectedLength) {
        await reader.cancel('Cache decompression output limit exceeded');
        throw new Error('Gzip output exceeds declared cache length');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total !== expectedLength) throw new Error(`Gzip length mismatch: ${total} != ${expectedLength}`);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
  return output;
}
