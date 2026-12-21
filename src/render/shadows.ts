/**
 * Scenery shadows of the GL toolkit (623-clean-cfr cu / ki / sm): every map square's ground gets a byte map at 16 texels per tile
 * that holds the union of the projected silhouettes of all shadow-casting locs (SceneData builds the coverage of its own locs with a
 * margin, see rasterLocShadow); ki.a(boolean) turns coverage into an ALPHA texture (68 where covered, else 17 per covered 4-neighbour),
 * linearly filtered, and sm/cu draw it over the terrain as black with that alpha. Here one R8 texture per square (its 64x64 tiles plus a
 * one-texel border) composites the square's own map with the overlapping margins of its loaded neighbours.
 */
import { SHADOW_SIZE, SHADOW_TEXELS_PER_TILE } from '../scene/region.ts';

const T = 64 * SHADOW_TEXELS_PER_TILE, C = T + 2, MARGIN = (SHADOW_SIZE - T) / 2;
export const SHADOW_TEXTURE_SIZE = C;

interface Entry { sx: number; sy: number; map: Uint8Array; cover: Uint8Array; tex: WebGLTexture; }

export class ShadowMaps {
  private entries = new Map<number, Entry>();
  readonly empty: WebGLTexture;
  private scratch = new Uint8Array(C * C);

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.empty = this.make(1, new Uint8Array(1));
  }

  texture(key: number): WebGLTexture | undefined { return this.entries.get(key)?.tex; }

  /** Adds (or replaces) the coverage map of square (sx, sy) and refreshes the composites it overlaps. */
  add(sx: number, sy: number, map: Uint8Array) {
    const key = (sx << 8) | sy;
    this.remove(key);
    const e: Entry = { sx, sy, map, cover: new Uint8Array(C * C), tex: this.make(C, null) };
    this.entries.set(key, e);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const n = this.entries.get(((sx + dx) << 8) | (sy + dy)); if (!n) continue;
      if (n !== e) { const r = blit(e.map, e.sx, e.sy, n); if (r) this.upload(n, r); }
      blit(n.map, n.sx, n.sy, e);
    }
    this.upload(e, [0, 0, C, C]);
  }

  remove(key: number) { const e = this.entries.get(key); if (e) { this.gl.deleteTexture(e.tex); this.entries.delete(key); } }
  clear() { for (const k of [...this.entries.keys()]) this.remove(k); }
  /** CPU (coverage maps) and GPU (R8 composites) bytes held, diagnostics */
  bytes(): { cpu: number; gpu: number } { let cpu = 0; for (const e of this.entries.values()) cpu += e.map.byteLength + e.cover.byteLength; return { cpu, gpu: this.entries.size * C * C }; }

  private make(size: number, data: Uint8Array | null): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, data ?? new Uint8Array(size * size));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  /** ki.a(boolean) alpha for the rectangle [x0, x1) x [y0, y1) (grown by one texel) of the composite, uploaded as a sub-image. */
  private upload(e: Entry, [x0, y0, x1, y1]: number[]) {
    x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(C, x1 + 1); y1 = Math.min(C, y1 + 1);
    const w = x1 - x0, h = y1 - y0, out = this.scratch, c = e.cover;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * C + x;
      let a: number;
      if (c[i]) a = 68;
      else a = 17 * ((x > 0 ? c[i - 1] : 0) + (x < C - 1 ? c[i + 1] : 0) + (y > 0 ? c[i - C] : 0) + (y < C - 1 ? c[i + C] : 0));
      out[(y - y0) * w + (x - x0)] = a;
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, e.tex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, w, h, gl.RED, gl.UNSIGNED_BYTE, out.subarray(0, w * h));
  }
}

/** ORs the coverage map of square (msx, msy) (SHADOW_SIZE^2, origin MARGIN texels before the square) into `dst`'s composite. */
function blit(map: Uint8Array, msx: number, msy: number, dst: Entry): number[] | undefined {
  // world texel of map[0] and of cover[0]
  const mx = msx * T - MARGIN, my = msy * T - MARGIN, cx = dst.sx * T - 1, cy = dst.sy * T - 1;
  const x0 = Math.max(mx, cx), y0 = Math.max(my, cy), x1 = Math.min(mx + SHADOW_SIZE, cx + C), y1 = Math.min(my + SHADOW_SIZE, cy + C);
  if (x0 >= x1 || y0 >= y1) return undefined;
  const c = dst.cover; let any = false;
  for (let y = y0; y < y1; y++) {
    const s = (y - my) * SHADOW_SIZE - mx, d = (y - cy) * C - cx;
    for (let x = x0; x < x1; x++) if (map[s + x]) { c[d + x] = 1; any = true; }
  }
  return any ? [x0 - cx, y0 - cy, x1 - cx, y1 - cy] : undefined;
}
