/*
 * The original revision-623 right-click menu: entry model, layout and drawing. Geometry and colours are read from
 * the decompiled client (menu build ir.a, software draw fg.a, mouse-over text eh.a): a 0x5d5447 outline, a 16px
 * black "Choose Option" header, a black body with one 16px row per entry (the entry added last is the top row and
 * the left-click default, "Cancel" is always the bottom row), b12_full text with shadow, white / yellow when the
 * pointer is over the row, and the "<top entry> / N more options" text at the top-left of the game view.
 * AGPL-3.0-only (same project as the runtime).
 */
import { fontTokens, measureText } from "./font";
import type { NativeFont } from "./assets";
import type { WidgetInstance } from "./state";

export const MENU_FONT = 496; // b12_full (idx13/idx8 ids 494 p11, 495 p12, 496 b12, 497 q8)
const BORDER = 0x5d5447;

/** Menu opcodes (client uba.a): widget ops 1-5 = 59, ops 6-10 = 1007, continue = 11, widget "use" = 19, use-on-widget = 3, cancel = 1006. */
export const MenuOp = { UseOnWidget: 3, Continue: 11, Use: 19, IfOp: 59, IfOpLow: 1007, Cancel: 1006, External: 5000 } as const;

export interface MenuEntry {
    option: string;
    target: string;
    opcode: number;
    /** Op number (1-10) for widget ops. */
    identifier: number;
    hash: number;
    slot: number;
    item: number;
    widget?: WidgetInstance;
    /** Entries that come from outside the widget tree (the 3D scene): invoked directly. */
    run?: () => void;
}

export const textOf = (e: MenuEntry) => (e.target ? `${e.option} ${e.target}` : e.option);

/** Visible width of a tagged string in the menu font. */
export function menuTextWidth(font: NativeFont, text: string): number {
    return measureText(font.metrics, text, () => 13);
}

export class Rs623Menu {
    /** Bottom -> top; entry 0 is Cancel. */
    entries: MenuEntry[] = [];
    open = false;
    x = 0; y = 0; w = 0; h = 0;
    /** Pointer-held row index at open time is unused; highlight follows the pointer. */
    reset() { this.entries = [{ option: "Cancel", target: "", opcode: MenuOp.Cancel, identifier: 0, hash: 0, slot: 0, item: -1 }]; }
    add(e: MenuEntry) { this.entries.push(e); }
    get count() { return this.entries.length; }
    /** The default (left-click) entry: the one added last. */
    get top(): MenuEntry | undefined { return this.entries.length > 1 ? this.entries[this.entries.length - 1] : undefined; }

    /** Layout like ir.a: centred on the click, clamped into the frame. */
    openAt(clickX: number, clickY: number, font: NativeFont, frameW: number, frameH: number, hd = false) {
        let w = menuTextWidth(font, "Choose Option");
        for (const e of this.entries) w = Math.max(w, menuTextWidth(font, textOf(e)));
        w += 8;
        const fitH = 16 * this.entries.length + 21;
        let x = clickX - (w >> 1);
        if (x + w > frameW) x = frameW - w;
        if (x < 0) x = 0;
        let y = clickY;
        if (frameH < fitH + y) y = frameH - fitH;
        if (y < 0) y = 0;
        this.x = x; this.y = y; this.w = w; this.h = (hd ? 26 : 22) + this.entries.length * 16;
        this.open = true;
    }
    close() { this.open = false; }

    /** Row index in `entries` under the pointer (rows are listed top-down on screen), or -1. */
    rowAt(px: number, py: number): number {
        if (!this.open || px <= this.x || px >= this.x + this.w) return -1;
        const n = this.entries.length;
        for (let i = 0; i < n; i++) {
            const base = 16 * (n - 1 - i) + 31 + this.y; // baseline of entries[i]
            if (py > base - 13 && py < base + 3) return i;
        }
        return -1;
    }
    /** The original closes the menu once the pointer is more than 10px outside it. */
    outside(px: number, py: number): boolean {
        return px < this.x - 10 || px > this.x + this.w + 10 || py < this.y - 10 || py > this.y + this.h + 10;
    }

    draw(ctx: CanvasRenderingContext2D, font: NativeFont, drawLine: Rs623LineDrawer, px: number, py: number) {
        const { x, y, w, h } = this;
        ctx.fillStyle = "#" + BORDER.toString(16).padStart(6, "0");
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = "#000";
        ctx.fillRect(x + 1, y + 1, w - 2, 16);
        ctx.fillRect(x + 1, y + 18, w - 2, h - 19);
        drawLine(ctx, font, "Choose Option", x + 3, y + 14, { c: BORDER, shadow: -1, base: BORDER });
        const hover = this.rowAt(px, py);
        const n = this.entries.length;
        for (let i = 0; i < n; i++) {
            const base = 16 * (n - 1 - i) + 31 + y;
            const colour = i === hover ? 0xffff00 : 0xffffff;
            drawLine(ctx, font, textOf(this.entries[i]), x + 3, base, { c: colour, shadow: 0, base: colour });
        }
    }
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
