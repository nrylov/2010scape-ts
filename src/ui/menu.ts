/*
 * The original revision-623 right-click menu: entry model, layout and drawing. Geometry and colours are read from
 * the decompiled client (menu build ir.a, skinned draw du.a, classic draw fg.a, mouse-over text eh.a): sprite-skinned
 * panel (CS2 5424: body 0x2B271C, hover bar 0x6F695D, text 0xC6B895 / 0xEEE5C6, sprites 2026-2030), "Choose Option"
 * header, one 16px row per entry (the entry added last is the top row and the left-click default, "Cancel" is always
 * the bottom row), b12_full text without shadow, and the "<top entry> / N more options" text at the top-left of the game view.
 * AGPL-3.0-only (same project as the runtime).
 */
import { fontTokens, measureText } from "./font";
import type { NativeFont } from "./assets";
import { Action } from "../menu/actions";
import { MAX_ENTRIES, cancelEntry, defaultEntry, entryText, finalizeMenu, type MenuEntry } from "../menu/model";

export const MENU_FONT = 496; // b12_full (idx13/idx8 ids 494 p11, 495 p12, 496 b12, 497 q8)
const BORDER = 0x5d5447;

/** Menu action codes (client uba.a); the unified entry model lives in src/menu. Cancel is 1003 (nr.b:124). */
export const MenuOp = { UseOnWidget: Action.UseOnWidget, Continue: Action.Continue, Use: Action.Use, IfOp: Action.IfOp, IfOpLow: Action.IfOpLow, Cancel: Action.Cancel, External: Action.External } as const;

export type { MenuEntry };
export const textOf = entryText;

/** Visible width of a tagged string in the menu font. */
export function menuTextWidth(font: NativeFont, text: string): number {
    return measureText(font.metrics, text, () => 13);
}

export class Rs623Menu {
    /** Bottom -> top; entry 0 is Cancel. */
    entries: MenuEntry[] = [];
    open = false;
    x = 0; y = 0; w = 0; h = 0;
    skinned = true;
    /** hba.b: cursor of entries added with -1 (the selected target's own cursor while target mode is active), oca.a:10. */
    defaultCursor = -1;
    /** Pointer-held row index at open time is unused; highlight follows the pointer. */
    reset() { this.entries = []; this.add(cancelEntry()); }
    /** oca.a: refused at 500 entries. */
    add(e: MenuEntry) { if (this.entries.length < MAX_ENTRIES) this.entries.push(e.cursor === -1 && this.defaultCursor !== -1 ? { ...e, cursor: this.defaultCursor } : e); }
    /** vd.h:94-112: the final reorder, once per cycle after every builder ran. Idempotent. */
    finalize() { this.entries = finalizeMenu(this.entries); }
    get count() { return this.entries.length; }
    /** The default (left-click) entry: the one added last. */
    get top(): MenuEntry | undefined { return defaultEntry(this.entries); }

    /** Layout like ir.a: centred on the click, clamped into the frame (R21-R23). The skinned style (script 51) is the RuneScape default. */
    openAt(clickX: number, clickY: number, font: NativeFont, frameW: number, frameH: number, skinned = true) {
        let w = menuTextWidth(font, "Choose Option");
        for (const e of this.entries) w = Math.max(w, menuTextWidth(font, textOf(e)) + (e.otherPlane ? OTHER_LEVEL_W + 4 : 0));
        w += 8;
        const fitH = 16 * this.entries.length + 21; // the clamp uses 16n+21 although the drawn height is larger (ir.a:61-74)
        let x = clickX - (w >> 1);
        if (x + w > frameW) x = frameW - w;
        if (x < 0) x = 0;
        let y = clickY;
        if (y + fitH > frameH) y = frameH - fitH;
        if (y < 0) y = 0;
        this.x = x; this.y = y; this.w = w; this.skinned = skinned; this.h = (skinned ? 26 : 22) + this.entries.length * 16;
        this.open = true;
    }
    close() { this.open = false; }

    /** Baseline of `entries[i]` (i = 0 is the bottom row). Skinned rows start 2px lower than classic ones (du.a vs fg.a). */
    baseline(i: number): number { return this.y + (this.skinned ? 33 : 31) + 16 * (this.entries.length - 1 - i); }

    /** Row index in `entries` under the pointer (R25: skinned band (b-13, b+4), classic (b-13, b+3)), or -1. */
    rowAt(px: number, py: number): number {
        if (!this.open || px <= this.x || px >= this.x + this.w) return -1;
        const n = this.entries.length, below = this.skinned ? 4 : 3;
        for (let i = 0; i < n; i++) {
            const base = this.baseline(i);
            if (py > base - 13 && py < base + below) return i;
        }
        return -1;
    }
    /** R15: the original closes the menu once the pointer is more than 10px outside it. */
    outside(px: number, py: number): boolean {
        return px < this.x - 10 || px > this.x + this.w + 10 || py < this.y - 10 || py > this.y + this.h + 10;
    }

    /**
     * Draws the menu. Skinned style (du.a:228-353) when `skin` is given (sprites 2026-2030, colours from CS2 5424), else the
     * classic outline style (fg.a:119-184). No text shadow in either (R20).
     */
    draw(ctx: CanvasRenderingContext2D, font: NativeFont, drawLine: Rs623LineDrawer, px: number, py: number, skin?: MenuSkin) {
        const { x, y, w } = this;
        const n = this.entries.length;
        const hover = this.rowAt(px, py);
        const hot = (i: number) => i === hover && this.entries[i].selectable;
        ctx.imageSmoothingEnabled = false;
        if (!this.skinned || !skin) {
            ctx.fillStyle = hex(BORDER);
            ctx.fillRect(x, y, w, this.h);
            ctx.fillStyle = "#000";
            ctx.fillRect(x + 1, y + 1, w - 2, 16);
            ctx.strokeStyle = "#000"; ctx.lineWidth = 1;
            ctx.strokeRect(x + 1.5, y + 18.5, w - 3, this.h - 20);
            drawLine(ctx, font, "Choose Option", x + 3, y + 14, { c: BORDER, shadow: -1, base: BORDER });
            for (let i = 0; i < n; i++) {
                const c = hot(i) ? 0xffff00 : 0xffffff;
                drawLine(ctx, font, textOf(this.entries[i]), x + 3, this.baseline(i), { c, shadow: -1, base: c });
            }
            return;
        }
        const v = skin.values;
        const body = v[0] & 0xffffff, bar = v[2] & 0xffffff, text = v[9] & 0xffffff, textHot = v[10] & 0xffffff;
        const s = (i: number) => skin.sprite(v[i]);
        const hTile = s(4), hCap = s(5), bTile = s(6), sTile = s(7), corner = s(8);
        const hh = this.h - 3;
        // 1. header
        if (hTile && hCap) {
            const cw = hCap.sheet.frames[0].width;
            const tw = hTile.sheet.frames[0].width;
            const count = Math.trunc((w - 2 * cw) / tw);
            for (let i = 0; i < count; i++) put(ctx, hTile, x + cw + i * tw, y, false);
            put(ctx, hCap, x, y, false);
            put(ctx, hCap, x + w - cw, y, true);
        } else { ctx.fillStyle = hex(body); ctx.fillRect(x, y, w, 20); }
        // 2. title, 3. body
        drawLine(ctx, font, "Choose Option", x + 3, y + 14, { c: text, shadow: -1, base: text });
        ctx.fillStyle = hex(body); ctx.fillRect(x, y + 20, w, hh - 20);
        // 4. hover bar
        if (hover >= 0 && hot(hover)) { ctx.fillStyle = hex(bar); ctx.fillRect(x, this.baseline(hover) - 12, w, 16); }
        // 5. frame
        if (bTile && sTile && corner) {
            const cwid = corner.sheet.frames[0].width, chei = corner.sheet.frames[0].height;
            const bw = bTile.sheet.frames[0].width, bh = bTile.sheet.frames[0].height;
            const sw = sTile.sheet.frames[0].width, sh = sTile.sheet.frames[0].height;
            const bc = Math.trunc((w - 2 * cwid) / bw);
            for (let i = 0; i < bc; i++) put(ctx, bTile, x + cwid + i * bw, y + hh - bh, false);
            const sc = Math.trunc((hh - 20 - chei) / sh);
            for (let i = 0; i < sc; i++) { put(ctx, sTile, x, y + 20 + i * sh, false); put(ctx, sTile, x + w - sw, y + 20 + i * sh, true); }
            put(ctx, corner, x, y + hh - chei, false);
            put(ctx, corner, x + w - cwid, y + hh - chei, true);
        }
        // 6. rows
        for (let i = 0; i < n; i++) {
            const e = this.entries[i], b = this.baseline(i), c = hot(i) ? textHot : text;
            const t = textOf(e);
            drawLine(ctx, font, t, x + 3, b, { c, shadow: -1, base: c });
            if (e.otherPlane) { const ol = skin.otherLevel?.(); if (ol) put(ctx, ol, x + 5 + menuTextWidth(font, t), b - 12, false); }
        }
    }
}

/** Sprites and colours the skinned menu needs (CS2 5424 arguments: body, _, bar, _, 2026, 2027, 2029, 2028, 2030, text, hot text). */
export interface SpriteRef { sheet: { width: number; height: number; frames: { width: number; height: number; offsetX: number; offsetY: number }[] }; frames: HTMLCanvasElement[] }
export interface MenuSkin { values: readonly number[]; sprite(id: number): SpriteRef | undefined; otherLevel?(): SpriteRef | undefined }
export const DEFAULT_SKIN_VALUES: readonly number[] = [0x2b271c, 0, 0x6f695d, 0, 2026, 2027, 2029, 2028, 2030, 0xc6b895, 0xeee5c6];
const OTHER_LEVEL_W = 0; // the other-plane marker never appears in game=0 (R43), so no width is reserved

function hex(c: number): string { return "#" + (c & 0xffffff).toString(16).padStart(6, "0"); }
/** Draws frame 0 of a sprite at (x, y); `mirror` flips it horizontally (pga.c). */
function put(ctx: CanvasRenderingContext2D, s: SpriteRef, x: number, y: number, mirror: boolean) {
    const f = s.sheet.frames[0], cv = s.frames[0];
    if (!cv || !f.width || !f.height) return;
    if (!mirror) { ctx.drawImage(cv, x + f.offsetX, y + f.offsetY); return; }
    ctx.save(); ctx.translate(x + f.width + f.offsetX, y + f.offsetY); ctx.scale(-1, 1); ctx.drawImage(cv, 0, 0); ctx.restore();
}

export type Rs623LineDrawer = (ctx: CanvasRenderingContext2D, font: NativeFont, text: string, x: number, baseline: number, state: { c: number; shadow: number; base: number }) => void;

/** "<top option> <target> / N more options" (eh.a). `more` = entries - 2. */
export function mouseOverText(menu: Rs623Menu): string | undefined {
    const top = menu.top; if (!top) return undefined;
    let text = textOf(top);
    if (menu.count > 2) text += `<col=ffffff> / ${menu.count - 2} more options`;
    return text;
}
export { fontTokens };
