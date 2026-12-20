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
import { crc32 } from '../cache/crc32.ts';
import { openDerivedStore } from '../cache/derived.ts';
import type { Material, MaterialTable } from '../scene/materials.ts';
import { ByteBuffer } from './texgen/ByteBuffer.ts';
import { IndexedSprite } from './texgen/IndexedSprite.ts';
import { ProceduralTexture } from './texgen/ProceduralTexture.ts';
import { TextureGenerator } from './texgen/TextureGenerator.ts';
import type { TextureLoader } from './texgen/TextureLoader.ts';
import type { TextureMaterial } from './texgen/TextureMaterial.ts';

const SIZE = 128;
/** Atlas layers resident at once. Vertices carry the global material id (+1); `mapTexture` maps ids to layers, so a layer can be evicted without touching any vertex buffer. */
const LAYERS = 512;
/** Material ids addressable by the layer map (the 623 material table has 876 entries). */
const MAP_SLOTS = 1024;

interface Definition { id: number; texture: ProceduralTexture; flipV: boolean; animU: number; animV: number; /** CRC of the definition and every texture/sprite file it is generated from (persistent-cache key) */ sig?: number; }
/** generated ARGB pixels persist per client build (src/cache/derived.ts): a warm login skips ~0.5 s of procedural generation */
const generatedStore = openDerivedStore('tex', import.meta.url);
if (typeof window !== 'undefined') (window as any).__texStore = generatedStore;

/** GL material textures are generated with brightness 0.7 (tfa.a(..., 0.7f) from bj/id/cb: channel = 255 * (v/255)^0.7); only sky cube faces use 1.0. */
const MATERIAL_BRIGHTNESS = 0.7;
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

/**
 * Alpha channel a material's GL texture carries (bj.a / id.a + ls / fh in the 623 client):
 *  - shaders 1 (fh, specular cube) and 7 (mea, environment map): ARGB is generated, but their texture env takes the fragment alpha
 *    from the vertex colour (combine ALPHA = GL_REPLACE of PRIMARY_COLOR / PREVIOUS), so the face is solid whatever the texture alpha
 *    (Varrock's shields and the fountain jets: material 91, shader 1, has alpha ~0.2 everywhere);
 *  - the material's argb flag (ah.s) with any other shader: the generated alpha (alpha test > 0 + SRC_ALPHA blending);
 *  - every other material: the opaque RGB variant (ve.a: alpha 255, pure black texels 0 = cut out).
 */
export function alphaMode(m: Material | undefined): 'argb' | 'opaque' | 'blackCut' {
  if (!m) return 'argb';
  if (m.shaderId === 1 || m.shaderId === 7) return 'opaque';
  if (m.argb) return 'argb';
  return 'blackCut';
}

/** Sampling flags of a material's GL texture (atlas params row 1, z): bit 0 clamp S, bit 1 clamp T, bit 2 small (64), bit 3 no mipmaps. */
export function materialSampling(m: Material | undefined): number {
  if (!m) return 0;
  return (m.repeatS ? 0 : 1) | (m.repeatT ? 0 : 2) | (m.small ? 4 : 0) | (m.mipmap !== 0 ? 0 : 8);
}

/** Nearest 2x enlargement of an RGBA8 image `size` pixels wide. */
function upscale2(src: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
  const n = size * 2, out = new Uint8Array(n * n * 4), s32 = new Uint32Array(src.buffer, src.byteOffset, size * size), o32 = new Uint32Array(out.buffer);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) o32[y * n + x] = s32[(y >> 1) * size + (x >> 1)];
  return out;
}

/** 2x2 box filter of an RGBA8 image `size` pixels wide, truncating as the client's own mip chain does (taa.a: (sum of 4) >> 2 per channel). */
function halve(src: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
  const n = size >> 1, out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = ((2 * y) * size + 2 * x) * 4, b = a + 4, c = a + size * 4, d = c + 4, o = (y * n + x) * 4;
    out[o] = (src[a] + src[b] + src[c] + src[d]) >> 2; out[o + 1] = (src[a + 1] + src[b + 1] + src[c + 1] + src[d + 1]) >> 2;
    out[o + 2] = (src[a + 2] + src[b + 2] + src[c + 2] + src[d + 2]) >> 2; out[o + 3] = (src[a + 3] + src[b + 3] + src[c + 3] + src[d + 3]) >> 2;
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
  /** R32F MAP_SLOTS x 1: atlas layer + 1 of every material id (0 = not resident: drawn untextured) */
  mapTexture: WebGLTexture | null = null;
  private readonly mapData = new Float32Array(MAP_SLOTS);
  private nextLayer = 0;
  private readonly freeLayers: number[] = [];
  /** per owner (a scene batch key): the material ids it pins; pinned layers are never evicted */
  private readonly owners = new Map<unknown, number[]>();
  private readonly pinCount = new Map<number, number>();
  private readonly permanent = new Set<number>();
  private readonly touched = new Map<number, number>();
  private clock = 0;
  evictions = 0;
  overflow = 0;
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
    // No anisotropic filtering: the 623 GL textures (jf / mga) use LINEAR_MIPMAP_LINEAR only. 8x anisotropy kept the fine leaf / gravel
    // detail too sharp at grazing angles and it shimmered while the camera moved (tests/flicker.ts: tree/path spikes -80 %).
    this.texture = t;
    const pt = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, pt);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, LAYERS, 2);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.paramsTexture = pt;
    const mt = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, mt);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, MAP_SLOTS, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MAP_SLOTS, 1, gl.RED, gl.FLOAT, this.mapData);
    this.mapTexture = mt;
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
  private loading = new Map<number, Promise<Definition | null>>();
  private spriteSig = new Map<number, number>();
  /** Resolves once the definition AND its texture/sprite dependencies are loaded (concurrent callers share one load; `stack` breaks cycles). */
  private load(id: number, stack?: Set<number>): Promise<Definition | null> {
    const inflight = this.loading.get(id);
    if (inflight) return stack?.has(id) ? Promise.resolve(this.defs.get(id) ?? null) : inflight;
    if (this.defs.has(id)) return Promise.resolve(this.defs.get(id)!);
    const p = this.loadOnce(id, new Set(stack).add(id)); this.loading.set(id, p); void p.finally(() => this.loading.delete(id));
    return p;
  }
  private async loadOnce(id: number, stack: Set<number>): Promise<Definition | null> {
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
        await Promise.all([...texture.textureDependencies.map(dep => this.load(dep, stack)), ...texture.spriteDependencies.map(async s => {
          if (this.sprites.has(s)) return;
          const f = (await this.cache.files(8, s)).get(0);
          if (f && !this.sprites.has(s)) { this.sprites.set(s, time('tex.decodeSprite', () => decodeSprite(f))); this.spriteSig.set(s, crc32(f)); }
        })]);
        let sig = crc32(file);
        for (const dep of texture.textureDependencies) sig = (Math.imul(sig, 31) + (this.defs.get(dep)?.sig ?? -1)) | 0;
        for (const sp of texture.spriteDependencies) sig = (Math.imul(sig, 31) + (this.spriteSig.get(sp) ?? -1)) | 0;
        def.sig = sig;
      }
    } catch (e) { console.warn('texture', id, e); def = null; this.failed.add(id); }
    this.defs.set(id, def);
    return def;
  }

  private setMap(id: number, layer: number) {
    this.mapData[id] = layer + 1;
    const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, this.mapTexture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, id, 0, 1, 1, gl.RED, gl.FLOAT, this.mapData, id);
  }
  private pinned(id: number) { return this.permanent.has(id) || (this.pinCount.get(id) ?? 0) > 0; }
  /** A free layer, else the least recently prepared unpinned material's layer (its map entry is cleared first); undefined when every layer is pinned. */
  private allocLayer(): number | undefined {
    const free = this.freeLayers.pop(); if (free !== undefined) return free;
    if (this.nextLayer < LAYERS) return this.nextLayer++;
    let victim = -1, oldest = Infinity;
    for (const id of this.layerOf.keys()) { if (this.pinned(id)) continue; const t = this.touched.get(id) ?? 0; if (t < oldest) { oldest = t; victim = id; } }
    if (victim < 0) { this.overflow++; return undefined; }
    const layer = this.layerOf.get(victim)!; this.layerOf.delete(victim); this.setMap(victim, -1); this.evictions++;
    return layer;
  }
  /** Replaces the pin set of `owner` (undefined = pinned for good: actor / effect models). */
  private pin(owner: unknown, ids: number[]) {
    if (owner === undefined) { for (const id of ids) this.permanent.add(id); return; }
    for (const id of ids) this.pinCount.set(id, (this.pinCount.get(id) ?? 0) + 1);
    this.release(owner, false);
    this.owners.set(owner, ids);
  }
  /** Unpins what `owner` (a scene batch) held: its materials stay resident until a layer is needed. */
  release(owner: unknown, forget = true) {
    const old = this.owners.get(owner); if (!old) return;
    this.owners.delete(owner);
    for (const id of old) { const n = (this.pinCount.get(id) ?? 1) - 1; if (n > 0) this.pinCount.set(id, n); else this.pinCount.delete(id); }
    void forget;
  }

  /** Makes sure every material referenced by a vertex buffer (global id + 1 at word 8, blend material in the flag bits) has a layer, pinned for `owner`. */
  prepare(data: Uint8Array, owner?: unknown): Promise<void> {
    const u16 = new Uint16Array(data.buffer, data.byteOffset, data.byteLength >> 1);
    // bitmap instead of a Set: this scans every vertex of a square (hundreds of thousands)
    const seen = new Uint8Array(65536), wanted: number[] = [];
    for (let i = 16; i < u16.length; i += 18) { const m = u16[i]; if (m && !seen[m]) { seen[m] = 1; wanted.push(m - 1); } const b = (u16[i + 1] >> 3) & 1023; if (b && !seen[b]) { seen[b] = 1; wanted.push(b - 1); } }
    return this.prepareIds(wanted, owner);
  }

  /** Same as prepare() for an explicit list of material ids (particles). */
  prepareIds(wanted: number[], owner?: unknown): Promise<void> {
    this.pin(owner, wanted);
    for (const id of wanted) this.touched.set(id, ++this.clock);
    // definitions + sprite dependencies of every missing material are requested at once (one JS5 round trip each, ~10 ms; fetched one by one
    // inside the serial generation loop they cost seconds per square); generation below stays serial and time-sliced
    for (const id of wanted) if (!this.layerOf.has(id) && !this.failed.has(id) && id < MAP_SLOTS && !this.defs.has(id)) void this.load(id);
    // previously generated pixels of this build: one batched IndexedDB read for the whole list, started now (not when this call's turn in the
    // serial generation queue comes: dozens of queued calls each waiting on its own read would serialise their latencies)
    const keyOf = (id: number, def: Definition) => { const md = this.materials?.get(id); return `${id}:${md?.small ? SIZE >> 1 : SIZE}:${(md ? md.flipV : def.flipV) ? 1 : 0}:${def.sig}`; };
    const todo = wanted.filter(id => !this.layerOf.has(id) && !this.failed.has(id) && id < MAP_SLOTS);
    const storedP: Promise<Map<number, Int32Array>> = !generatedStore || !todo.length ? Promise.resolve(new Map()) : (async () => {
      const stored = new Map<number, Int32Array>();
      const defs = await Promise.all(todo.map(id => this.load(id)));
      const ids = todo.filter((_, i) => defs[i]?.sig !== undefined), got = await generatedStore.getMany(ids.map(id => keyOf(id, this.defs.get(id)!)));
      ids.forEach((id, i) => { const b = got[i]; if (b) stored.set(id, new Int32Array(b)); });
      return stored;
    })().catch(() => new Map());
    const run = async () => {
      const gl = this.gl;
      const stored = await storedP;
      for (const id of wanted) {
        await slice();
        if (this.layerOf.has(id) || this.failed.has(id) || id >= MAP_SLOTS) continue;
        const def = await this.load(id);
        if (!def) continue;
        const t0 = performance.now();
        let argb: Int32Array;
        // id.a(3553, ..): the GL texture is ah.o (small) ? 64 : 128 square, generated by ve.a with the material's transpose flag (ah.d) and
        // ALWAYS mirrored in x (both the ARGB and the RGB variant walk each row from the last column), REPEAT or CLAMP_TO_EDGE per axis
        // (ah.h = S, ah.e = T), mipmapped only when ah.q != 0
        const md = this.materials?.get(id), size = md?.small ? SIZE >> 1 : SIZE;
        const kept = stored.get(id);
        if (kept && kept.length === size * size) argb = kept;
        else {
          try { argb = time('tex.generate', () => def.texture.getPixelsArgb(this.generator, size, size, true, md ? md.flipV : def.flipV, MATERIAL_BRIGHTNESS)); } catch (e) { console.warn('texture gen', id, e); this.failed.add(id); continue; }
          if (generatedStore && def.sig !== undefined) generatedStore.put(keyOf(id, def), argb.slice().buffer as ArrayBuffer);
        }
        const layer = this.allocLayer();
        if (layer === undefined) { console.warn('texture atlas: every layer is pinned, material', id, 'stays untextured'); continue; }
        const mode = alphaMode(this.materials?.get(id));
        const rgba = time('tex.toRgba', () => { const r = new Uint8Array(size * size * 4); for (let i = 0; i < argb.length; i++) { const p = argb[i]; r[i * 4] = (p >> 16) & 255; r[i * 4 + 1] = (p >> 8) & 255; r[i * 4 + 2] = p & 255; r[i * 4 + 3] = mode === 'argb' ? (p >>> 24) & 255 : mode === 'opaque' ? 255 : (p & 0xffffff) === 0 ? 0 : 255; } return r; });
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
        // a 64 texture lives in mip level 1 of its layer (the shader samples it from level 1 up); level 0 holds a nearest 2x copy
        const top = size === SIZE ? rgba : upscale2(rgba, size);
        time('tex.upload', () => { gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, SIZE, SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, top); let src: Uint8Array<ArrayBuffer> = top; for (let lvl = 1, n = SIZE >> 1; n >= 1; lvl++, n >>= 1) { src = halve(src, n * 2); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, lvl, 0, 0, layer, n, n, 1, gl.RGBA, gl.UNSIGNED_BYTE, src); } }); // CPU box-filter mip chain: no whole-array generateMipmap per batch
        this.layerOf.set(id, layer);
        let mr = 0, mg = 0, mb = 0, n = 0;
        for (let i = 0; i < argb.length; i++) { const p = argb[i]; if ((p >>> 24) >= 128) { mr += (p >> 16) & 255; mg += (p >> 8) & 255; mb += p & 255; n++; } }
        const q = n ? 1 / (255 * n) : 1;
        this.params.set([Math.max(mr * q, 0.04), Math.max(mg * q, 0.04), Math.max(mb * q, 0.04), 1], layer * 4);
        // texture scroll per 623 material (archive 26 ah.b / ah.f), else the texture definition's legacy fields
        this.params.set([md ? md.animU : def.animU, md ? md.animV : def.animV, materialSampling(md), 0], LAYERS * 4 + layer * 4);
        gl.bindTexture(gl.TEXTURE_2D, this.paramsTexture);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, layer, 0, 1, 1, gl.RGBA, gl.FLOAT, this.params, layer * 4);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, layer, 1, 1, 1, gl.RGBA, gl.FLOAT, this.params, LAYERS * 4 + layer * 4);
        this.setMap(id, layer);
        this.generationMs += performance.now() - t0;
      }
    };
    this.pending = this.pending.then(run);
    return this.pending;
  }

  /** RGBA pixels (size x size) of materials, generated through the atlas queue (sky cube faces); null where a material cannot be generated. */
  pixels(ids: number[], size = 128): Promise<(Uint8Array | null)[]> {
    const run = async () => {
      const out: (Uint8Array | null)[] = [];
      for (const id of ids) {
        await slice();
        const def = await this.load(id);
        if (!def) { out.push(null); continue; }
        try {
          const argb = def.texture.getPixelsArgb(this.generator, size, size, false, def.flipV, 1.0), r = new Uint8Array(size * size * 4);
          for (let i = 0; i < argb.length; i++) { const p = argb[i]; r[i * 4] = (p >> 16) & 255; r[i * 4 + 1] = (p >> 8) & 255; r[i * 4 + 2] = p & 255; r[i * 4 + 3] = 255; }
          out.push(r);
        } catch (e) { console.warn('sky texture', id, e); out.push(null); }
      }
      return out;
    };
    const p = this.pending.then(run); this.pending = p.then(() => {}, () => {});
    return p;
  }

  /** Kept for the callers that built vertex data before the layer map existed: vertices carry global material ids now, so there is nothing to rewrite. */
  remap(_data: Uint8Array) {}
}
