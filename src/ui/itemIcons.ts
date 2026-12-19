/** Supplies pre-rendered inventory icons (model-derived) to the painter; undefined while not available. */
export interface ItemIconProvider {
    icon(itemId: number, count: number, countMode: number): HTMLCanvasElement | undefined;
}
