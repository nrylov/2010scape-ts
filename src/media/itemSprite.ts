/*
 * Item sprites as the revision-623 client builds them (oba.java `a(bl2, shadow, ..., count, mode, font, outline, ...)`, qk.java cache):
 * 36x32 ARGB, model drawn through the item camera, optional 1-px black / white outline (outline 1 / 2), drop shadow, the note or lend
 * template overlay, then the stack-count text (font 494, baseline 9, shadowed). Pixels whose RGB is zero are transparent.
 */
import { MediaDefs, type ItemDrawDefinition } from "./models";
import { DEFAULT_GAMMA, drawItem623, palette623, type NativeModel } from "./item623";
import { SoftRaster623 } from "./soft623";
import type { NativeFont } from "../ui/assets";
import { slice } from "../scene/sched";

export const ICON_W = 36, ICON_H = 32;
const COUNT_FONT = 494; // p11_full
/**
 * Palette gamma. The client draws it once per start (ii.d: 0.7 + (-0.015 + 0.03 * Math.random())), so two original clients differ
 * by up to +-0.015; ours uses the centre of that range. `globalThis.__iconGamma` overrides it (reference comparisons).
 */
function iconGamma(): number { const g = (globalThis as { __iconGamma?: number }).__iconGamma; return typeof g === "number" ? g : DEFAULT_GAMMA; }

/** kk.a(from, to) recolour / retexture pairs on a native model copy. */
function recolourNative(m: NativeModel, o: ItemDrawDefinition): NativeModel {
    let colors = m.colors, textures = m.textures;
    if (o.recolorFrom.length) {
        colors = m.colors.slice();
        for (let i = 0; i < o.recolorFrom.length; i++) { const f = o.recolorFrom[i] & 0xffff, t = o.recolorTo[i] & 0xffff; for (let k = 0; k < colors.length; k++) if (colors[k] === f) colors[k] = t; }
    }
    if (textures && o.retextureFrom.length) {
        textures = textures.slice();
        for (let i = 0; i < o.retextureFrom.length; i++) for (let k = 0; k < textures.length; k++) if (textures[k] === o.retextureFrom[i]) textures[k] = o.retextureTo[i];
    }
    return { ...m, colors, textures };
}
const MAX_FINAL = 1024, MAX_BASE = 512, MAX_JOBS = 6;

export interface IconAssets { font(id: number): Promise<NativeFont> }

/** 4-neighbour dilation (oba.a(int, int, int[])): empty pixels next to a filled one take `colour`. */
function outlinePixels(src: Uint32Array, colour: number): Uint32Array {
    const out = new Uint32Array(ICON_W * ICON_H);
    let i = 0;
    for (let y = 0; y < ICON_H; y++) for (let x = 0; x < ICON_W; x++, i++) {
        let v = src[i];
        if (v === 0) {
            if (x > 0 && src[i - 1] !== 0) v = colour;
            else if (y > 0 && src[i - ICON_W] !== 0) v = colour;
            else if (x < ICON_W - 1 && src[i + 1] !== 0) v = colour;
            else if (y < ICON_H - 1 && src[i + ICON_W] !== 0) v = colour;
        }
        out[i] = v;
    }
    return out;
}

/** oba.a(int, int[], int): shadow colour under/right of pixels (empty pixel whose up-left neighbour is filled), scanned bottom-up. */
function shadowPixels(px: Uint32Array, colour: number) {
    for (let y = ICON_H - 1; y > 0; y--) for (let x = ICON_W - 1; x > 0; x--) {
        const i = y * ICON_W + x;
        if (px[i] === 0 && px[i - ICON_W - 1] !== 0) px[i] = colour;
    }
}

function drawText(px: Uint32Array, font: NativeFont, text: string, colour: number) {
    const m = font.metrics;
    const put = (c: number, dx: number, dy: number, argb: number) => {
        let pen = dx, prev = -1;
        for (let k = 0; k < text.length; k++) {
            const ch = text.charCodeAt(k);
            if (prev !== -1 && m.kerning) pen += m.kerning[(prev << 8) | ch] ?? 0;
            const f = font.glyphs.frames[ch];
            if (f && f.width && f.height) {
                const left = pen + f.offsetX, top = dy - m.baseline + f.offsetY;
                for (let yy = 0; yy < f.height; yy++) for (let xx = 0; xx < f.width; xx++) {
                    if (!(f.pixels[yy * f.width + xx] >>> 24)) continue;
                    const X = left + xx, Y = top + yy;
                    if (X >= 0 && X < ICON_W && Y >= 0 && Y < ICON_H) px[Y * ICON_W + X] = argb;
                }
            }
            pen += m.advances[ch]; prev = ch;
        }
        return c;
    };
    put(0, 1, 10, 0xff000001); put(0, 0, 9, (0xff000000 | colour) >>> 0);
}

/** qk-style async icon cache: `icon()` answers from cache or schedules a time-sliced build and calls `invalidate` when done. */
export class ItemIcons {
    readonly final = new Map<string, HTMLCanvasElement | null>();
    private readonly base = new Map<string, Promise<{ px: Uint32Array; stackable: boolean } | null>>();
    private readonly queue: string[] = []; private readonly jobs = new Map<string, () => Promise<void>>();
    private running = 0;
    private font?: NativeFont;
    constructor(private readonly defs: MediaDefs, private readonly assets: IconAssets, private readonly invalidate: () => void) {
        assets.font(COUNT_FONT).then(f => { this.font = f; this.invalidate(); }, () => {});
    }

    /** Cached sprite or undefined while it is being produced. */
    icon(id: number, count: number, mode: number, outline = 0, shadow = 0): HTMLCanvasElement | undefined {
        if (id < 0) return undefined;
        const key = `${id}|${count}|${mode}|${outline}|${shadow}`;
        const hit = this.final.get(key);
        if (hit) { this.final.delete(key); this.final.set(key, hit); return hit; }
        if (hit === null || this.jobs.has(key)) return undefined;
        this.jobs.set(key, async () => {
            try {
                const c = await this.compose(id, count, mode, outline, shadow);
                this.final.set(key, c);
                if (this.final.size > MAX_FINAL) this.final.delete(this.final.keys().next().value!);
            } catch (e) { this.final.set(key, null); console.warn("[media] item icon", id, String((e as Error)?.message ?? e)); }
            this.invalidate();
        });
        this.queue.push(key); this.pump();
        return undefined;
    }

    private pump() {
        while (this.running < MAX_JOBS && this.queue.length) {
            const key = this.queue.shift()!, job = this.jobs.get(key)!;
            this.running++;
            job().finally(() => { this.running--; this.jobs.delete(key); this.pump(); });
        }
    }

    private async compose(id: number, count: number, mode: number, outline: number, shadow: number): Promise<HTMLCanvasElement> {
        const [b, font] = await Promise.all([this.pixels(id, count, outline, shadow, false), this.font ? Promise.resolve(this.font) : this.assets.font(COUNT_FONT).catch(() => undefined)]);
        if (!b) throw new Error("no model");
        const px = b.px.slice();
        const show = mode === 1 || (mode === 2 && (b.stackable || count !== 1) && count !== -1);
        if (show && font) {
            let text: string, colour: number;
            if (count < 100000) { text = String(count); colour = 0xffff00; }
            else if (count < 10000000) { text = Math.trunc(count / 1000) + "K"; colour = 0xffffff; }
            else { text = Math.trunc(count / 1000000) + "M"; colour = 0x00ff80; }
            drawText(px, font, text, colour);
        }
        const canvas = document.createElement("canvas"); canvas.width = ICON_W; canvas.height = ICON_H;
        const ctx = canvas.getContext("2d")!, img = ctx.createImageData(ICON_W, ICON_H), d = img.data;
        for (let i = 0; i < px.length; i++) {
            const p = px[i];
            if ((p & 0xffffff) === 0) continue;
            d[i * 4] = (p >> 16) & 255; d[i * 4 + 1] = (p >> 8) & 255; d[i * 4 + 2] = p & 255; d[i * 4 + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        return canvas;
    }

    /** Sprite pixels before the count text (cached; also the overlay layer of notes and lent items). */
    pixels(id: number, count: number, outline: number, shadow: number, big: boolean): Promise<{ px: Uint32Array; stackable: boolean } | null> {
        const key = `${id}|${count > 1 ? count : 1}|${outline}|${shadow}|${big ? 1 : 0}`;
        let p = this.base.get(key);
        if (!p) {
            p = this.build(id, count, outline, shadow, big);
            this.base.set(key, p);
            if (this.base.size > MAX_BASE) this.base.delete(this.base.keys().next().value!);
            p.catch(() => this.base.delete(key));
        }
        return p;
    }

    private async build(id: number, count: number, outline: number, shadow: number, big: boolean) {
        const def = await this.defs.itemForDraw(id, count);
        if (def.modelId < 0) return null;
        const raw = await this.defs.model(def.modelId);
        if (!raw) return null;
        let overlay: Promise<{ px: Uint32Array; stackable: boolean } | null> | null = null;
        if (def.overlay) {
            const o = def.overlay;
            overlay = o.big ? this.pixels(o.id, 10, 1, 0, true) : this.pixels(o.id, count, outline, shadow, false);
        }
        await slice();
        const native = await this.defs.nativeModel(def.modelId);
        if (!native) return null;
        const model = recolourNative(native, def);
        const { textures, materials } = await this.defs.softTextures(model);
        // oba.a: n9 = (big ? (int)(w * 1.5) : outline 2 ? (int)(w * 1.04) : w) << 2
        const zoom = (big ? Math.trunc(def.zoom * 1.5) : outline === 2 ? Math.trunc(def.zoom * 1.04) : def.zoom) << 2;
        const r = new SoftRaster623(ICON_W, ICON_H, palette623(iconGamma()));
        r.g = 16; r.b = 16; r.X = 512; r.W = 512; r.textures = textures;
        r.clear();
        drawItem623(r, model, { zoom, xan: def.xan, yan: def.yan, zan: def.zan, xoff: def.xoff, yoff: def.yoff, ambient: def.ambient, contrast: def.contrast, resizeX: def.resizeX, resizeY: def.resizeY, resizeZ: def.resizeZ },
            id => { const m = materials[id]; return m ? { usable: m.usable, opaque: m.opaque } : null; });
        const pixels = new Uint32Array(r.n.buffer);
        let px = pixels;
        if (outline >= 1) px = outlinePixels(px, 0xff000002);
        if (outline >= 2) px = outlinePixels(px, 0xffffffff);
        if (shadow !== 0) { px = px === pixels ? px.slice() : px; shadowPixels(px, (shadow | 0xff000000) >>> 0); }
        const o = overlay ? await overlay : null;
        if (o) for (let i = 0; i < px.length; i++) if (o.px[i] !== 0) px[i] = o.px[i];
        return { px, stackable: def.stackable };
    }
}
