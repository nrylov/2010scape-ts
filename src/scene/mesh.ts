/**
 * Static vertex buffer layout shared by the scene builder and the WebGL renderer.
 * One vertex is 36 bytes (9 words):
 *   w0..w2  float32 position, GL space relative to the batch origin (x east, y up, z south), 1 unit = 1/128 tile
 *   w3      int8 x3 normal (GL space, normalised to 127) + int8 directional-light scale (127 = 1; 768 / model contrast)
 *   w4      unorm8 rgba: unlit base colour (a = face alpha)
 *   w5      unorm8 rgba: baked classic vertex-lit colour (a = weight of the ground blend material, see FLAG_BLEND_SHIFT)
 *   w6..w7  float32 uv (texture space, tile-repeating)
 *   w8      u16 material id + 1 (0 = untextured) | u16 flags (bit 0: water, 1: floor-normalised texture, 2: ground, 3..12: blend material + 1, 13: underwater, 15: floor decoration)
 */
export const VERTEX_STRIDE = 36;
export const FLAG_WATER = 1;
/** textured underlay: the texture only supplies detail around its own mean colour, the blended tile colour supplies the hue */
export const FLAG_FLOOR_NORM = 2;
/** terrain (ground) vertex: receives the scenery-shadow map */
export const FLAG_GROUND = 4;
/** flags bits 3..12: second (blend) material id + 1 of a ground triangle; its per-vertex weight is the baked colour's alpha byte */
export const FLAG_BLEND_SHIFT = 3;
/** bits 3..12 hold the blend material (+1, < 1024) */
export const FLAG_BLEND_MASK = 1023;
/** floor decoration (loc shape 22) lying on the ground: drawn with a small depth bias towards the eye so it never z-fights the ground
 *  it covers (the software client paints it after the tile; coplanar ground/decoration faces fought in the depth buffer) */
export const FLAG_DECAL = 1 << 15;
/** underwater scene vertex (river / sea bed and its locs, SceneData.bedOf): the baked colour holds the water colour and the unlit alpha
 *  byte the tint towards it (sda), the vertex itself is opaque */
export const FLAG_UNDERWATER = 1 << 13;
/** water surface of a material-shader-2 overlay (nn: opaque, textured), with FLAG_WATER */
export const FLAG_WATER_TEX = 1 << 14;
/** tile tags (VertexWriter.tag, triTags): bits 0..11 the tile, this bit: a loc of that origin tile (absent: ground, underwater scene) */
export const TAG_LOC = 1 << 12;
export const TAG_TILE = TAG_LOC - 1;

/**
 * Reusable large backing stores for map-square builds. One square level is up to ~1.5M vertices (54 MB) and passed through three buffers
 * (writer, opaque+alpha concatenation, cell-ordered copy) plus the writers' doubling; allocating ~200 MB of fresh zero-filled ArrayBuffers per
 * square drove the GC (the first squares after login meshed several times slower than the same squares rebuilt later). Every user writes
 * each byte it later reads (vertex() fills all 9 words), so recycled stores need no clearing. Bounded; small stores are not kept.
 */
const pool: ArrayBuffer[] = [];
let pooledBytes = 0;
const POOL_MIN_BYTES = 1 << 20;
let POOL_MAX_BYTES = 256 << 20, idleMs = 0, idleTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * Low-memory devices (mobile, src/render/budget.ts): at most `maxBytes` pooled, and with `idle` > 0 the whole pool is dropped once no store
 * was taken or returned for that long (the streamer finished the region), so the stores do not stay resident in the world.
 */
export function setVertexPoolLimit(maxBytes: number, idle = 0) {
  POOL_MAX_BYTES = maxBytes; idleMs = idle;
  while (pooledBytes > POOL_MAX_BYTES && pool.length) pooledBytes -= pool.shift()!.byteLength;
}
function touchPool() {
  if (!idleMs) return;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { pool.length = 0; pooledBytes = 0; }, idleMs);
}
/** A store of at least `minBytes`: the smallest pooled one that fits (`largest`: the biggest pooled one), else a new one. */
export function takeVertexBuffer(minBytes: number, largest = false): ArrayBuffer {
  let best = -1;
  for (let i = 0; i < pool.length; i++) if (pool[i].byteLength >= minBytes && (best < 0 || (largest ? pool[i].byteLength > pool[best].byteLength : pool[i].byteLength < pool[best].byteLength))) best = i;
  touchPool();
  if (best < 0) return new ArrayBuffer(minBytes);
  const b = pool.splice(best, 1)[0]; pooledBytes -= b.byteLength; return b;
}
/** Returns a store for reuse; the caller must not touch any view of it afterwards. */
export function recycleVertexBuffer(b: ArrayBufferLike | undefined) {
  if (!(b instanceof ArrayBuffer) || b.byteLength < POOL_MIN_BYTES || b.byteLength > POOL_MAX_BYTES || pool.includes(b)) return;
  while (pooledBytes + b.byteLength > POOL_MAX_BYTES && pool.length) pooledBytes -= pool.shift()!.byteLength;
  pool.push(b); pooledBytes += b.byteLength; touchPool();
}
export function vertexPoolStats() { return { buffers: pool.length, bytes: pooledBytes }; }

export class VertexWriter {
  /** `pooled`: backing store from / back to the square-build pool (call release() once finish() data is no longer needed) */
  constructor(private readonly pooled = false) {
    if (pooled) this.setBuffer(takeVertexBuffer(VERTEX_STRIDE * 4096, true));
  }
  private buffer = new ArrayBuffer(VERTEX_STRIDE * 4096);
  private f32 = new Float32Array(this.buffer);
  private i8 = new Int8Array(this.buffer);
  private u8 = new Uint8Array(this.buffer);
  private u32 = new Uint32Array(this.buffer);
  private u16 = new Uint16Array(this.buffer);
  private tagArr = new Uint16Array(4096);
  private setBuffer(b: ArrayBuffer) {
    this.buffer = b; this.f32 = new Float32Array(b); this.i8 = new Int8Array(b); this.u8 = new Uint8Array(b); this.u32 = new Uint32Array(b); this.u16 = new Uint16Array(b);
    const cap = Math.floor(b.byteLength / VERTEX_STRIDE); if (this.tagArr.length < cap) { const t = new Uint16Array(cap); t.set(this.tagArr.subarray(0, this.count)); this.tagArr = t; }
  }
  /** pooled writers: hands the backing store back (finish()/tags() views become invalid) */
  release() { if (!this.pooled) return; recycleVertexBuffer(this.buffer); this.setBuffer(new ArrayBuffer(0)); this.count = 0; }
  /** tile tag (x & 63 | (y & 63) << 6) recorded for every vertex written next, used for roof removal */
  tag = 0;
  count = 0;

  private grow() {
    if (this.pooled) {
      const old = this.buffer, next = takeVertexBuffer(Math.max(VERTEX_STRIDE * 4096, old.byteLength * 2));
      new Uint8Array(next).set(new Uint8Array(old, 0, this.count * VERTEX_STRIDE));
      this.setBuffer(next); recycleVertexBuffer(old); return;
    }
    const next = new ArrayBuffer(this.buffer.byteLength * 2);
    new Uint8Array(next).set(this.u8);
    this.buffer = next; this.f32 = new Float32Array(next); this.i8 = new Int8Array(next); this.u8 = new Uint8Array(next);
    this.u32 = new Uint32Array(next); this.u16 = new Uint16Array(next);
    const t = new Uint16Array(this.tagArr.length * 2); t.set(this.tagArr); this.tagArr = t;
  }

  /** `unlit`/`baked` are 0xRRGGBB; alpha 0..255; occlusion 0..255. Position is already in GL space. */
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, unlit: number, baked: number, alpha: number, occlusion: number, u: number, v: number, material: number, flags: number, lightScale = 1) {
    if ((this.count + 1) * VERTEX_STRIDE > this.buffer.byteLength) this.grow();
    const w = this.count * 9;
    this.f32[w] = x; this.f32[w + 1] = y; this.f32[w + 2] = z;
    const b = (w + 3) * 4;
    this.i8[b] = Math.round(nx * 127); this.i8[b + 1] = Math.round(ny * 127); this.i8[b + 2] = Math.round(nz * 127); this.i8[b + 3] = Math.round(Math.max(0, Math.min(1, lightScale)) * 127);
    const c = (w + 4) * 4;
    this.u8[c] = (unlit >> 16) & 255; this.u8[c + 1] = (unlit >> 8) & 255; this.u8[c + 2] = unlit & 255; this.u8[c + 3] = alpha;
    const d = (w + 5) * 4;
    this.u8[d] = (baked >> 16) & 255; this.u8[d + 1] = (baked >> 8) & 255; this.u8[d + 2] = baked & 255; this.u8[d + 3] = occlusion;
    this.f32[w + 6] = u; this.f32[w + 7] = v;
    this.u16[(w + 8) * 2] = material; this.u16[(w + 8) * 2 + 1] = flags;
    this.tagArr[this.count] = this.tag;
    this.count++;
  }

  finish(): Uint8Array { return new Uint8Array(this.buffer, 0, this.count * VERTEX_STRIDE); }
  tags(): Uint16Array { return this.tagArr.subarray(0, this.count); }
}

/** CPU-side result for one 64x64 map square: opaque triangles first, then alpha-blended ones. */
export interface SquareMesh {
  sx: number; sy: number;
  /** render level (0..3) this mesh holds, see SceneData.levelOf */
  plane: number;
  /** per-vertex tile tag (x & 63 | (y & 63) << 6); the renderer keeps it per triangle for roof removal */
  tags?: Uint16Array;
  /** world-space origin of the batch in tile units */
  originX: number; originY: number;
  data: Uint8Array;
  opaqueVertices: number; totalVertices: number;
  /** min/max y (GL, up) for culling */
  minY: number; maxY: number;
  diagnostics: string[];
  /** scenery-shadow coverage of this square's shadow-casting locs (SHADOW_SIZE^2, number of locs covering the texel), including a margin around the square */
  shadow?: Uint8Array;
  /** sun direction `shadow` was projected along (SceneData.shadowLight at build time) */
  shadowLight?: [number, number, number];
  /** particle emitters of the locs in this mesh: type (archive 27 group 0) + the spawn triangle in absolute scene coordinates (x east, y down, z north; 128 per tile) */
  emitters?: { type: number; tri: number[]; /** absolute host tile (roofs.ts tileKey) */ tile?: number }[];
  /** footprints of this level's multi-tile objects, four per object: x0, y0, x1, y1 (inclusive, square-local; may reach past 63). Roof removal. */
  footprints?: Uint8Array;
}

import { slice } from './sched.ts';

/** A spatial cell of a square's vertex buffer: a contiguous triangle range plus exact bounds (batch-relative GL units) for culling. */
export interface MeshCell { first: number; count: number; alpha: boolean; /** roof removal: visible triangles of this cell as an index range (indices) of the batch's element buffer; absent = draw all */ idx?: { first: number; count: number }; /** drawn as these (first, count) pairs instead: the cell without the locs of changed tiles (cutTiles) */ seg?: number[]; x0: number; x1: number; y0: number; y1: number; z0: number; z1: number; }
/**
 * Roof removal: gives every cell with triangles on a hidden tile (`hidden`: 64x64 bitmap by triTag & TAG_TILE, undefined: none) the index range
 * of its remaining triangles and clears it on the others. Returns the element buffer's contents, undefined when no cell needs one.
 */
export function roofRanges(cells: readonly MeshCell[], triTags: Uint16Array | undefined, hidden: Uint8Array | undefined): Uint32Array | undefined {
  let need = 0;
  for (const c of cells) {
    c.idx = undefined; if (!hidden || !triTags) continue;
    const t0 = c.first / 3, t1 = t0 + c.count / 3;
    for (let t = t0; t < t1; t++) if (hidden[triTags[t] & TAG_TILE]) { c.idx = { first: 0, count: 0 }; need += c.count; break; }
  }
  if (!need) return undefined;
  const out = new Uint32Array(need); let used = 0;
  for (const c of cells) {
    if (!c.idx) continue;
    const t0 = c.first / 3, t1 = t0 + c.count / 3, first = used;
    for (let t = t0; t < t1; t++) if (!hidden![triTags![t] & TAG_TILE]) { const v = t * 3; out[used++] = v; out[used++] = v + 1; out[used++] = v + 2; }
    c.idx = { first, count: used - first };
  }
  return out.subarray(0, used);
}
/**
 * Leaves the locs of some tiles out of a cell-ordered mesh without touching its buffers: a loc's triangles are contiguous in a cell, so each
 * affected cell is drawn as the runs between them. `tiles`: 64x64 bitmap (triangle tag & TAG_TILE), undefined: draw everything again.
 * `hidden`: the roof bitmap the cells' index ranges were made with (they skip those triangles).
 */
export function cutTiles(cells: readonly MeshCell[], triTags: Uint16Array, tiles: Uint8Array | undefined, hidden: Uint8Array | undefined) {
  for (const c of cells) {
    c.seg = undefined; if (!tiles) continue;
    const t0 = c.first / 3, t1 = t0 + c.count / 3, base = c.idx ? c.idx.first : c.first;
    let seg: number[] | undefined, start = 0, pos = 0; // triangles as drawn (behind the index range's filter)
    for (let t = t0; t < t1; t++) {
      const tag = triTags[t], tile = tag & TAG_TILE;
      if (c.idx && hidden && hidden[tile]) continue;
      if (tag & TAG_LOC && tiles[tile]) { seg ??= []; if (pos > start) seg.push(base + start * 3, (pos - start) * 3); start = pos + 1; }
      pos++;
    }
    if (seg && pos > start) seg.push(base + start * 3, (pos - start) * 3);
    c.seg = seg;
  }
}

export const CELL_TILES = 16;
const CELL_UNITS = CELL_TILES * 128, CELLS_PER_SIDE = 64 / CELL_TILES;

/**
 * Reorders a square's triangles into CELL_TILES x CELL_TILES spatial cells (stable within a cell, opaque section first, then the
 * alpha section) so the renderer can frustum- and distance-cull below square granularity: the whole 3x3 squares used to be drawn
 * (2.3M vertices) whenever any part of them was visible, whatever the draw distance. Cell bounds are exact vertex extents.
 */
export async function bucketIntoCells(data: Uint8Array, opaqueVertices: number, totalVertices: number, vertexTags?: Uint16Array): Promise<{ data: Uint8Array; cells: MeshCell[]; triTags?: Uint16Array }> {
  const out = new Uint8Array(takeVertexBuffer(data.byteLength), 0, data.byteLength); // pooled: the renderer recycles it after the GPU upload
  const src32 = new Uint32Array(data.buffer, data.byteOffset, data.byteLength >> 2), dst32 = new Uint32Array(out.buffer);
  const srcF = new Float32Array(data.buffer, data.byteOffset, data.byteLength >> 2), dstF = new Float32Array(out.buffer);
  const cells: MeshCell[] = [];
  const triTags = vertexTags ? new Uint16Array(totalVertices / 3) : undefined;
  const TRI_WORDS = 27, N = CELLS_PER_SIDE * CELLS_PER_SIDE;
  for (const [from, to, alpha] of [[0, opaqueVertices, false], [opaqueVertices, totalVertices, true]] as const) {
    const tris = (to - from) / 3; if (tris <= 0) continue;
    const cellOf = new Uint8Array(tris), counts = new Uint32Array(N);
    for (let t = 0; t < tris; t++) {
      if ((t & 16383) === 16383) await slice();
      const w = (from + t * 3) * 9, cx = Math.min(CELLS_PER_SIDE - 1, Math.max(0, Math.floor(srcF[w] / CELL_UNITS))), cz = Math.min(CELLS_PER_SIDE - 1, Math.max(0, Math.floor(-srcF[w + 2] / CELL_UNITS)));
      const c = cx * CELLS_PER_SIDE + cz; cellOf[t] = c; counts[c]++;
    }
    const start = new Uint32Array(N), fill = new Uint32Array(N); let acc = from / 3;
    for (let c = 0; c < N; c++) { start[c] = acc; acc += counts[c]; }
    for (let t = 0; t < tris; t++) { if ((t & 8191) === 8191) await slice(); const c = cellOf[t], di = start[c] + fill[c]++, d = di * TRI_WORDS, s = (from + t * 3) * 9; for (let k = 0; k < TRI_WORDS; k++) dst32[d + k] = src32[s + k]; if (triTags) triTags[di] = vertexTags![from + t * 3]; }
    for (let c = 0; c < N; c++) {
      if (!counts[c]) continue;
      const first = start[c] * 3, count = counts[c] * 3;
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
      await slice();
      for (let v = first; v < first + count; v++) { const w = v * 9, x = dstF[w], y = dstF[w + 1], z = dstF[w + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
      cells.push({ first, count, alpha, x0, x1, y0, y1, z0, z1 });
    }
  }
  return { data: out, cells, triTags };
}
