/*
 * Model and definition access for interface media: cache index 7 models, item definitions (index 19) with the client's
 * note / lend template merge (oba.java), NPC chat-head models (index 18, opcode 60).
 */
import { decodeModel, type DecodedModel } from "../scene/model";
import { decodeItemDefinition, type ItemDefinition } from "../ui/items";
import { Reader } from "../ui/binary";
import { MediaTextures, type GlTexture, type SoftMaterial } from "./textures";
import type { MaterialTable } from "../scene/materials";
import { decodeNativeModel, type NativeModel } from "./item623";
import type { SoftTexture } from "./soft623";

export interface Files { files(archive: number, group: number): Promise<Map<number, Uint8Array>>; }

/** Item definition after the client's note/lend merge and count-variant selection, ready to draw. */
export interface ItemDrawDefinition {
    id: number; stackable: boolean; members: boolean;
    modelId: number;
    zoom: number; xan: number; yan: number; zan: number; xoff: number; yoff: number;
    ambient: number; contrast: number;
    resizeX: number; resizeY: number; resizeZ: number;
    recolorFrom: number[]; recolorTo: number[]; retextureFrom: number[]; retextureTo: number[];
    /** note: the real item drawn small over the paper (oba.T); lend: the real item drawn over the template (oba.u) */
    overlay: { id: number; big: boolean; countMode: number; keepOutline: boolean } | null;
}

export class MediaDefs {
    private readonly items = new Map<number, Promise<ItemDefinition>>();
    private readonly models = new Map<number, Promise<DecodedModel | null>>();
    private readonly npcs = new Map<number, Promise<NpcHeadDefinition | null>>();
    constructor(private readonly cache: Files) { this.textures = new MediaTextures(cache); }

    item(id: number): Promise<ItemDefinition> {
        let v = this.items.get(id);
        if (!v) {
            v = this.cache.files(19, id >>> 8).then(g => { const b = g.get(id & 255); if (!b) throw new Error(`Item ${id} is missing`); return decodeItemDefinition(id, b); });
            if (this.items.size > 4096) this.items.delete(this.items.keys().next().value!);
            this.items.set(id, v);
            v.catch(() => this.items.delete(id));
        }
        return v;
    }

    /** Raw model (index 7, file 0), cached; null when the group is unavailable. Not recoloured. */
    model(id: number): Promise<DecodedModel | null> {
        let v = this.models.get(id);
        if (!v) {
            v = this.cache.files(7, id).then(g => { const b = g.get(0); return b ? decodeModel(b) : null; });
            if (this.models.size > 512) this.models.delete(this.models.keys().next().value!);
            this.models.set(id, v);
            v.catch(() => this.models.delete(id));
        }
        return v;
    }

    /** qk.a(...) + oba merge: picks the count variant (oba.A / lb), then applies the note or lend template. */
    async itemForDraw(id: number, count: number): Promise<ItemDrawDefinition> {
        let d = await this.item(id);
        if (count > 1 && d.countItem.length) {
            let pick = -1;
            for (let i = 0; i < 10; i++) if (d.countAt[i] && count >= d.countAt[i]) pick = d.countItem[i];
            if (pick !== -1) d = await this.item(pick);
        }
        const base = (x: ItemDefinition): ItemDrawDefinition => ({
            id: x.id, stackable: x.stackable, members: false, modelId: x.modelId, zoom: x.zoom, xan: x.rotationX, yan: x.rotationY, zan: x.rotationZ,
            xoff: x.offsetX, yoff: x.offsetY, ambient: x.ambient, contrast: x.contrast, resizeX: x.resizeX, resizeY: x.resizeY, resizeZ: x.resizeZ,
            recolorFrom: x.recolorFrom, recolorTo: x.recolorTo, retextureFrom: x.retextureFrom, retextureTo: x.retextureTo, overlay: null,
        });
        if (d.noteTemplate !== -1 && d.noteId !== -1) {
            // note: model, 2D camera and recolours from the template, the real item is drawn small over it (10 stack, "big", outline 1)
            const t = await this.item(d.noteTemplate);
            const out = base(d);
            Object.assign(out, { stackable: true, modelId: t.modelId, zoom: t.zoom, xan: t.rotationX, yan: t.rotationY, zan: t.rotationZ, xoff: t.offsetX, yoff: t.offsetY, recolorFrom: t.recolorFrom, recolorTo: t.recolorTo, retextureFrom: t.retextureFrom, retextureTo: t.retextureTo });
            out.overlay = { id: d.noteId, big: true, countMode: 0, keepOutline: true };
            return out;
        }
        if (d.lendTemplate !== -1 && d.lendId !== -1) {
            const t = await this.item(d.lendTemplate), real = await this.item(d.lendId);
            const out = base(real);
            Object.assign(out, { modelId: t.modelId, zoom: t.zoom, xan: t.rotationX, yan: t.rotationY, zan: t.rotationZ, xoff: t.offsetX, yoff: t.offsetY, ambient: d.ambient, contrast: d.contrast });
            out.overlay = { id: d.lendId, big: false, countMode: 0, keepOutline: false };
            return out;
        }
        return base(d);
    }

    private readonly nativeModels = new Map<number, Promise<NativeModel | null>>();
    /** Model in the software toolkit's native units (see item623.decodeNativeModel), cached; not recoloured. */
    nativeModel(id: number): Promise<NativeModel | null> {
        let v = this.nativeModels.get(id);
        if (!v) {
            v = this.cache.files(7, id).then(g => { const b = g.get(0); return b ? decodeNativeModel(b) : null; });
            if (this.nativeModels.size > 256) this.nativeModels.delete(this.nativeModels.keys().next().value!);
            this.nativeModels.set(id, v);
            v.catch(() => this.nativeModels.delete(id));
        }
        return v;
    }
    /** Software-toolkit texture data for every material the model uses, and the material flags lookup. */
    async softTextures(m: NativeModel): Promise<{ textures: Map<number, SoftTexture>; materials: (SoftMaterial | undefined)[] }> {
        const textures = new Map<number, SoftTexture>();
        const materials = await this.textures.materials();
        if (m.textures) for (const id of new Set(m.textures)) {
            if (id < 0 || textures.has(id)) continue;
            const t = await this.textures.softTexture(id);
            if (t) textures.set(id, t);
        }
        return { textures, materials };
    }

    private readonly textures: MediaTextures;
    /** GL-toolkit textures (src/media/textures.ts GlTexture) of every material the model uses. */
    async glTextures(m: DecodedModel): Promise<Map<number, GlTexture>> {
        const out = new Map<number, GlTexture>();
        if (!m.textures) return out;
        for (const id of new Set(m.textures)) { if (id < 0) continue; const t = await this.textures.glTexture(id); if (t) out.set(id, t); }
        return out;
    }
    glMaterials(): Promise<MaterialTable | null> { return this.textures.glMaterials(); }
    /** Generated pixels of the opaque materials the model uses (others draw with the face colour). */
    async textureSet(m: DecodedModel): Promise<Map<number, Int32Array>> {
        const out = new Map<number, Int32Array>();
        if (!m.textures) return out;
        const ids = new Set<number>();
        for (let i = 0; i < m.textures.length; i++) if (m.textures[i] >= 0) ids.add(m.textures[i]);
        for (const id of ids) {
            const px = await this.textures.pixels(id, Math.fround(0.7)); // GL toolkit model textures: brightness 0.7f (tfa.a)
            // textures that are mostly transparent are sheen overlays on the face colour (e.g. the rune stone); the face keeps its colour
            if (px) { let opaque = 0; for (let i = 0; i < px.length; i++) if ((px[i] >>> 24) >= 128) opaque++; if (opaque * 2 >= px.length) out.set(id, px); }
        }
        return out;
    }
    /** Average HSL (cache index 26, ah.t) of every material used by the model's faces. */
    async textureAverages(m: DecodedModel): Promise<Map<number, number>> {
        const out = new Map<number, number>();
        if (!m.textures) return out;
        const mats = await this.textures.materials();
        for (let i = 0; i < m.textures.length; i++) { const id = m.textures[i]; if (id >= 0 && !out.has(id) && mats[id]) out.set(id, mats[id]!.averageHsl & 0xffff); }
        return out;
    }
    npcHead(id: number): Promise<NpcHeadDefinition | null> {
        let v = this.npcs.get(id);
        if (!v) {
            v = this.cache.files(18, id >>> 7).then(g => { const b = g.get(id & 127); return b ? decodeNpcHead(b) : null; });
            if (this.npcs.size > 512) this.npcs.delete(this.npcs.keys().next().value!);
            this.npcs.set(id, v);
            v.catch(() => this.npcs.delete(id));
        }
        return v;
    }
}

/** Apply recolour / retexture pairs and scale to a copy of `m` (kk.a(from,to) / R(x,y,z)). */
export function adjustModel(m: DecodedModel, o: { recolorFrom?: number[]; recolorTo?: number[]; retextureFrom?: number[]; retextureTo?: number[]; resizeX?: number; resizeY?: number; resizeZ?: number }): DecodedModel {
    const rx = o.resizeX ?? 128, ry = o.resizeY ?? 128, rz = o.resizeZ ?? 128;
    const resize = rx !== 128 || ry !== 128 || rz !== 128;
    const colours = m.colors.slice();
    for (let i = 0; i < (o.recolorFrom?.length ?? 0); i++) { const f = o.recolorFrom![i] & 0xffff, t = o.recolorTo![i] & 0xffff; for (let k = 0; k < colours.length; k++) if (colours[k] === f) colours[k] = t; }
    let textures = m.textures;
    if (textures && o.retextureFrom?.length) {
        textures = textures.slice();
        for (let i = 0; i < o.retextureFrom.length; i++) for (let k = 0; k < textures.length; k++) if (textures[k] === o.retextureFrom[i]) textures[k] = o.retextureTo![i];
    }
    if (!resize) return { ...m, colors: colours, ...(textures ? { textures } : {}) };
    const x = new Int32Array(m.x.length), y = new Int32Array(m.y.length), z = new Int32Array(m.z.length);
    for (let i = 0; i < x.length; i++) { x[i] = (m.x[i] * rx) >> 7; y[i] = (m.y[i] * ry) >> 7; z[i] = (m.z[i] * rz) >> 7; }
    return { ...m, x, y, z, colors: colours, ...(textures ? { textures } : {}) };
}

/**
 * Concatenates models (vertex/face index offsets); used for NPC/player head parts and player parts. Keeps the per-face material ids, texture
 * mappings and projected uvs of every part (the client's kk(kk[], int) merge keeps them: heads of multi-part NPCs, e.g. the Wise Old Man's
 * beard, are textured in the original; dropping them drew every textured head face with its flat colour).
 */
export function mergeParts(parts: DecodedModel[]): DecodedModel {
    const vc = parts.reduce((n, p) => n + p.x.length, 0), fc = parts.reduce((n, p) => n + p.a.length, 0);
    const x = new Int32Array(vc), y = new Int32Array(vc), z = new Int32Array(vc);
    const a = new Int32Array(fc), b = new Int32Array(fc), c = new Int32Array(fc);
    const colors = new Uint16Array(fc), alphas = new Int8Array(fc), renderTypes = new Int8Array(fc);
    const textures = new Int16Array(fc).fill(-1), texCoords = new Int8Array(fc).fill(-1);
    const vertexSkins = new Uint8Array(vc).fill(255), faceSkins = new Uint8Array(fc).fill(255);
    const texP: number[] = [], texM: number[] = [], texN: number[] = [];
    let faceUv: Float32Array | undefined;
    let v = 0, f = 0;
    for (const p of parts) {
        const texAt = texP.length;
        x.set(p.x, v); y.set(p.y, v); z.set(p.z, v);
        if (p.vertexSkins) for (let i = 0; i < p.x.length; i++) vertexSkins[v + i] = p.vertexSkins[i] & 255;
        if (p.faceSkins) for (let i = 0; i < p.a.length; i++) faceSkins[f + i] = p.faceSkins[i] & 255;
        for (let i = 0; i < p.a.length; i++) {
            a[f + i] = p.a[i] + v; b[f + i] = p.b[i] + v; c[f + i] = p.c[i] + v;
            colors[f + i] = p.colors[i]; if (p.alphas) alphas[f + i] = p.alphas[i]; if (p.renderTypes) renderTypes[f + i] = p.renderTypes[i];
            if (p.textures) textures[f + i] = p.textures[i];
            if (p.texCoords && p.texCoords[i] >= 0) texCoords[f + i] = texAt + p.texCoords[i];
        }
        if (p.faceUv) { faceUv ??= new Float32Array(fc * 6).fill(NaN); faceUv.set(p.faceUv, f * 6); }
        if (p.texP) for (let i = 0; i < p.texP.length; i++) { texP.push(p.texP[i] + v); texM.push(p.texM![i] + v); texN.push(p.texN![i] + v); }
        v += p.x.length; f += p.a.length;
    }
    return { x, y, z, a, b, c, colors, alphas, renderTypes, vertexSkins, faceSkins, textures, texCoords, ...(faceUv ? { faceUv } : {}), texP: Uint16Array.from(texP), texM: Uint16Array.from(texM), texN: Uint16Array.from(texN) };
}

export interface NpcHeadDefinition { name: string; models: number[]; headModels: number[]; recolorFrom: number[]; recolorTo: number[]; retextureFrom: number[]; retextureTo: number[]; resizeX: number; resizeY: number; resizeZ: number; standSeq: number }

/** NPC definition subset (client rb): body models, chat-head models (60), recolours, resize (97/98/99-style scale ops). */
export function decodeNpcHead(data: Uint8Array): NpcHeadDefinition {
    const r = new Reader(data);
    const d: NpcHeadDefinition = { name: "null", models: [], headModels: [], recolorFrom: [], recolorTo: [], retextureFrom: [], retextureTo: [], resizeX: 128, resizeY: 128, resizeZ: 128, standSeq: -1 };
    const nm = (v: number) => (v === 0xffff ? -1 : v);
    for (;;) {
        const op = r.u8();
        if (op === 0) return d;
        if (op === 1) { const n = r.u8(); for (let i = 0; i < n; i++) d.models.push(nm(r.u16())); }
        else if (op === 2) d.name = r.text();
        else if (op === 12) r.u8();
        else if (op === 13) d.standSeq = nm(r.u16());
        else if ((op >= 30 && op < 35) || (op >= 150 && op < 155)) r.text();
        else if (op === 40 || op === 41) {
            const n = r.u8(); const from = op === 40 ? d.recolorFrom : d.retextureFrom, to = op === 40 ? d.recolorTo : d.retextureTo;
            for (let i = 0; i < n; i++) { from.push(r.u16()); to.push(r.u16()); }
        }
        else if (op === 42) r.take(r.u8());
        else if (op === 60) { const n = r.u8(); for (let i = 0; i < n; i++) d.headModels.push(nm(r.u16())); }
        else if (op === 97) d.resizeX = r.u16();
        else if (op === 98) d.resizeY = r.u16();
        else if (op === 106 || op === 118) { r.u16(); r.u16(); if (op === 118) r.u16(); const n = r.u8(); r.take((n + 1) * 2); }
        else if (op === 121) r.take(r.u8() * 4);
        else if (op === 249) { for (let n = r.u8(); n > 0; n--) { const isString = r.u8() === 1; r.take(3); if (isString) r.text(); else r.take(4); } }
        else if ([14, 15, 16, 18, 95, 102, 103, 114, 122, 123, 127, 137, 138, 139, 142, 166, 167].includes(op)) r.take(2);
        else if (op === 17) r.take(8);
        else if (op === 100 || op === 101 || op === 119 || op === 125 || op === 128 || op === 140 || op === 163 || op === 165) r.u8();
        else if (op === 113 || op === 155 || op === 164) r.take(4);
        else if (op === 134) r.take(9);
        else if (op === 135 || op === 136) r.take(3);
        else if (op === 160) r.take(r.u8() * 2);
        else if ([93, 99, 107, 109, 111, 141, 143, 158, 159, 162].includes(op)) { /* flag */ }
        else throw new Error(`NPC head: unknown opcode ${op}`);
    }
}
