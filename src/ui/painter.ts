/*
 * Canvas painter for the native 623 widget tree (rs623 UI). Draws what the cache defines: layers, rectangles,
 * lines, sprites, text (cache fonts) and, as far as already supported, item icons. Models are not drawn yet.
 * AGPL-3.0-only, same project as the runtime it paints.
 */
import { fontTokens, measureText, wrapText } from "./font";
import type { NativeFont } from "./assets";
import type { InterfaceAssets } from "./assets";
import type { SpriteFrame, SpriteSheet } from "./sprite";
import { drawOrder, type InterfaceState, type WidgetInstance } from "./state";
import type { ItemIconProvider } from "./itemIcons";
import type { WidgetModelRenderer, ModelDraw } from "./modelHost";
import type { MinimapIconRef, MinimapSnapshot, MinimapSource, MinimapTileRef } from "./minimapHost";
import { minimapToScreen } from "./minimapClick";
import { outlineFrame } from "./spriteOutline";
import type { WorldMap, WorldMapUi } from "../worldmap/WorldMap";
import { budget } from "../render/budget.ts";

export interface PaintHit { widget: WidgetInstance; x: number; y: number; w: number; h: number; clip: [number, number, number, number] }

/** Resolves a sprite to canvases once; returns undefined while loading. */
/** Skill guide (interface 499) component 0. */
const GUIDE_BACKDROP = 499 << 16;

class SpriteStore {
    private readonly sheets = new Map<number, SpriteSheet | null>();
    private readonly canvases = new Map<number, HTMLCanvasElement[]>();
    constructor(private readonly assets: InterfaceAssets, private readonly onLoaded: () => void) {}
    /**
     * The sparse js5 cache can fail a read (group still downloading, reference table not there yet). A failure must
     * never be final: retry with backoff and repaint when the sheet arrives (blank tab-stone icons otherwise).
     */
    private load(id: number, attempt: number) {
        this.sheets.set(id, null);
        this.assets.sprite(id).then(
            (s) => { this.sheets.set(id, s); this.onLoaded(); },
            (e) => {
                if (attempt === 0 || attempt % 10 === 0) console.warn("[rs623 ui] sprite", id, "attempt", attempt, String(e?.message ?? e));
                setTimeout(() => this.load(id, attempt + 1), Math.min(5000, 250 * (attempt + 1)));
            },
        );
    }
    get(id: number): { sheet: SpriteSheet; frames: HTMLCanvasElement[] } | undefined {
        const sheet = this.sheets.get(id);
        if (sheet === undefined) {
            this.load(id, 0);
            return undefined;
        }
        if (!sheet) return undefined;
        let frames = this.canvases.get(id);
        if (!frames) {
            frames = sheet.frames.map(toCanvas);
            this.canvases.set(id, frames);
        }
        return { sheet, frames };
    }
}
function toCanvas(f: SpriteFrame): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.width = Math.max(1, f.width); c.height = Math.max(1, f.height);
    const ctx = c.getContext("2d")!;
    const img = ctx.createImageData(c.width, c.height);
    const d = new Uint32Array(img.data.buffer);
    for (let i = 0; i < f.pixels.length; i++) {
        const p = f.pixels[i];
        // 0xAARRGGBB -> ABGR in little-endian ImageData
        d[i] = ((p >>> 24) << 24) | ((p & 0xff) << 16) | (p & 0xff00) | ((p >>> 16) & 0xff);
    }
    ctx.putImageData(img, 0, 0);
    return c;
}

class FontStore {
    private readonly fonts = new Map<number, NativeFont | null>();
    private readonly glyphs = new Map<string, HTMLCanvasElement>();
    constructor(private readonly assets: InterfaceAssets, private readonly onLoaded: () => void) {}
    get(id: number): NativeFont | undefined {
        const f = this.fonts.get(id);
        if (f === undefined) {
            this.load(id, 0);
            return undefined;
        }
        return f ?? undefined;
    }
    private load(id: number, attempt: number) {
        this.fonts.set(id, null);
        this.assets.font(id).then(
            (nf) => { this.fonts.set(id, nf); this.onLoaded(); },
            (e) => {
                if (attempt === 0 || attempt % 10 === 0) console.warn("[rs623 ui] font", id, "attempt", attempt, String(e?.message ?? e));
                setTimeout(() => this.load(id, attempt + 1), Math.min(5000, 250 * (attempt + 1)));
            },
        );
    }
    glyph(font: NativeFont, ch: number, rgb: number): HTMLCanvasElement | undefined {
        const frame = font.glyphs.frames[ch];
        if (!frame || !frame.width || !frame.height) return undefined;
        const key = font.id + ":" + ch + ":" + rgb;
        let c = this.glyphs.get(key);
        if (!c) {
            c = document.createElement("canvas"); c.width = frame.width; c.height = frame.height;
            const ctx = c.getContext("2d")!;
            const img = ctx.createImageData(c.width, c.height);
            const d = new Uint32Array(img.data.buffer);
            const abgr = (0xff << 24) | ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >>> 16) & 0xff);
            for (let i = 0; i < frame.pixels.length; i++) if (frame.pixels[i] >>> 24) d[i] = abgr >>> 0;
            ctx.putImageData(img, 0, 0);
            if (this.glyphs.size > budget.glyphCanvases) this.glyphs.clear(); // one canvas element each (mobile: 1500)
            this.glyphs.set(key, c);
        }
        return c;
    }
}

export interface PainterServices {
    assets: InterfaceAssets;
    state: InterfaceState;
    items?: ItemIconProvider;
    onAssetLoaded(): void;
    /** Widget type-6 model rendering (character/NPC heads, equipment doll, model components). */
    models?: WidgetModelRenderer;
    /** Live minimap data (content type 1338) and compass yaw (1339). */
    minimap?: MinimapSource;
    /** World map (content types 1400 view / 1401 overview), src/worldmap. */
    worldMap?: WorldMap;
    /** Interface group attached inside a component, if any. */
    attachment(widgetId: number): number | undefined;
}

/** Sprite group 'name_icons' (cache archive 8; chat/name icons referenced by <img=n>, as in the client's wfa.java). */
const NAME_ICONS_SPRITE = 1455;

const CONTENT_MINIMAP = 1338, CONTENT_COMPASS = 1339;
const YAW_TO_RAD = (2 * Math.PI) / 2048;

interface ModelEntry { key: string; draw?: ModelDraw; frame: number; cycles: number; lastNow: number; retryAt: number }

export class Painter {
    readonly sprites: SpriteStore;
    readonly fonts: FontStore;
    hits: PaintHit[] = [];
    /** Widgets painted even when the cache scripts hide them. Temporary stand-ins (e.g. the 2D title backdrop the original replaces with the 3D scene). */
    readonly forceVisible = new Set<number>();
    /** Set during a paint when something visible changes without server input (minimap, animated models). */
    animating = false;
    /** Set during a paint when a visible sprite, font or model was still loading (the host may hold that frame back). */
    loading = false;
    private readonly modelEntries = new WeakMap<WidgetInstance, ModelEntry>();
    private readonly images = new Map<string, HTMLImageElement | null>();
    private readonly maskScratch = document.createElement("canvas");
    constructor(private readonly s: PainterServices) {
        this.sprites = new SpriteStore(s.assets, s.onAssetLoaded);
        this.fonts = new FontStore(s.assets, s.onAssetLoaded);
    }

    /** Paint the whole tree rooted at the top interface. */
    paint(ctx: CanvasRenderingContext2D, width: number, height: number): void {
        this.s.state.flushLayout(); // a running script may have deferred its relayout
        ctx.clearRect(0, 0, width, height);
        this.hits = [];
        this.animating = false;
        this.loading = false;
        const st = this.s.state;
        if (st.top < 0) return;
        const byParent = this.indexChildren();
        this.paintGroup(ctx, st.top, 0, 0, width, height, byParent, [0, 0, width, height]);
    }

    private indexChildren(): Map<number, WidgetInstance[]> {
        const map = new Map<number, WidgetInstance[]>();
        for (const w of this.s.state.all()) {
            const p = w.parent;
            let list = map.get(p);
            if (!list) map.set(p, list = []);
            list.push(w);
        }
        for (const list of map.values()) list.sort((a, b) => drawOrder(a) - drawOrder(b));
        return map;
    }

    private paintGroup(ctx: CanvasRenderingContext2D, group: number, ox: number, oy: number, cw: number, ch: number, by: Map<number, WidgetInstance[]>, clip: [number, number, number, number]) {
        // roots of a group: widgets whose parent is -1 and belong to the group
        for (const w of by.get(-1) ?? []) {
            if (w.id >>> 16 !== group) continue;
            this.paintWidget(ctx, w, ox, oy, by, clip);
        }
    }

    private paintWidget(ctx: CanvasRenderingContext2D, w: WidgetInstance, ox: number, oy: number, by: Map<number, WidgetInstance[]>, clip: [number, number, number, number]) {
        if (!w.alive || (w.hidden && !this.forceVisible.has(w.id)) || this.s.state.presentation?.hidden(w)) return;
        // Skill guide backdrop 499:0 (filled 0x46341D, transparency 80): the reference client (59340, BrowserGuideBackdrop) does not
        // draw it; the parchment parent 499:30 and everything else of the guide stay.
        if (w.id === GUIDE_BACKDROP && w.childIndex === -1 && w.type === 3 && w.colour === 0x46341d) return;
        const x = ox + w.layout.x, y = oy + w.layout.y, ww = w.layout.width, hh = w.layout.height;
        // intersect clip
        const cx0 = Math.max(clip[0], x), cy0 = Math.max(clip[1], y);
        // Lines include both end points (a vertical caret has width 0), so their extent is one pixel larger.
        const lx = w.type === 9 ? 1 : 0;
        const cx1 = Math.min(clip[2], x + ww + lx), cy1 = Math.min(clip[3], y + hh + lx);
        const visible = cx1 > cx0 && cy1 > cy0;
        if (visible && w.type === 0 && this.s.worldMap && (w.contentType === 1400 || w.contentType === 1401)) {
            ctx.save(); ctx.beginPath(); ctx.rect(cx0, cy0, cx1 - cx0, cy1 - cy0); ctx.clip();
            this.paintWorldMap(ctx, w.contentType === 1401, x, y, ww, hh);
            ctx.restore();
        }
        if (visible && w.type !== 0) {
            ctx.save();
            // Type-6 models and type-4 text draw into the parent clip, not the widget bounds (a doll may overflow its component; ei.java
            // clips text/models to their own box only under the ::clipcomponents debug toggle cu.q, so tall quest titles overflow).
            if (w.type === 6 || w.type === 4) { ctx.beginPath(); ctx.rect(clip[0], clip[1], clip[2] - clip[0], clip[3] - clip[1]); ctx.clip(); }
            else { ctx.beginPath(); ctx.rect(cx0, cy0, cx1 - cx0, cy1 - cy0); ctx.clip(); }
            this.paintLeaf(ctx, w, x, y, ww, hh);
            ctx.restore();
        }
        if (visible) this.hits.push({ widget: w, x, y, w: ww, h: hh, clip: [cx0, cy0, cx1, cy1] });
        // Dynamic (cc_create) children carry their parent's id plus a child index: they come from `w.children`, never from the parent index
        // (indexing them there painted every one of them again inside each sibling, at the sibling's offset).
        const children: WidgetInstance[] = [...(w.childIndex >= 0 ? [] : (by.get(w.id) ?? []).filter((c) => c.childIndex < 0)), ...w.children.filter((c): c is WidgetInstance => !!c)];
        const attached = this.s.attachment(w.id);
        if (w.type === 0 || children.length || attached !== undefined) {
            const nclip: [number, number, number, number] = w.type === 0 ? [cx0, cy0, cx1, cy1] : clip;
            if (w.type === 0 && !visible) return;
            const cox = x - w.scrollX, coy = y - w.scrollY;
            for (const c of children) this.paintWidget(ctx, c, cox, coy, by, nclip);
            if (attached !== undefined) this.paintGroup(ctx, attached, cox, coy, ww, hh, by, nclip);
        }
    }

    private paintLeaf(ctx: CanvasRenderingContext2D, w: WidgetInstance, x: number, y: number, ww: number, hh: number) {
        const alpha = w.type === 5 || w.type === 3 || w.type === 4 || w.type === 9 ? (255 - (this.forceVisible.has(w.id) ? 0 : w.transparency & 255)) / 255 : 1;
        if (w.itemId >= 0 && w.type === 5 && this.s.items) {
            const icon = this.s.items.icon(w.itemId, w.itemCount, w.itemCountMode, w.outline, w.shadow);
            if (icon) { ctx.imageSmoothingEnabled = false; ctx.drawImage(icon, x + Math.trunc((ww - icon.width) / 2), y + Math.trunc((hh - icon.height) / 2)); }
            else this.loading = true;
            return;
        }
        if (w.type === 5 && (w.contentType === CONTENT_MINIMAP || w.contentType === CONTENT_COMPASS) && this.s.minimap) {
            if (w.contentType === CONTENT_MINIMAP) this.paintMinimap(ctx, w, x, y, ww, hh);
            else this.paintCompass(ctx, w, x, y, ww, hh);
            return;
        }
        switch (w.type) {
            case 3: {
                ctx.globalAlpha = alpha;
                ctx.fillStyle = rgb(w.colour);
                if (w.filled) ctx.fillRect(x, y, ww, hh);
                else { ctx.strokeStyle = rgb(w.colour); ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, ww - 1, hh - 1); }
                ctx.globalAlpha = 1; break;
            }
            case 9: {
                ctx.globalAlpha = alpha;
                if (w.lineWidth <= 1) {
                    // The original draws 1-pixel lines pixel-exactly (no anti-aliasing); canvas strokes on integer coordinates would
                    // blur into two half-covered columns, which made the 1-px text caret (137:56, 596:60 style widgets) nearly invisible.
                    ctx.fillStyle = rgb(w.colour);
                    let x0 = Math.round(x), y0 = w.lineDirection ? Math.round(y + hh) : Math.round(y), x1 = Math.round(x + ww), y1 = w.lineDirection ? Math.round(y) : Math.round(y + hh);
                    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
                    let err = dx + dy;
                    for (;;) { ctx.fillRect(x0, y0, 1, 1); if (x0 === x1 && y0 === y1) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } }
                    ctx.globalAlpha = 1; break;
                }
                ctx.strokeStyle = rgb(w.colour); ctx.lineWidth = Math.max(1, w.lineWidth);
                ctx.beginPath();
                if (w.lineDirection) { ctx.moveTo(x, y + hh); ctx.lineTo(x + ww, y); } else { ctx.moveTo(x, y); ctx.lineTo(x + ww, y + hh); }
                ctx.stroke(); ctx.globalAlpha = 1; break;
            }
            case 5: this.paintSprite(ctx, w, x, y, ww, hh, alpha); break;
            case 4: ctx.globalAlpha = 1; this.paintText(ctx, w, x, y, ww, hh); break;
            case 6: this.paintModel(ctx, w, x, y, ww, hh); break;
        }
    }

    private readonly outlinedSprites = new Map<string, { frame: SpriteFrame; canvas: HTMLCanvasElement }>();
    /** Sprite with the widget's outline/shadow baked in (n.a(r,boolean), see spriteOutline.ts); cached per sprite/outline/shadow. */
    private outlined(id: number, sheet: SpriteSheet, f: SpriteFrame, outline: number, shadow: number) {
        const key = `${id}:${outline}:${shadow}`;
        let e = this.outlinedSprites.get(key);
        if (!e) {
            const o = outlineFrame(f, sheet.width, sheet.height, outline, shadow);
            const canvas = document.createElement("canvas"); canvas.width = o.width; canvas.height = o.height;
            const c = canvas.getContext("2d")!, img = c.createImageData(o.width, o.height), d = img.data;
            for (let i = 0; i < o.pixels.length; i++) { const v = o.pixels[i]; d[i * 4] = (v >>> 16) & 255; d[i * 4 + 1] = (v >>> 8) & 255; d[i * 4 + 2] = v & 255; d[i * 4 + 3] = v >>> 24; }
            c.putImageData(img, 0, 0);
            e = { frame: { offsetX: o.offsetX, offsetY: o.offsetY, width: o.width, height: o.height, pixels: o.pixels }, canvas };
            this.outlinedSprites.set(key, e);
        }
        return e;
    }

    private paintSprite(ctx: CanvasRenderingContext2D, w: WidgetInstance, x: number, y: number, ww: number, hh: number, alpha: number) {
        if (w.sprite < 0 || this.s.state.presentation?.blankSprite?.(w)) return;
        const entry = this.sprites.get(w.sprite);
        if (!entry) { this.loading = true; return; }
        const { sheet, frames } = entry;
        let f = sheet.frames[0], fc = frames[0];
        if (!f || !fc) return;
        if ((w.outline > 0 || w.shadow !== 0) && !w.tiled) { const o = this.outlined(w.sprite, sheet, f, w.outline, w.shadow); f = o.frame; fc = o.canvas; }
        ctx.globalAlpha = alpha;
        ctx.imageSmoothingEnabled = false;
        if (w.tiled && !this.s.state.presentation?.stretch?.(w)) {
            ctx.save(); ctx.beginPath(); ctx.rect(x, y, ww, hh); ctx.clip();
            const fh = w.flipHorizontal, fv = w.flipVertical;
            for (let ty = y; ty < y + hh; ty += sheet.height) for (let tx = x; tx < x + ww; tx += sheet.width) {
                if (!fh && !fv) { ctx.drawImage(fc, tx + f.offsetX, ty + f.offsetY); continue; }
                // Each tile is mirrored inside its own sheet-sized cell (trimmed frames keep their padding on the opposite side).
                ctx.save();
                ctx.translate(tx + (fh ? sheet.width : 0), ty + (fv ? sheet.height : 0)); ctx.scale(fh ? -1 : 1, fv ? -1 : 1);
                ctx.drawImage(fc, f.offsetX, f.offsetY);
                ctx.restore();
            }
            ctx.restore();
        } else {
            const sx = sheet.width ? ww / sheet.width : 1, sy = sheet.height ? hh / sheet.height : 1;
            ctx.save();
            if (w.spriteAngle) {
                ctx.translate(x + ww / 2, y + hh / 2); ctx.rotate(w.spriteAngle * Math.PI / 1024); ctx.translate(-ww / 2, -hh / 2);
            } else ctx.translate(x, y);
            if (w.flipHorizontal) { ctx.translate(ww, 0); ctx.scale(-1, 1); }
            if (w.flipVertical) { ctx.translate(0, hh); ctx.scale(1, -1); }
            ctx.drawImage(fc, f.offsetX * sx, f.offsetY * sy, f.width * sx, f.height * sy);
            ctx.restore();
        }
        ctx.globalAlpha = 1;
    }

    /** Widget type 6: renders through the model host, anchored at the widget centre, clipped to the parent clip. */
    private paintModel(ctx: CanvasRenderingContext2D, w: WidgetInstance, x: number, y: number, ww: number, hh: number) {
        const host = this.s.models;
        if (!host) return;
        let e = this.modelEntries.get(w);
        if (!e) { e = { key: "", frame: 0, cycles: 0, lastNow: performance.now(), retryAt: 0 }; this.modelEntries.set(w, e); }
        const now = performance.now();
        if (w.contentType === 328) {
            // lt.a (ei.java draw pass, every widget with content type iw.d = 328): the local player's body, pitch 150, yaw swinging
            // 0x7FF & sin(cycle / 40) * 256, posed with the player's current sequence (equipment stats doll 667:14)
            w.modelType = 5; w.model = -1; w.modelAngleX = 150; w.modelAngleY = 0x7ff & Math.trunc(Math.sin(Math.floor(now / 20) / 40) * 256);
            const stand = host.localStand?.();
            if (stand !== undefined && w.animation !== stand) { w.animation = stand; w.animationFrame = 0; }
            this.animating = true;
        }
        // Animation: IfSetAnim / cc_setanim; the frame advances in 20 ms client cycles through the sequence's frame lengths.
        let animated = false;
        if (w.animation >= 0) {
            const lengths = host.frameLengths(w.animation);
            if (lengths?.length) {
                animated = true;
                e.cycles += Math.min(5, Math.floor((now - e.lastNow) / 20));
                e.lastNow += Math.floor((now - e.lastNow) / 20) * 20;
                let frame = w.animationFrame | 0;
                if (frame >= lengths.length) frame = 0;
                while (e.cycles >= Math.max(1, lengths[frame] || 1)) { e.cycles -= Math.max(1, lengths[frame] || 1); frame = (frame + 1) % lengths.length; }
                w.animationFrame = frame;
            }
        } else e.lastNow = now;
        const frame = animated ? w.animationFrame | 0 : 0;
        const key = [w.modelType, w.model, w.itemId, w.itemCount, w.modelAngleX, w.modelAngleY, w.modelAngleZ, w.modelZoom, w.modelOffsetX, w.modelOffsetY, w.projectionOffsetX, w.projectionOffsetY, w.modelFlags, w.animation, frame, ww, hh, host.revision?.() ?? 0].join(":");
        if (key !== e.key || (!e.draw && now >= e.retryAt)) {
            const draw = host.render(w, ww, hh, frame);
            e.key = key; e.draw = draw;
            if (!draw) e.retryAt = now + 300;
        }
        if (animated || !e.draw) this.animating = true; // keep repainting: animation frames / data still loading
        if (!e.draw && (w.model >= 0 || w.itemId >= 0) && !(w.modelFlags & 2)) this.loading = true; // empty / orthographic widgets never draw
        const d = e.draw;
        if (!d) return;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(d.canvas, x + (ww >> 1) - d.offsetX, y + (hh >> 1) - d.offsetY);
    }

    private image(url: string): HTMLImageElement | undefined {
        const known = this.images.get(url);
        if (known) return known.complete && known.naturalWidth ? known : undefined;
        if (known === null) return undefined;
        this.images.set(url, null);
        const img = new Image();
        img.onload = () => { this.images.set(url, img); this.s.onAssetLoaded(); };
        img.onerror = () => { setTimeout(() => this.images.delete(url), 2000); };
        img.src = url;
        return undefined;
    }

    /** Draws `content` into the mask sprite's silhouette (the original clips minimap/compass to the widget's sprite). */
    private withMask(ctx: CanvasRenderingContext2D, maskSprite: number, x: number, y: number, ww: number, hh: number, content: (c: CanvasRenderingContext2D, w: number, h: number) => void) {
        const entry = this.sprites.get(maskSprite);
        const f = entry?.sheet.frames[0], fc = entry?.frames[0];
        const mw = entry?.sheet.width ?? ww, mh = entry?.sheet.height ?? hh;
        const sc = this.maskScratch;
        if (sc.width !== mw || sc.height !== mh) { sc.width = mw; sc.height = mh; }
        const c = sc.getContext("2d")!;
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.globalCompositeOperation = "source-over";
        c.clearRect(0, 0, mw, mh);
        c.save(); content(c, mw, mh); c.restore();
        c.setTransform(1, 0, 0, 1, 0, 0);
        if (f && fc) { c.globalCompositeOperation = "destination-in"; c.imageSmoothingEnabled = false; c.drawImage(fc, f.offsetX, f.offsetY); c.globalCompositeOperation = "source-over"; }
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(sc, x + ((ww - mw) >> 1), y + ((hh - mh) >> 1));
    }

    private readonly maskRows = new Map<number, { x0: number; x1: number }[]>();
    /** client.java:1738: the pointer must lie inside the mask sprite's opaque extent on its row (widget-local pixel). */
    minimapMaskHit(w: WidgetInstance, ww: number, hh: number, lx: number, ly: number): boolean {
        const entry = this.sprites.get(w.sprite), f = entry?.sheet.frames[0], fc = entry?.frames[0] as HTMLCanvasElement | undefined;
        if (!entry || !f || !fc) return true;
        const mw = entry.sheet.width, mh = entry.sheet.height;
        let rows = this.maskRows.get(w.sprite);
        if (!rows) {
            rows = [];
            const d = fc.getContext("2d")?.getImageData(0, 0, fc.width, fc.height);
            for (let y = 0; y < mh; y++) {
                let x0 = -1, x1 = -1;
                const fy = y - f.offsetY;
                if (d && fy >= 0 && fy < fc.height) for (let x = 0; x < fc.width; x++) if (d.data[(fy * fc.width + x) * 4 + 3] > 0) { if (x0 < 0) x0 = x; x1 = x; }
                rows.push(x0 < 0 ? { x0: 1, x1: 0 } : { x0: x0 + f.offsetX, x1: x1 + f.offsetX });
            }
            this.maskRows.set(w.sprite, rows);
        }
        const mx = lx - ((ww - mw) >> 1), my = ly - ((hh - mh) >> 1);
        if (my < 0 || my >= mh) return false;
        const r = rows[my]; return mx >= r.x0 && mx <= r.x1;
    }

    private readonly tintScratch = document.createElement("canvas");
    /** g.a: a map-scene sprite sits on the loc's footprint (left edge, top row) of the north-up map texture; its padding is dropped (rn.a). */
    private paintMapScene(c: CanvasRenderingContext2D, i: MinimapIconRef, baseX: number, topY: number): boolean {
        const sc = i.scene!, fc = this.sprites.get(i.spriteId)?.frames[0];
        if (!fc) return false;
        const odd = (sc.rot & 1) === 1, w = sc.scaled ? 4 * sc.tilesW : odd ? fc.height : fc.width, h = sc.scaled ? 4 * sc.tilesH : odd ? fc.width : fc.height;
        c.save();
        c.imageSmoothingEnabled = sc.scaled;
        c.translate((i.x - baseX) * 4 + w / 2, (topY - i.y - sc.tilesH) * 4 + h / 2); c.rotate((sc.rot * Math.PI) / 2); if (sc.flipped) c.scale(1, -1);
        let img: CanvasImageSource = fc;
        if (sc.colour) {
            const t = this.tintScratch; t.width = fc.width; t.height = fc.height;
            const tc = t.getContext("2d")!; tc.globalCompositeOperation = "source-over"; tc.clearRect(0, 0, t.width, t.height);
            tc.drawImage(fc, 0, 0); tc.globalCompositeOperation = "source-in"; tc.fillStyle = "#" + sc.colour.toString(16).padStart(6, "0"); tc.fillRect(0, 0, t.width, t.height); img = t;
        }
        const dw = odd ? h : w, dh = odd ? w : h;
        c.drawImage(img, -dw / 2, -dh / 2, dw, dh);
        c.restore();
        return true;
    }

    private readonly mapTexture = document.createElement("canvas");
    private mapTextureOf: { sx: number; sy: number; tiles: (MinimapTileRef | undefined)[]; icons: unknown; whole: boolean } | undefined;
    /**
     * eu.a draws the loaded scene into ONE 512x512 texture (4 px per tile, map-scene sprites included) and rotates that. Here: the 3x3 map
     * squares around the player on one canvas, redrawn when a square, the icons or the centre square change. Rotating the squares one by one
     * left their antialiased edges as dark lines across the map.
     */
    private minimapTexture(snap: MinimapSnapshot): { canvas: HTMLCanvasElement; baseX: number; topY: number } {
        const sx = Math.floor(snap.worldX / 64) - 1, sy = Math.floor(snap.worldY / 64) - 1, baseX = sx * 64, topY = (sy + 3) * 64, had = this.mapTextureOf;
        const tiles = Array.from({ length: 9 }, (_, i) => snap.tiles.find(t => t.baseX === baseX + (i % 3) * 64 && t.baseY === (sy + ((i / 3) | 0)) * 64));
        if (had?.whole && had.sx === sx && had.sy === sy && had.icons === snap.icons && tiles.every((t, i) => t === had.tiles[i])) return { canvas: this.mapTexture, baseX, topY };
        const cv = this.mapTexture; cv.width = cv.height = 768; // also clears
        const c = cv.getContext("2d")!; c.fillStyle = "#000"; c.fillRect(0, 0, 768, 768);
        let whole = true;
        for (const t of tiles) if (t) { const img = t.canvas ?? this.image(t.url); if (img) c.drawImage(img, (t.baseX - baseX) * 4, (topY - t.baseY - t.size) * 4, t.size * 4, t.size * 4); else whole = false; }
        for (const i of snap.icons) if (i.scene && i.x > baseX - 16 && i.x < baseX + 192 && i.y > topY - 208 && i.y < topY && !this.paintMapScene(c, i, baseX, topY)) whole = false;
        this.mapTextureOf = { sx, sy, tiles, icons: snap.icons, whole };
        return { canvas: cv, baseX, topY };
    }

    private paintMinimap(ctx: CanvasRenderingContext2D, w: WidgetInstance, x: number, y: number, ww: number, hh: number) {
        this.animating = true;
        const snap = this.s.minimap!.snapshot();
        this.withMask(ctx, w.sprite, x, y, ww, hh, (c, mw, mh) => {
            c.fillStyle = "#000"; c.fillRect(0, 0, mw, mh);
            if (!snap || snap.blank) return;
            const cx = mw / 2, cy = mh / 2, Z = snap.zoom;
            c.save();
            c.translate(cx, cy);
            c.rotate(-snap.yaw * YAW_TO_RAD);
            c.imageSmoothingEnabled = true; // the original samples its minimap texture bilinearly
            // the player's position in whole minimap pixels (eu.a: jda.v.r / 128), so that the lines stay sharp while walking
            const map = this.minimapTexture(snap);
            c.drawImage(map.canvas, map.baseX * Z - Math.floor(snap.worldX * Z), Math.floor(snap.worldY * Z) - map.topY * Z, 192 * Z, 192 * Z);
            c.restore();
            // Upright sprites placed on rotated positions (function icons, dots).
            const place = (tx: number, ty: number) => {
                const p = minimapToScreen(snap.yaw, snap.worldX, snap.worldY, tx, ty);
                return { x: Math.floor(cx) + p.x, y: Math.floor(cy) + p.y };
            };
            const radius = Math.min(mw, mh) / 2 + 8;
            for (const i of snap.icons) {
                if (i.scene) continue;
                const p = place(i.x, i.y);
                if ((p.x - cx) ** 2 + (p.y - cy) ** 2 > radius * radius) continue;
                const s = this.sprites.get(i.spriteId);
                const f = s?.sheet.frames[0], fc = s?.frames[0];
                if (f && fc) c.drawImage(fc, Math.round(p.x - s!.sheet.width / 2 + f.offsetX), Math.round(p.y - s!.sheet.height / 2 + f.offsetY));
            }
            if (snap.path && snap.path.length > 1) { // plugin route (not an original element): a thin line from the player along the tiles
                c.save(); c.beginPath(); c.moveTo(cx, cy);
                for (const t of snap.path) { const p = place(t.x + 0.5, t.y + 0.5); c.lineTo(p.x, p.y); }
                c.strokeStyle = "rgba(0,255,255,0.85)"; c.lineWidth = 2; c.stroke(); c.restore();
            }
            const dots = this.sprites.get(300);
            for (const d of snap.dots) {
                const p = place(d.x, d.y);
                if ((p.x - cx) ** 2 + (p.y - cy) ** 2 > radius * radius) continue;
                const own = d.spriteId !== undefined, s = own ? this.sprites.get(d.spriteId!) : dots, k = own ? 0 : d.kind, f = s?.sheet.frames[k], fc = s?.frames[k];
                if (f && fc) c.drawImage(fc, Math.round(p.x - s!.sheet.width / 2 + f.offsetX), Math.round(p.y - s!.sheet.height / 2 + f.offsetY));
                else if (!own) { c.fillStyle = d.kind === 0 ? "#f00" : d.kind === 1 ? "#ff0" : "#fff"; c.fillRect(Math.round(p.x) - 1, Math.round(p.y) - 1, 2, 2); }
            }
            // eq.a: hint arrows blink (eba.t % 20 < 10); in the circle the marker sits on the point, else the edge arrow points at it
            if (snap.hints?.length && snap.hintSprites && Math.floor(performance.now() / 20) % 20 < 10) {
                const marker = this.sprites.get(snap.hintSprites.marker), edge = this.sprites.get(snap.hintSprites.edge), half = Math.min(ww / 2, hh / 2);
                for (const hint of snap.hints) {
                    const ux = (hint.x - snap.worldX) * 4, uy = (hint.y - snap.worldY) * 4, d2 = ux * ux + uy * uy;
                    if (d2 > hint.range2) continue;
                    const p = place(hint.x, hint.y);
                    if (half * half >= d2) {
                        const f = marker?.sheet.frames[hint.frame], fc = marker?.frames[hint.frame];
                        if (f && fc) c.drawImage(fc, Math.round(p.x - marker!.sheet.width / 2 + f.offsetX), Math.round(p.y - marker!.sheet.height / 2 + f.offsetY));
                        continue;
                    }
                    const f = edge?.sheet.frames[hint.frame], fc = edge?.frames[hint.frame]; if (!f || !fc) continue;
                    const angle = Math.atan2(p.x - cx, cy - p.y), r = half - 10; // clockwise from north, as d2 = atan2(n13, n14)
                    c.save(); c.translate(cx + r * Math.sin(angle), cy - r * Math.cos(angle)); c.rotate(angle);
                    c.drawImage(fc, -edge!.sheet.width / 2 + f.offsetX, -edge!.sheet.height / 2 + f.offsetY); c.restore();
                }
            }
            if (snap.flag) {
                const p = place(snap.flag.x + 0.5, snap.flag.y + 0.5), fl = this.sprites.get(1222), ff = fl?.sheet.frames[0], fcv = fl?.frames[0];
                if (ff && fcv) c.drawImage(fcv, Math.round(p.x - fl!.sheet.width / 2 + ff.offsetX), Math.round(p.y - fl!.sheet.height / 2 + ff.offsetY));
            }
            c.fillStyle = "#fff"; c.fillRect(Math.round(cx) - 1, Math.round(cy) - 1, 3, 3); // local player
        });
    }

    private wmCtx?: CanvasRenderingContext2D;
    private readonly wmGlyphs = new Map<string, HTMLCanvasElement>();
    /** One aliased glyph of the map label font (Helvetica bold, `size` px) in a solid colour. */
    private mapGlyph(size: number, ch: string, rgb: number): HTMLCanvasElement {
        const key = `${size}|${ch}|${rgb}`; let g = this.wmGlyphs.get(key); if (g) return g;
        if (this.wmGlyphs.size > 4000) this.wmGlyphs.clear();
        const w = Math.max(1, Math.ceil(this.worldMapUi().textWidth(size, ch)) + 2), h = Math.ceil(size * 1.4);
        g = document.createElement("canvas"); g.width = w; g.height = h;
        const c = g.getContext("2d", { willReadFrequently: true })!;
        c.font = `bold ${size}px Helvetica, Arial, sans-serif`; c.textBaseline = "top"; c.fillStyle = "#fff"; c.fillText(ch, 0, 0);
        const img = c.getImageData(0, 0, w, h), d = img.data, r = (rgb >> 16) & 255, gg = (rgb >> 8) & 255, b = rgb & 255;
        for (let i = 0; i < d.length; i += 4) { const on = d[i + 3] >= 110; d[i] = r; d[i + 1] = gg; d[i + 2] = b; d[i + 3] = on ? 255 : 0; }
        c.putImageData(img, 0, 0);
        this.wmGlyphs.set(key, g); return g;
    }
    private readonly wmFontWidths = new Map<string, number>();
    private wmUi?: WorldMapUi;
    /** Services the world map draws with: sprites, tinting, interface-font text and the client's Helvetica-bold map labels (kb.java). */
    private worldMapUi(): WorldMapUi {
        return this.wmUi ??= {
            sprites: () => this.sprites as unknown as ReturnType<WorldMapUi["sprites"]>,
            tint: (img, rgb) => { const t = this.tintScratch; t.width = img.width; t.height = img.height; const tc = t.getContext("2d")!; tc.globalCompositeOperation = "source-over"; tc.clearRect(0, 0, t.width, t.height); tc.drawImage(img, 0, 0); tc.globalCompositeOperation = "source-in"; tc.fillStyle = "#" + rgb.toString(16).padStart(6, "0"); tc.fillRect(0, 0, t.width, t.height); return t; },
            text: (fontId, s, x, y, rgb, centred) => {
                const font = this.fonts.get(fontId); if (!font || !this.wmCtx) { this.loading = true; return; }
                const wd = measureText(font.metrics, s, (n) => this.nameIconWidth(n));
                this.drawLine(this.wmCtx, font, s, centred ? x - Math.trunc(wd / 2) : x, y, { c: rgb, shadow: 0, base: rgb, under: -1, strike: -1 });
            },
            mapText: (size, s, x, y, rgb, shadow) => {
                const c = this.wmCtx; if (!c) return;
                // kb.java renders every glyph without anti-aliasing (white on black, any lit pixel kept), tinted when drawn, with a black
                // copy one pixel down-right as the shadow.
                let pen = x - Math.trunc(this.worldMapUi().textWidth(size, s) / 2);
                const rgbKey = rgb & 0xffffff;
                for (const ch of s) {
                    const g = this.mapGlyph(size, ch, rgbKey), sh = shadow ? this.mapGlyph(size, ch, 0) : undefined;
                    if (sh) c.drawImage(sh, pen + 1, y + 1);
                    c.drawImage(g, pen, y);
                    pen += this.worldMapUi().textWidth(size, ch);
                }
            },
            textWidth: (size, s) => {
                const c = this.wmCtx ?? this.maskScratch.getContext("2d")!;
                c.font = `bold ${size}px Helvetica, Arial, sans-serif`;
                let w = 0; for (const ch of s) { const k = size + ch; let v = this.wmFontWidths.get(k); if (v === undefined) { v = Math.round(c.measureText(ch).width); this.wmFontWidths.set(k, v); } w += v; }
                return w;
            },
            lineHeight: (size) => Math.round(size * 1.15) - 1,
            ascent: (size) => Math.round(size * 0.74), // kb.c(): ascent of the tallest lit glyph row
        };
    }
    private paintWorldMap(ctx: CanvasRenderingContext2D, overview: boolean, x: number, y: number, ww: number, hh: number) {
        const wm = this.s.worldMap!; this.wmCtx = ctx;
        if (overview) wm.paintOverview(ctx, x, y, ww, hh, this.worldMapUi()); else wm.paint(ctx, x, y, ww, hh, this.worldMapUi());
        if (wm.animating) this.animating = true;
    }

    private paintCompass(ctx: CanvasRenderingContext2D, w: WidgetInstance, x: number, y: number, ww: number, hh: number) {
        this.animating = true;
        const snap = this.s.minimap!.snapshot();
        const compass = this.sprites.get(169); // "compass" sprite, rotated by the camera yaw
        this.withMask(ctx, w.sprite, x, y, ww, hh, (c, mw, mh) => {
            const f = compass?.sheet.frames[0], fc = compass?.frames[0];
            if (!f || !fc || !compass) { c.fillStyle = "#000"; c.fillRect(0, 0, mw, mh); return; }
            c.imageSmoothingEnabled = false;
            c.translate(mw / 2, mh / 2);
            c.rotate(-(snap?.yaw ?? 0) * YAW_TO_RAD);
            c.drawImage(fc, -compass.sheet.width / 2 + f.offsetX, -compass.sheet.height / 2 + f.offsetY);
        });
    }

    private paintText(ctx: CanvasRenderingContext2D, w: WidgetInstance, x: number, y: number, ww: number, hh: number) {
        if (!w.text || w.font < 0) return;
        const font = this.fonts.get(w.font);
        if (!font) { this.loading = true; return; }
        const m = font.metrics;
        // Metrics as the original font object keeps them (la.java): `baseline` is `g` (the line step, and the distance from a
        // line's origin to its baseline), `ascent` is `d`, `descent` is `h`. Vertical placement is the original's formula for
        // the baseline of the first line; the glyphs are drawn relative to the baseline minus `g`.
        const lineHeight = w.lineHeight || m.baseline;
        const imgW = (n: number) => this.nameIconWidth(n);
        // la.java: the width wraps only when the box holds two lines (d + h + step <= height or 2 * step <= height); a one-line
        // box (quest/diary titles 275:2) keeps its text on one line and lets it overflow.
        const wraps = ww > 0 && (m.ascent + m.descent + lineHeight <= hh || lineHeight * 2 <= hh);
        const lines = wrapText(m, w.text, wraps ? ww : undefined, imgW);
        const n = lines.length;
        // Vertical placement exactly as the client's drawLines (la.java): 0 top, 1 centre, 2 bottom, 3 distribute the leftover
        // gap. Every mode places the first baseline relative to the font's ascent (`d`); the top mode is `y + d`.
        let mode = w.textAlignY, step = lineHeight, baseline: number;
        if (mode === 3 && n === 1) mode = 1;
        if (mode === 0) baseline = y + m.ascent;
        else if (mode === 1) baseline = y + Math.trunc((hh - m.ascent - m.descent - (n - 1) * step) / 2) + m.ascent;
        else if (mode === 2) baseline = y + hh - m.descent - (n - 1) * step;
        else {
            let gap = Math.trunc((hh - m.ascent - m.descent - (n - 1) * step) / (n + 1));
            if (gap < 0) gap = 0;
            baseline = y + m.ascent + gap; step += gap;
        }
        const color = { c: w.colour & 0xffffff, shadow: w.textShadow ? 0 : -1, base: w.colour & 0xffffff, under: -1, strike: -1 };
        for (let i = 0; i < n; i++) {
            const lw = measureText(m, lines[i], imgW);
            let lx = x;
            if (w.textAlignX === 1) lx = x + Math.trunc((ww - lw) / 2);
            else if (w.textAlignX === 2) lx = x + ww - lw;
            this.drawLine(ctx, font, lines[i], lx, baseline + i * step, color);
        }
    }

    private nameIconWidth(n: number): number {
        const icons = this.sprites.get(NAME_ICONS_SPRITE);
        return icons && n >= 0 && n < icons.sheet.frames.length ? icons.sheet.width : 0;
    }

    /** Draws one line (with <col>/<shad> tags) with the pen starting at x and the baseline at y. */
    drawLine(ctx: CanvasRenderingContext2D, font: NativeFont, text: string, x: number, baseline: number, state: { c: number; shadow: number; base: number; under?: number; strike?: number }) {
        const m = font.metrics;
        let pen = x, prev = -1;
        const lineTop = baseline - m.baseline;
        ctx.imageSmoothingEnabled = false;
        for (const t of fontTokens(text)) {
            if ("tag" in t) {
                const tag = t.tag;
                if (tag.startsWith("col=")) { const v = parseInt(tag.slice(4), 16); if (!Number.isNaN(v)) state.c = v & 0xffffff; }
                else if (tag === "/col") state.c = state.base;
                else if (tag.startsWith("shad=")) { const v = parseInt(tag.slice(5), 16); if (!Number.isNaN(v)) state.shadow = v & 0xffffff; }
                else if (tag === "/shad") state.shadow = -1;
                else if (tag.startsWith("u=")) { const v = parseInt(tag.slice(2), 16); if (!Number.isNaN(v)) state.under = v & 0xffffff; }
                else if (tag === "u") state.under = 0; // la.java: a bare <u> is black, not the text colour
                else if (tag === "/u") state.under = -1;
                else if (tag.startsWith("str=")) { const v = parseInt(tag.slice(4), 16); if (!Number.isNaN(v)) state.strike = v & 0xffffff; }
                else if (tag === "str") state.strike = 0x800000; // la.java: a bare <str> is maroon, not the text colour
                else if (tag === "/str") state.strike = -1;
                else if (tag.startsWith("img=")) {
                    // la.java: icon top = baseline - icon height; the pen advances by the sprite width
                    const n = Number(tag.slice(4)), icons = this.sprites.get(NAME_ICONS_SPRITE), f = icons?.sheet.frames[n];
                    if (icons && f) { const cv = icons.frames[n]; if (cv && f.width && f.height) ctx.drawImage(cv, pen + f.offsetX, baseline - icons.sheet.height + f.offsetY); pen += icons.sheet.width; prev = -1; }
                }
                continue;
            }
            const ch = t.character;
            if (prev !== -1 && m.kerning) pen += m.kerning[(prev << 8) | ch] ?? 0;
            const frame = font.glyphs.frames[ch];
            if (frame && frame.width && frame.height) {
                if (state.shadow >= 0) {
                    const g = this.fonts.glyph(font, ch, state.shadow);
                    if (g) ctx.drawImage(g, pen + frame.offsetX + 1, lineTop + frame.offsetY + 1);
                }
                const g = this.fonts.glyph(font, ch, state.c);
                if (g) ctx.drawImage(g, pen + frame.offsetX, lineTop + frame.offsetY);
            }
            // la.java: 1px lines across the advance, no shadow. From the line top (baseline - g): strikethrough
            // at trunc(0.7 * g), underline at g + 1. g is the metrics' `baseline`, not the `ascent` byte.
            const adv = m.advances[ch];
            if (state.under !== undefined && state.under >= 0) { ctx.fillStyle = rgb(state.under); ctx.fillRect(pen, baseline + 1, adv, 1); }
            if (state.strike !== undefined && state.strike >= 0) { ctx.fillStyle = rgb(state.strike); ctx.fillRect(pen, lineTop + Math.trunc(m.baseline * 0.7), adv, 1); }
            pen += adv;
            prev = ch;
        }
    }
}

function rgb(c: number): string { return "#" + (c & 0xffffff).toString(16).padStart(6, "0"); }
