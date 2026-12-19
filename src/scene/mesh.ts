/**
 * Static vertex buffer layout shared by the scene builder and the WebGL renderer.
 * One vertex is 36 bytes (9 words):
 *   w0..w2  float32 position, GL space relative to the batch origin (x east, y up, z south), 1 unit = 1/128 tile
 *   w3      int8 x3 normal (GL space, normalised to 127) + pad
 *   w4      unorm8 rgba: unlit base colour (a = face alpha)
 *   w5      unorm8 rgba: baked classic vertex-lit colour (a = tile occlusion 0..255, 255 = none)
 *   w6..w7  float32 uv (texture space, tile-repeating)
 *   w8      u16 material id + 1 (0 = untextured) | u16 flags (bit 0: water)
 */
export const VERTEX_STRIDE = 36;
export const FLAG_WATER = 1;
/** textured underlay: the texture only supplies detail around its own mean colour, the blended tile colour supplies the hue */
export const FLAG_FLOOR_NORM = 2;

export class VertexWriter {
  private buffer = new ArrayBuffer(VERTEX_STRIDE * 4096);
  private f32 = new Float32Array(this.buffer);
  private i8 = new Int8Array(this.buffer);
  private u8 = new Uint8Array(this.buffer);
  private u32 = new Uint32Array(this.buffer);
  private u16 = new Uint16Array(this.buffer);
  count = 0;

  private grow() {
    const next = new ArrayBuffer(this.buffer.byteLength * 2);
    new Uint8Array(next).set(this.u8);
    this.buffer = next; this.f32 = new Float32Array(next); this.i8 = new Int8Array(next); this.u8 = new Uint8Array(next);
    this.u32 = new Uint32Array(next); this.u16 = new Uint16Array(next);
  }

  /** `unlit`/`baked` are 0xRRGGBB; alpha 0..255; occlusion 0..255. Position is already in GL space. */
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, unlit: number, baked: number, alpha: number, occlusion: number, u: number, v: number, material: number, flags: number) {
    if ((this.count + 1) * VERTEX_STRIDE > this.buffer.byteLength) this.grow();
    const w = this.count * 9;
    this.f32[w] = x; this.f32[w + 1] = y; this.f32[w + 2] = z;
    const b = (w + 3) * 4;
    this.i8[b] = Math.round(nx * 127); this.i8[b + 1] = Math.round(ny * 127); this.i8[b + 2] = Math.round(nz * 127); this.i8[b + 3] = 0;
    const c = (w + 4) * 4;
    this.u8[c] = (unlit >> 16) & 255; this.u8[c + 1] = (unlit >> 8) & 255; this.u8[c + 2] = unlit & 255; this.u8[c + 3] = alpha;
    const d = (w + 5) * 4;
    this.u8[d] = (baked >> 16) & 255; this.u8[d + 1] = (baked >> 8) & 255; this.u8[d + 2] = baked & 255; this.u8[d + 3] = occlusion;
    this.f32[w + 6] = u; this.f32[w + 7] = v;
    this.u16[(w + 8) * 2] = material; this.u16[(w + 8) * 2 + 1] = flags;
    this.count++;
  }

  finish(): Uint8Array { return new Uint8Array(this.buffer, 0, this.count * VERTEX_STRIDE); }
}

/** CPU-side result for one 64x64 map square: opaque triangles first, then alpha-blended ones. */
export interface SquareMesh {
  sx: number; sy: number;
  /** world-space origin of the batch in tile units */
  originX: number; originY: number;
  data: Uint8Array;
  opaqueVertices: number; totalVertices: number;
  /** min/max y (GL, up) for culling */
  minY: number; maxY: number;
  diagnostics: string[];
}
