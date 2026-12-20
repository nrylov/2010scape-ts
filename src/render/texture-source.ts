/**
 * GL-free half of the material textures: archive 9 texture definitions, their archive 8 sprite sources and the procedural generator
 * (tsps port in ./texgen, BSD 2-Clause, Copyright (c) 2022-2026 dennisdev, xrsps). TextureAtlas (textures.ts) extends it with the GL
 * atlas; the scene workers (src/workers) run it alone to generate pixels off the main thread (`generateArgb`, same bytes).
 */
import type { SceneCache } from '../scene/region.ts';
import { time } from '../scene/prof.ts';
import { crc32 } from '../cache/crc32.ts';
import type { MaterialTable } from '../scene/materials.ts';
import { ByteBuffer } from './texgen/ByteBuffer.ts';
import { IndexedSprite } from './texgen/IndexedSprite.ts';
import { ProceduralTexture } from './texgen/ProceduralTexture.ts';
import { TextureGenerator } from './texgen/TextureGenerator.ts';
import type { TextureLoader } from './texgen/TextureLoader.ts';
import type { TextureMaterial } from './texgen/TextureMaterial.ts';

export interface Definition { id: number; texture: ProceduralTexture; flipV: boolean; animU: number; animV: number; /** CRC of the definition and every texture/sprite file it is generated from (persistent-cache key) */ sig?: number; }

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

export class TextureSource implements TextureLoader {
  constructor(readonly cache: SceneCache, public materials?: MaterialTable) {}
  protected readonly defs = new Map<number, Definition | null>();
  protected readonly sprites = new Map<number, IndexedSprite>();
  protected readonly generator = new TextureGenerator(id => this.sprites.get(id), this);
  failed = new Set<number>();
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
  protected load(id: number, stack?: Set<number>): Promise<Definition | null> {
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

  /** ARGB pixels of a loaded definition (the atlas' generation call: x mirrored, `flipV` from the material table or the definition). */
  async generateArgb(id: number, size: number, flipV: boolean | undefined, brightness: number): Promise<Int32Array | null> {
    const def = await this.load(id); if (!def) return null;
    return def.texture.getPixelsArgb(this.generator, size, size, true, flipV ?? def.flipV, brightness);
  }
}
