import type { ItemIconProvider } from "./itemIcons";

/** Item icons for interface item components, produced by the media layer (src/media/itemSprite.ts, 623 item sprite builder). */
export interface ItemIconRenderer { bind?(invalidate: () => void): void; renderToCanvas(itemId: number, count: number, o: { quantityMode: number; outline?: number; shadow?: number }): HTMLCanvasElement | undefined }

export class Rs623ItemIcons implements ItemIconProvider {
    private bound?: ItemIconRenderer;
    constructor(private readonly renderer: () => ItemIconRenderer | undefined, private readonly invalidate: () => void) {}
    icon(itemId: number, count: number, countMode: number, outline = 0, shadow = 0): HTMLCanvasElement | undefined {
        const r = this.renderer();
        if (!r) return undefined;
        if (this.bound !== r) { this.bound = r; r.bind?.(this.invalidate); }
        try { return r.renderToCanvas(itemId, count, { quantityMode: countMode, outline, shadow }); } catch { return undefined; }
    }
}
