import type { WidgetInstance } from "./state";
/*
 * Widget type-6 model rendering for the rs623 painter. Reuses the tsps software model rasteriser
 * (Model2DRenderer, the same pipeline as the item icons: 623 models, cache lighting ambient 64 / contrast 768,
 * light (-50,-10,-50)) and composites into the Canvas2D frame. The projection follows the original widget
 * draw: sin/cos of the X angle * zoom give the camera offsets, the model is anchored at the widget centre.
 * AGPL-3.0-only (same project as the runtime it paints).
 */

export interface ModelDraw { canvas: HTMLCanvasElement; offsetX: number; offsetY: number }

/** Renders a model widget into a canvas anchored at the widget centre; undefined while data is loading. */
export interface WidgetModelRenderer {
    render(w: WidgetInstance, width: number, height: number, frame: number): ModelDraw | undefined;
    /** Sequence frame lengths in client cycles (20 ms), for ticking animated widgets. */
    frameLengths(animation: number): number[] | undefined;
    /** Changes when model data finishes loading or a player appearance used by a widget changes (part of the painter's cache key). */
    revision?(): number;
    /** Stand sequence of the local player (content-type 328 widgets), undefined while unknown. */
    localStand?(): number | undefined;
}

/** A host for a renderer that is created later (the game view's media services). Every method must be forwarded: a missing
 *  `localStand` left the content-type 328 doll in its unposed rest model. */
export function lazyModels(get: () => WidgetModelRenderer | undefined): Required<WidgetModelRenderer> {
    return {
        render: (w, width, height, frame) => get()?.render(w, width, height, frame),
        frameLengths: animation => get()?.frameLengths(animation),
        revision: () => get()?.revision?.() ?? 0,
        localStand: () => get()?.localStand?.(),
    };
}
