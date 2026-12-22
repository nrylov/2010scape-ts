/**
 * Cached pose position buffers (actors, animated locs). An animation frame's vertex positions depend only on the model and the frame, so each
 * distinct pose is computed (CPU, exactly as before: integer `poseModel`) and uploaded once into its own small GL buffer; repeating loops
 * (idle stances, walk cycles, flags, fountains) then only re-point vertex attribute 0 of the model's VAO at the cached buffer - no upload.
 * GPU skinning was not used: `poseModel` truncates to integers after every transform step, which a float matrix per label cannot reproduce
 * exactly. Owners: one per decoded actor model (actors of the same NPC type / appearance share), one per uncontoured animated-loc type /
 * shape / rotation (drawn model-local at their own origin), one per contoured loc instance. budget.poseCacheBytes bounds the bytes: poses
 * idle for 4 s are evicted, and while the budget is full of live poses new ones stream through the owner's own buffer instead.
 */
import { budget } from './budget.ts';

export interface PoseBuffer { buf: WebGLBuffer; bytes: number; owner: PoseOwner; key: number; used: number }
export interface PoseOwner { readonly poses: Map<number, PoseBuffer>; readonly gl: WebGL2RenderingContext }

const lru = new Set<PoseBuffer>();
let total = 0;
export const poseCacheStats = { hits: 0, misses: 0, evictions: 0, rejected: 0, get bytes() { return total; }, get entries() { return lru.size; } };

/** The cached buffer for `key`, touched as most recently used; undefined on a miss. */
export function cachedPose(owner: PoseOwner, key: number): WebGLBuffer | undefined {
  const p = owner.poses.get(key); if (!p) { poseCacheStats.misses++; return undefined; }
  lru.delete(p); lru.add(p); p.used = performance.now(); poseCacheStats.hits++; return p.buf;
}
/**
 * Uploads `positions` as the pose `key` of `owner` and returns its buffer, or undefined when the budget is full of poses used in the last
 * COLD_MS (the caller then uploads into its own streaming buffer). Only poses idle that long are evicted: a plain LRU would thrash on cyclic
 * animation loops larger than the budget (every access a miss).
 */
export function storePose(owner: PoseOwner, key: number, positions: Float32Array): WebGLBuffer | undefined {
  const now = performance.now(), bytes = positions.byteLength;
  const old = owner.poses.get(key); if (old) drop(old);
  for (const q of lru) { if (total + bytes <= budget.poseCacheBytes) break; if (now - q.used < COLD_MS) break; drop(q); poseCacheStats.evictions++; }
  if (total + bytes > budget.poseCacheBytes) { poseCacheStats.rejected++; return undefined; }
  const gl = owner.gl, buf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
  const p: PoseBuffer = { buf, bytes, owner, key, used: now };
  owner.poses.set(key, p); lru.add(p); total += bytes;
  return buf;
}
const COLD_MS = 4000;
function drop(p: PoseBuffer) { lru.delete(p); total -= p.bytes; if (p.owner.poses.get(p.key) === p) p.owner.poses.delete(p.key); p.owner.gl.deleteBuffer(p.buf); }
/** Frees every cached pose of an owner (model freed / disposed). */
export function freePoses(owner: PoseOwner) { for (const p of [...owner.poses.values()]) drop(p); }
/** Points vertex attribute 0 (positions, 3 floats) of `vao` at `buf`. */
export function bindPositions(gl: WebGL2RenderingContext, vao: WebGLVertexArrayObject, buf: WebGLBuffer) {
  gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0); gl.bindVertexArray(null);
}
