/** Interface media services: item icons (36x32 sprites) and type-6 model widgets, wired to the interface painter. */
import { extractVarbit } from "../ui/config";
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
    /** interface runtime: live varps/varbits for multi-form NPC heads */
    runtime?: { varps: Map<number, number>; configs: { varbit(id: number): Promise<Parameters<typeof extractVarbit>[0]> } };
}

export function createMedia(o: MediaOptions) {
    const defs = new MediaDefs(o.cache);
    const actors = new ActorModels(o.cache);
    const anims = new Animations(o.cache);
    let repaint = () => {};
    const icons = new ItemIcons(defs, o.assets, () => repaint());
    const models = new WidgetModels({ defs, actors, anims, heads: new PlayerHeads(defs, actors, o.cache), appearance: o.appearance, localIndex: o.localIndex, vars: o.runtime && { varp: id => o.runtime!.varps.get(id) ?? 0, varbit: async id => { const d = await o.runtime!.configs.varbit(id); return extractVarbit(d, o.runtime!.varps.get(d.varp) ?? 0); } } }, () => repaint());
    const items: ItemIconRenderer & { bind(cb: () => void): void } = {
        renderToCanvas: (id, count, opt) => icons.icon(id, count, opt.quantityMode, opt.outline ?? 0, opt.shadow ?? 0),
        bind(cb) { repaint = cb; },
    };
    return { actors, items, models, icons, defs };
}
