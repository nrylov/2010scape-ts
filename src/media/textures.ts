/**
 * CPU access to the procedural material textures (cache index 9 graphs, index 8 sprites) for the media rasteriser. Uses the same
 * generator as the world renderer (src/render/texgen) but no GL: 128x128 ARGB, cached per material.
 */
import { ByteBuffer } from "../render/texgen/ByteBuffer";
import { ProceduralTexture } from "../render/texgen/ProceduralTexture";
import { TextureGenerator } from "../render/texgen/TextureGenerator";
import type { TextureLoader } from "../render/texgen/TextureLoader";
import type { TextureMaterial } from "../render/texgen/TextureMaterial";
import type { IndexedSprite } from "../render/texgen/IndexedSprite";
import { decodeSprite } from "../render/textures";
import type { Files } from "./models";
import { blurTexture623, type SoftTexture } from "./soft623";
import { MaterialTable, type Material } from "../scene/materials";
import { alphaMode, materialSampling } from "../render/textures";

/**
 * A material texture as the GL toolkit uploads it (id.a / ve.a, see src/render/textures.ts): ah.o (small) ? 64 : 128 square, always
 * mirrored in x, transposed by the material flag, brightness 0.7, alpha per the material's mode; `levels` is the truncating box-filter mip
 * chain (taa.a) as RGBA8. `flags` = materialSampling (bit 0 clamp S, bit 1 clamp T, bit 2 small, bit 3 no mipmaps).
 */
export interface GlTexture { size: number; flags: number; levels: Uint8Array[] }

/** Material flags the software toolkit reads (tfa / ah, cache index 26): usable (!ah.m), opaque (ah.l), small (ah.o), blur (ah.p), transpose (ah.d), average colour (ah.t). */
export interface SoftMaterial { usable: boolean; opaque: boolean; small: boolean; blur: boolean; transpose: boolean; averageHsl: number }

function decodeSoftMaterials(b: Uint8Array): (SoftMaterial | undefined)[] {
    let o = 0;
    const u8 = () => b[o++], u16 = () => { const v = (b[o] << 8) | b[o + 1]; o += 2; return v; };
    const count = u16();
    const out: (SoftMaterial | undefined)[] = new Array(count);
    for (let i = 0; i < count; i++) if (u8() === 1) out[i] = { usable: false, opaque: false, small: false, blur: false, transpose: false, averageHsl: 0 };
    const col = (fn: (m: SoftMaterial) => void) => { for (let i = 0; i < count; i++) { const m = out[i]; if (m) fn(m); } };
    col(m => (m.usable = u8() !== 0)); col(m => (m.opaque = u8() === 1)); col(m => (m.small = u8() === 1)); col(() => u8());
    for (let k = 0; k < 4; k++) col(() => u8());
    col(m => (m.averageHsl = u16()));
    if (o < b.length) { col(() => u8()); col(() => u8()); col(m => (m.blur = u8() === 1)); col(m => (m.transpose = u8() === 1)); }
    return out;
}

interface Definition { texture: ProceduralTexture; flipV: boolean }
export const TEX_SIZE = 128;

export class MediaTextures implements TextureLoader {
    private readonly defs = new Map<number, Definition | null>();
    private readonly sprites = new Map<number, IndexedSprite>();
    private readonly generator = new TextureGenerator(id => this.sprites.get(id), this);
    private readonly pixelsById = new Map<string, Promise<Int32Array | null>>();
    constructor(private readonly cache: Files) {}

    getTextureIds(): number[] { return []; }
    getTextureIndex(id: number) { return id; }
    isSmall() { return false; }
    isSd() { return true; }
    isTransparent() { return false; }
    getAverageHsl() { return 0; }
    getAnimationUv(): [number, number] { return [0, 0]; }
    getMaterial(): TextureMaterial { return { animU: 0, animV: 0, alphaCutOff: 0.1, frameCount: 1, animSpeed: 0 }; }
    getFrameCount() { return 1; }
    getPixelsRgb(id: number, size: number, flipH: boolean, brightness: number): Int32Array {
        const d = this.defs.get(id); if (!d) throw new Error("texture not loaded: " + id);
        return d.texture.getPixelsRgb(this.generator, size, size, flipH, d.flipV, brightness);
    }
    getPixelsArgb(id: number, size: number, flipH: boolean, brightness: number): Int32Array {
        const d = this.defs.get(id); if (!d) throw new Error("texture not loaded: " + id);
        return d.texture.getPixelsArgb(this.generator, size, size, flipH, d.flipV, brightness);
    }

    private async load(id: number): Promise<Definition | null> {
        if (this.defs.has(id)) return this.defs.get(id)!;
        let def: Definition | null = null;
        try {
            const file = (await this.cache.files(9, id)).get(0);
            if (file) {
                const buf = new ByteBuffer(file);
                const texture = new ProceduralTexture(buf, true);
                buf.readUnsignedByte(); const flipV = buf.readUnsignedByte() === 1; buf.readUnsignedByte(); buf.readUnsignedByte(); buf.readUnsignedByte();
                buf.readByte(); buf.readByte();
                def = { texture, flipV };
                this.defs.set(id, def);
                for (const dep of texture.textureDependencies) await this.load(dep);
                for (const s of texture.spriteDependencies) if (!this.sprites.has(s)) { const f = (await this.cache.files(8, s)).get(0); if (f) this.sprites.set(s, decodeSprite(f)); }
            }
        } catch { def = null; }
        this.defs.set(id, def);
        return def;
    }

    private softMaterials?: Promise<(SoftMaterial | undefined)[]>;
    /** The material table as the software toolkit reads it (empty when unavailable). */
    materials(): Promise<(SoftMaterial | undefined)[]> {
        return (this.softMaterials ??= this.cache.files(26, 0).then(g => decodeSoftMaterials(g.get(0)!)).catch(() => []));
    }
    private readonly softById = new Map<number, Promise<SoftTexture | null>>();
    /**
     * cb.i(id): material pixels for the software rasteriser: 64x64 for small materials else 128x128, brightness 0.7f, mirrored
     * horizontally, transposed for flagged materials, 3x3 blurred for flagged materials (tj). null pixels = not generated (the face
     * then draws with the material's average colour).
     */
    softTexture(id: number): Promise<SoftTexture | null> {
        let p = this.softById.get(id);
        if (!p) {
            p = (async () => {
                const mats = await this.materials(), m = mats[id];
                if (!m) return null;
                const d = await this.load(id);
                let pixels: Int32Array | null = null;
                if (d) {
                    const size = m.small ? 64 : 128;
                    try { pixels = d.texture.getPixelsRgb(this.generator, size, size, true, m.transpose, Math.fround(0.7)); } catch { pixels = null; }
                    if (pixels && m.blur) pixels = blurTexture623(pixels, size);
                }
                return { pixels, small: m.small, opaque: m.opaque, averageHsl: m.averageHsl };
            })();
            if (this.softById.size > 96) this.softById.delete(this.softById.keys().next().value!);
            this.softById.set(id, p);
        }
        return p;
    }

    private glMats?: Promise<MaterialTable | null>;
    /** The material table as the GL toolkit reads it (null when unavailable). */
    glMaterials(): Promise<MaterialTable | null> {
        return (this.glMats ??= this.cache.files(26, 0).then(g => MaterialTable.decode(g.get(0)!)).catch(() => null));
    }
    private readonly glById = new Map<number, Promise<GlTexture | null>>();
    /** GL-toolkit texture of material `id` (null when it cannot be generated). */
    glTexture(id: number): Promise<GlTexture | null> {
        let p = this.glById.get(id);
        if (!p) {
            p = (async () => {
                const mats = await this.glMaterials(), md: Material | undefined = mats?.get(id);
                const d = await this.load(id);
                if (!d) return null;
                const size = md?.small ? 64 : 128;
                let argb: Int32Array;
                try { argb = d.texture.getPixelsArgb(this.generator, size, size, true, md ? md.flipV : d.flipV, Math.fround(0.7)); } catch { return null; }
                const mode = alphaMode(md), top = new Uint8Array(size * size * 4);
                for (let i = 0; i < argb.length; i++) {
                    const v = argb[i];
                    top[i * 4] = (v >> 16) & 255; top[i * 4 + 1] = (v >> 8) & 255; top[i * 4 + 2] = v & 255;
                    top[i * 4 + 3] = mode === "argb" ? (v >>> 24) & 255 : mode === "opaque" ? 255 : (v & 0xffffff) === 0 ? 0 : 255;
                }
                const levels = [top];
                for (let n = size; n > 1; n >>= 1) {
                    const src = levels[levels.length - 1], h = n >> 1, out = new Uint8Array(h * h * 4);
                    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) {
                        const a = ((2 * y) * n + 2 * x) * 4, b = a + 4, c = a + n * 4, e = c + 4, o = (y * h + x) * 4;
                        for (let k = 0; k < 4; k++) out[o + k] = (src[a + k] + src[b + k] + src[c + k] + src[e + k]) >> 2;
                    }
                    levels.push(out);
                }
                return { size, flags: materialSampling(md), levels };
            })();
            if (this.glById.size > 96) this.glById.delete(this.glById.keys().next().value!);
            this.glById.set(id, p);
        }
        return p;
    }

    /** 128x128 ARGB pixels of material `id` (null when it cannot be generated). */
    pixels(id: number, brightness = 1.0): Promise<Int32Array | null> {
        const key = `${id}:${brightness}`;
        let p = this.pixelsById.get(key);
        if (!p) {
            p = this.load(id).then(d => { if (!d) return null; try { return this.getPixelsArgb(id, TEX_SIZE, false, brightness); } catch { return null; } });
            if (this.pixelsById.size > 96) this.pixelsById.delete(this.pixelsById.keys().next().value!);
            this.pixelsById.set(key, p);
        }
        return p;
    }
}
