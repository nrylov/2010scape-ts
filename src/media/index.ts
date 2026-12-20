/** Interface media services: item icons (36x32 sprites) and type-6 model widgets, wired to the interface painter. */
import { ActorModels } from "../render/actors/defs";
import { Animations } from "../render/actors/anim";
import type { SceneCache } from "../scene/region";
import type { InterfaceAssets } from "../ui/assets";
import type { ItemIconRenderer } from "../ui/itemIconsImpl";
import { ItemIcons } from "./itemSprite";
import { MediaDefs, type Files } from "./models";
import { PlayerHeads } from "./playerHeads";
import { WidgetModels } from "./widgetModels";

export interface MediaOptions {
    cache: Files & SceneCache;
    assets: InterfaceAssets;
    /** appearance block of a visible player; index < 0 is the local player */
    appearance(index: number): Uint8Array | undefined;
    localIndex(): number;
}

export function createMedia(o: MediaOptions) {
    const defs = new MediaDefs(o.cache);
    const actors = new ActorModels(o.cache);
    const anims = new Animations(o.cache);
    let repaint = () => {};
    const icons = new ItemIcons(defs, o.assets, () => repaint());
    const models = new WidgetModels({ defs, actors, anims, heads: new PlayerHeads(defs, actors, o.cache), appearance: o.appearance, localIndex: o.localIndex }, () => repaint());
    const items: ItemIconRenderer & { bind(cb: () => void): void } = {
        renderToCanvas: (id, count, opt) => icons.icon(id, count, opt.quantityMode, opt.outline ?? 0, opt.shadow ?? 0),
        bind(cb) { repaint = cb; },
    };
    return { items, models, icons, defs };
}
