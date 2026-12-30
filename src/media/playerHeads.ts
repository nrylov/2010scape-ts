/*
 * Player chat-head models (client jaa.java head variant): identity-kit head models (kit opcodes 60-69) and worn items' head
 * models (item opcodes 90-93) of the 12 appearance slots, recoloured with the appearance colour indices.
 */
import type { DecodedModel } from "../scene/model";
import { parseAppearance, type ActorModels } from "../render/actors/defs";
import { PLAYER_623_RECOLOR_FROM, PLAYER_623_RECOLOR_TO } from "../render/actors/designColors";
import { Reader } from "../ui/binary";
import { adjustModel, mergeParts, type MediaDefs } from "./models";

interface Kit { head: number[]; recolorFrom: number[]; recolorTo: number[]; retextureFrom: number[]; retextureTo: number[] }

export class PlayerHeads {
    private readonly kits = new Map<number, Promise<Kit>>();
    constructor(private readonly defs: MediaDefs, private readonly actors: ActorModels, private readonly files: { files(a: number, g: number): Promise<Map<number, Uint8Array>> }) {}

    private kit(id: number): Promise<Kit> {
        let k = this.kits.get(id);
        if (!k) {
            k = this.files.files(2, 3).then(g => {
                const b = g.get(id); const out: Kit = { head: [], recolorFrom: [], recolorTo: [], retextureFrom: [], retextureTo: [] };
                if (!b) return out;
                const r = new Reader(b);
                for (;;) {
                    const op = r.u8(); if (op === 0) return out;
                    if (op === 1) r.u8(); else if (op === 2) r.take(r.u8() * 2); else if (op === 3) { /* flag */ }
                    else if (op === 40 || op === 41) { const n = r.u8(); const f = op === 40 ? out.recolorFrom : out.retextureFrom, t = op === 40 ? out.recolorTo : out.retextureTo; for (let i = 0; i < n; i++) { f.push(r.u16()); t.push(r.u16()); } }
                    else if (op >= 60 && op < 70) { const v = r.u16(); if (v !== 0xffff) out.head.push(v); }
                    else throw new Error(`kit opcode ${op}`);
                }
            });
            this.kits.set(id, k); k.catch(() => this.kits.delete(id));
        }
        return k;
    }

    async head(appearance: Uint8Array): Promise<DecodedModel | null> {
        const p = parseAppearance(appearance);
        if (p.npcId !== undefined) {
            const n = await this.defs.npcHead(p.npcId);
            const parts: DecodedModel[] = [];
            for (const id of n?.headModels ?? []) { const m = id >= 0 ? await this.defs.model(id) : null; if (m) parts.push(adjustModel(m, { recolorFrom: n!.recolorFrom, recolorTo: n!.recolorTo, retextureFrom: n!.retextureFrom, retextureTo: n!.retextureTo })); }
            return parts.length ? mergeParts(parts) : null;
        }
        // all slots and their head models at once (one cache round trip each); slot order is kept
        const slots = await Promise.all(p.slots.slice(0, 12).map(async (v, slot): Promise<DecodedModel[]> => {
            if (v >= 256 && v < 0x8000) {
                const kit = await this.kit(v - 256);
                return (await Promise.all(kit.head.map(id => this.defs.model(id)))).flatMap(m => m ? [adjustModel(m, kit)] : []);
            }
            if (v < 0x8000) return [];
            const index = p.wearableIndices?.[slot] ?? -1;
            const itemId = index >= 0 ? await (this.actors as unknown as { wearableId(i: number): Promise<number> }).wearableId(index) : v - 0x8000;
            let item = await this.defs.item(itemId);
            if (item.lendTemplate !== -1 && item.lendId !== -1) item = await this.defs.item(item.lendId);
            return (await Promise.all((p.gender ? item.femaleHead : item.maleHead).map(id => this.defs.model(id)))).flatMap(m => m ? [adjustModel(m, item)] : []);
        }));
        const parts = slots.flat();
        if (!parts.length) return null;
        const merged = mergeParts(parts);
        merged.headgearFaces = slots[0]?.reduce((n, m) => n + m.a.length, 0) ?? 0; // slot 0 (hat) is merged first
        for (let c = 0; c < 5; c++) {
            const idx = p.colours[c] ?? 0;
            for (let set = 0; set < PLAYER_623_RECOLOR_FROM.length; set++) {
                const palette = PLAYER_623_RECOLOR_TO[set][c];
                if (idx >= 0 && idx < palette.length) { const from = PLAYER_623_RECOLOR_FROM[set][c] & 0xffff, to = palette[idx] & 0xffff; for (let i = 0; i < merged.colors.length; i++) if (merged.colors[i] === from) merged.colors[i] = to; }
            }
        }
        return merged;
    }
}
