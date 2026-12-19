/** Item icons for interface item components, rendered by tsps's software ItemIconRenderer (623 object models). */
export interface ItemIconRenderer { renderToCanvas(itemId: number, count: number, o: { quantityMode: number }): HTMLCanvasElement | undefined }
import type { ItemIconProvider } from "./itemIcons";

export class Rs623ItemIcons implements ItemIconProvider {
    private retry = 0;
    constructor(private readonly renderer: () => ItemIconRenderer | undefined, private readonly invalidate: () => void) {}
    icon(itemId: number, count: number, countMode: number): HTMLCanvasElement | undefined {
        const r = this.renderer();
        if (r) {
            try {
                const canvas = r.renderToCanvas(itemId, count, { quantityMode: countMode });
                if (canvas) return canvas;
            } catch { /* model group may still be downloading */ }
        }
        if (!this.retry) this.retry = window.setTimeout(() => { this.retry = 0; this.invalidate(); }, 400);
        return undefined;
    }
}
