/** Supplies pre-rendered inventory icons (model-derived, 36x32 with count text) to the painter; undefined while not available. */
export interface ItemIconProvider {
    icon(itemId: number, count: number, countMode: number, outline?: number, shadow?: number): HTMLCanvasElement | undefined;
}
