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

interface Definition { texture: ProceduralTexture; flipV: boolean }
export const TEX_SIZE = 128;

export class MediaTextures implements TextureLoader {
    private readonly defs = new Map<number, Definition | null>();
    private readonly sprites = new Map<number, IndexedSprite>();
    private readonly generator = new TextureGenerator(id => this.sprites.get(id), this);
    private readonly pixelsById = new Map<number, Promise<Int32Array | null>>();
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

    /** 128x128 ARGB pixels of material `id` (null when it cannot be generated). */
    pixels(id: number): Promise<Int32Array | null> {
        let p = this.pixelsById.get(id);
        if (!p) {
            p = this.load(id).then(d => { if (!d) return null; try { return this.getPixelsArgb(id, TEX_SIZE, false, 1.0); } catch { return null; } });
            if (this.pixelsById.size > 96) this.pixelsById.delete(this.pixelsById.keys().next().value!);
            this.pixelsById.set(id, p);
        }
        return p;
    }
}
