/**
 * Texture array of the revision-623 procedural materials.
 *
 * Archive 9 holds one operation graph per texture id (group = id); the graph's sprite sources read archive 8 (group = sprite id).
 * The generator is the tsps port in ./texgen (BSD 2-Clause, Copyright (c) 2022-2026 dennisdev, xrsps). Graphs are generated on
 * the CPU once per material at 128x128 and uploaded to a TEXTURE_2D_ARRAY layer; materials are discovered while building a
 * square, so only the textures that are on screen are ever generated.
 */
import type { SceneCache } from '../scene/region.ts';
import { time } from '../scene/prof.ts';
import { slice } from '../scene/sched.ts';
import type { MaterialTable } from '../scene/materials.ts';
import { ByteBuffer } from './texgen/ByteBuffer.ts';
import { IndexedSprite } from './texgen/IndexedSprite.ts';
import { ProceduralTexture } from './texgen/ProceduralTexture.ts';
import { TextureGenerator } from './texgen/TextureGenerator.ts';
import type { TextureLoader } from './texgen/TextureLoader.ts';
import type { TextureMaterial } from './texgen/TextureMaterial.ts';

const SIZE = 128;
const LAYERS = 512; // was 256: a streamed window of Lumbridge alone fills 256, leaving no layer for effect / item models (W09)

interface Definition { id: number; texture: ProceduralTexture; flipV: boolean; animU: number; animV: number; }

/** Decodes an idx8 sprite group (first frame) into the palette sprite the texture sources expect (tsps SpriteLoader). */
export function decodeSprite(bytes: Uint8Array): IndexedSprite {
  const b = new ByteBuffer(bytes);
  b.offset = bytes.length - 2;
  const count = b.readUnsignedShort();
  b.offset = bytes.length - 7 - count * 8;
  const width = b.readUnsignedShort(), height = b.readUnsignedShort(), paletteSize = (b.readUnsignedByte() & 0xff) + 1;
  const xo: number[] = [], yo: number[] = [], ws: number[] = [], hs: number[] = [];
  for (let i = 0; i < count; i++) xo.push(b.readUnsignedShort());
  for (let i = 0; i < count; i++) yo.push(b.readUnsignedShort());
  for (let i = 0; i < count; i++) ws.push(b.readUnsignedShort());
  for (let i = 0; i < count; i++) hs.push(b.readUnsignedShort());
  b.offset = bytes.length - 7 - count * 8 - (paletteSize - 1) * 3;
  const palette = new Int32Array(paletteSize);
  for (let i = 1; i < paletteSize; i++) { palette[i] = b.readMedium(); if (palette[i] === 0) palette[i] = 1; }
  b.offset = 0;
  const sprite = new IndexedSprite();
  const n = ws[0] * hs[0], pixels = new Uint8Array(n);
  const flags = b.readUnsignedByte();
  if (!(flags & 1)) for (let i = 0; i < n; i++) pixels[i] = b.readByte();
  else for (let x = 0; x < ws[0]; x++) for (let y = 0; y < hs[0]; y++) pixels[x + y * ws[0]] = b.readByte();
  sprite.width = width; sprite.height = height; sprite.xOffset = xo[0]; sprite.yOffset = yo[0]; sprite.subWidth = ws[0]; sprite.subHeight = hs[0];
  sprite.palette = palette; sprite.pixels = pixels;
  return sprite;
}

/** 2x2 box filter of an RGBA8 image `size` pixels wide (what generateMipmap does for UNSIGNED_BYTE RGBA). */
function halve(src: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
  const n = size >> 1, out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = ((2 * y) * size + 2 * x) * 4, b = a + 4, c = a + size * 4, d = c + 4, o = (y * n + x) * 4;
    out[o] = (src[a] + src[b] + src[c] + src[d] + 2) >> 2; out[o + 1] = (src[a + 1] + src[b + 1] + src[c + 1] + src[d + 1] + 2) >> 2;
    out[o + 2] = (src[a + 2] + src[b + 2] + src[c + 2] + src[d + 2] + 2) >> 2; out[o + 3] = (src[a + 3] + src[b + 3] + src[c + 3] + src[d + 3] + 2) >> 2;
  }
  return out;
}

export class TextureAtlas implements TextureLoader {
  ready = false;
  texture: WebGLTexture | null = null;
  readonly layerOf = new Map<number, number>();
  /** per layer: animation u,v (units/frame as in the material table), for the water/fountain scroll */
  /** per layer params, RGBA32F (LAYERS x 2): row 0 = mean rgb (opaque pixels) + 1; row 1 = animU, animV, 0, 0 */
  readonly params = new Float32Array(LAYERS * 8);
  paramsTexture: WebGLTexture | null = null;
  private defs = new Map<number, Definition | null>();
  private sprites = new Map<number, IndexedSprite>();
  private generator = new TextureGenerator(id => this.sprites.get(id), this);
  private pending: Promise<void> = Promise.resolve();
  failed = new Set<number>();
  generationMs = 0;
  readonly faceTint = true;

  constructor(readonly gl: WebGL2RenderingContext, readonly cache: SceneCache, public materials?: MaterialTable) {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(SIZE) + 1, gl.RGBA8, SIZE, SIZE, LAYERS);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    this.texture = t;
    const pt = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, pt);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, LAYERS, 2);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.paramsTexture = pt;
    this.ready = true;
  }

  // ---- TextureLoader (used by the generator for nested texture sources) ----
  getTextureIds(): number[] { return []; }
  getTextureIndex(id: number) { return id; }
  isSmall() { return false; }
  isSd() { return true; }
  isTransparent() { return false; }
  getAverageHsl(id: number) { return this.materials?.get(id)?.averageHsl ?? 0; }
  getAnimationUv(id: number): [number, number] { const d = this.defs.get(id); return d ? [d.animU, d.animV] : [0, 0]; }
  getMaterial(): TextureMaterial { return { animU: 0, animV: 0, alphaCutOff: 0.1, frameCount: 1, animSpeed: 0 }; }
  getFrameCount() { return 1; }
  getPixelsRgb(id: number, size: number, flipH: boolean, brightness: number): Int32Array {
    const d = this.defs.get(id); if (!d) throw new Error('texture not loaded: ' + id);
    return d.texture.getPixelsRgb(this.generator, size, size, flipH, d.flipV, brightness);
  }
  getPixelsArgb(id: number, size: number, flipH: boolean, brightness: number): Int32Array {
    const d = this.defs.get(id); if (!d) throw new Error('texture not loaded: ' + id);
    return d.texture.getPixelsArgb(this.generator, size, size, flipH, d.flipV, brightness);
  }

  // ---- loading ----
  private async load(id: number): Promise<Definition | null> {
    if (this.defs.has(id)) return this.defs.get(id)!;
    let def: Definition | null = null;
    try {
      const file = (await this.cache.files(9, id)).get(0);
      if (file) {
        const buf = new ByteBuffer(file);
        const texture = time('tex.parseDef', () => new ProceduralTexture(buf, true));
        buf.readUnsignedByte(); const flipV = buf.readUnsignedByte() === 1; buf.readUnsignedByte(); buf.readUnsignedByte(); buf.readUnsignedByte();
        const animU = buf.readByte(), animV = buf.readByte();
        def = { id, texture, flipV, animU, animV };
        this.defs.set(id, def);
        for (const dep of texture.textureDependencies) await this.load(dep);
        for (const s of texture.spriteDependencies) if (!this.sprites.has(s)) {
          const f = (await this.cache.files(8, s)).get(0);
          if (f) this.sprites.set(s, time('tex.decodeSprite', () => decodeSprite(f)));
        }
      }
    } catch (e) { console.warn('texture', id, e); def = null; this.failed.add(id); }
    this.defs.set(id, def);
    return def;
  }

  /** Makes sure every material referenced by a square's vertex buffer (id + 1 at word 8) has a layer. */
  prepare(data: Uint8Array): Promise<void> {
    const u16 = new Uint16Array(data.buffer, data.byteOffset, data.byteLength >> 1);
    // bitmap instead of a Set: this scans every vertex of a square (hundreds of thousands)
    const seen = new Uint8Array(65536), wanted: number[] = [];
    for (let i = 16; i < u16.length; i += 18) { const m = u16[i]; if (m && !seen[m]) { seen[m] = 1; wanted.push(m - 1); } const b = u16[i + 1] >> 3; if (b && !seen[b]) { seen[b] = 1; wanted.push(b - 1); } }
    const run = async () => {
      const gl = this.gl;
      let uploaded = false;
      for (const id of wanted) {
        await slice();
        if (this.layerOf.has(id) || this.failed.has(id)) continue;
        if (this.layerOf.size >= LAYERS) break;
        const def = await this.load(id);
        if (!def) continue;
        const t0 = performance.now();
        let argb: Int32Array;
        try { argb = time('tex.generate', () => def.texture.getPixelsArgb(this.generator, SIZE, SIZE, false, def.flipV, 1.0)); } catch (e) { console.warn('texture gen', id, e); this.failed.add(id); continue; }
        const rgba = time('tex.toRgba', () => { const r = new Uint8Array(SIZE * SIZE * 4); for (let i = 0; i < argb.length; i++) { const p = argb[i]; r[i * 4] = (p >> 16) & 255; r[i * 4 + 1] = (p >> 8) & 255; r[i * 4 + 2] = p & 255; r[i * 4 + 3] = (p >>> 24) & 255; } return r; });
        const layer = this.layerOf.size;
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
        time('tex.upload', () => { gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, SIZE, SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba); let src: Uint8Array<ArrayBuffer> = rgba; for (let lvl = 1, n = SIZE >> 1; n >= 1; lvl++, n >>= 1) { src = halve(src, n * 2); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, lvl, 0, 0, layer, n, n, 1, gl.RGBA, gl.UNSIGNED_BYTE, src); } }); // CPU box-filter mip chain: no whole-array generateMipmap (256 layers) per batch
        this.layerOf.set(id, layer);
        let mr = 0, mg = 0, mb = 0, n = 0;
        for (let i = 0; i < argb.length; i++) { const p = argb[i]; if ((p >>> 24) >= 128) { mr += (p >> 16) & 255; mg += (p >> 8) & 255; mb += p & 255; n++; } }
        const q = n ? 1 / (255 * n) : 1;
        this.params.set([Math.max(mr * q, 0.04), Math.max(mg * q, 0.04), Math.max(mb * q, 0.04), 1], layer * 4);
        this.params.set([def.animU, def.animV, 0, 0], LAYERS * 4 + layer * 4);
        gl.bindTexture(gl.TEXTURE_2D, this.paramsTexture);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, layer, 0, 1, 1, gl.RGBA, gl.FLOAT, this.params, layer * 4);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, layer, 1, 1, 1, gl.RGBA, gl.FLOAT, this.params, LAYERS * 4 + layer * 4);
        this.generationMs += performance.now() - t0;
        uploaded = true;
      }
      void uploaded;
    };
    this.pending = this.pending.then(run);
    return this.pending;
  }

  /** Rewrites material ids (+1) to atlas layers (+1); materials without a layer become 0 (untextured). */
  remap(data: Uint8Array) {
    const u16 = new Uint16Array(data.buffer, data.byteOffset, data.byteLength >> 1);
    for (let i = 16; i < u16.length; i += 18) {
      if (u16[i]) { const layer = this.layerOf.get(u16[i] - 1); u16[i] = layer === undefined ? 0 : layer + 1; }
      const b = u16[i + 1] >> 3; if (b) { const layer = this.layerOf.get(b - 1); u16[i + 1] = (u16[i + 1] & 7) | ((layer === undefined ? 0 : layer + 1) << 3); }
    }
  }
}
