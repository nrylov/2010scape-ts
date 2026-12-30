/*
 * Type-6 model widgets (client ei.java widget draw + n.java model builder). Model sources by `modelType` (client n.fc):
 *   1 model id / item model (Kb), 2 NPC chat head, 3 local player chat head, 5 player body (own when index < 0), 6 NPC body.
 * Camera: yaw/roll/pitch of the widget, offsets, zoom; projection centre at the widget centre shifted by the projection offsets
 * scaled by (size << 9) / reference size. Animations (IfSetAnim) pose the unlit skeleton; lighting is computed once from the rest pose.
 */
import type { WidgetInstance } from "../ui/state";
import type { ModelDraw, WidgetModelRenderer } from "../ui/modelHost";
import type { DecodedModel } from "../scene/model";
import type { Camera } from "./raster";
import { GlRaster, glModel, withFaceAlpha, type GlModel } from "./glModel";
import type { GlTexture } from "./textures";
import { adjustModel, mergeParts, type MediaDefs } from "./models";
import { PlayerHeads } from "./playerHeads";
import type { ActorModels } from "../render/actors/defs";
import { Animations, faceLabelsOf, frameHasAlpha, poseModel, skinLabels, type AlphaPose } from "../render/actors/anim";
import { readyAnim } from "../render/actors/motion";
import { slice } from "../scene/sched";

export interface WidgetMediaServices {
    defs: MediaDefs; actors: ActorModels; anims: Animations; heads: PlayerHeads;
    /** appearance block of the local player (index < 0) or a visible player */
    appearance(index: number): Uint8Array | undefined;
    localIndex(): number;
    /** live variables for multi-form NPC heads */
    vars?: { varbit(id: number): Promise<number> | number; varp(id: number): number };
}

interface Prepared { gl: GlModel; model: DecodedModel; labels: number[][]; textures: Map<number, GlTexture> }

const MAX_PREPARED = 96;
const PORTRAIT_ANIM = 12411;

export class WidgetModels implements WidgetModelRenderer {
    readonly prepared = new Map<string, Prepared | null | Promise<void>>();
    private readonly canvases = new WeakMap<WidgetInstance, HTMLCanvasElement>();
    private rev = 0;
    private readonly seen = new Map<number, string>();
    constructor(private readonly s: WidgetMediaServices, private readonly invalidate: () => void) {}

    /** Painter cache-key component: bumps when a model finishes loading or the appearance used by player widgets changes. */
    revision(): number { return this.rev; }

    frameLengths(animation: number): number[] | undefined {
        if (animation < 0) return undefined;
        const seq = this.s.anims.seqIfLoaded(animation);
        if (!seq) { void this.s.anims.ensure(animation).then(() => { this.rev++; this.invalidate(); }); return undefined; }
        return seq.frameLengths;
    }

    private stand: number | undefined;
    private standTag = "";
    /** Stand sequence (BAS idle) of the local player, for content-type 328 widgets (lt.a: jda.v.Tb, the player's current sequence). */
    localStand(): number | undefined {
        const a = this.s.appearance(-1);
        if (!a) return undefined;
        const tag = this.appearanceTag(-1);
        if (tag !== this.standTag) {
            this.standTag = tag;
            void (async () => {
                const p = await this.s.actors.player(a);
                const bas = await this.s.anims.basFor(p.renderAnim), ready = bas ? readyAnim(bas) : -1;
                if (tag !== this.standTag) return; // the appearance changed again meanwhile
                this.stand = ready >= 0 ? ready : 808;
                this.rev++; this.invalidate();
            })().catch(() => {});
        }
        return this.stand;
    }

    private keyOf(w: WidgetInstance): string | undefined {
        if (w.itemId >= 0) return `i:${w.itemId}:${w.itemCount}`;
        switch (w.modelType) {
            case 1: return w.model >= 0 ? `m:${w.model}` : undefined;
            case 2: return w.model >= 0 ? `nh:${w.model}` : undefined;
            case 3: return `ph:${this.appearanceTag(-1)}`;
            case 5: return `pb:${this.appearanceTag(w.model < 0 || w.model === this.s.localIndex() ? -1 : w.model)}`;
            case 6: return w.model >= 0 ? `nb:${w.model}` : undefined;
            default: return undefined;
        }
    }

    private appearanceTag(index: number): string {
        const a = this.s.appearance(index);
        if (!a) return "none";
        let h = a.length;
        for (let i = 0; i < a.length; i++) h = (Math.imul(h, 31) + a[i]) | 0;
        const tag = `${index}.${h}`;
        if (this.seen.get(index) !== tag) { if (this.seen.has(index)) this.rev++; this.seen.set(index, tag); }
        return tag;
    }

    render(w: WidgetInstance, width: number, height: number, frame: number): ModelDraw | undefined {
        const key = this.keyOf(w);
        if (key === undefined || width <= 0 || height <= 0) return undefined;
        let p = this.prepared.get(key);
        if (p === undefined) {
            const job = this.prepare(key, w).then(v => { this.prepared.set(key, v); }, e => { console.warn("[media] widget model", key, String((e as Error)?.message ?? e)); this.prepared.set(key, null); }).then(() => { this.rev++; this.invalidate(); });
            this.prepared.set(key, job);
            if (this.prepared.size > MAX_PREPARED) { const k = this.prepared.keys().next().value!; if (k !== key && !(this.prepared.get(k) instanceof Promise)) this.prepared.delete(k); }
            return undefined;
        }
        if (p === null || p instanceof Promise) return undefined;
        let lit = p.gl;
        if (w.animation >= 0) {
            const seq = this.s.anims.seqIfLoaded(w.animation);
            if (!seq) { void this.s.anims.ensure(w.animation).then(() => { this.rev++; this.invalidate(); }); return undefined; }
            const f = seq.frameIds.length ? this.s.anims.frame(seq.frameIds[Math.min(frame, seq.frameIds.length - 1)]) : undefined;
            // face transparency (transform type 5), e.g. the gradual fades 120/170: a black quad whose sequence only changes its alpha
            const ap: AlphaPose | undefined = f && p.model.faceSkins && frameHasAlpha(f)
                ? { base: p.model.alphas ?? new Uint8Array(p.model.a.length), faceLabels: faceLabelsOf(p.model), alpha: new Uint8Array(p.model.a.length) } : undefined;
            if (f && (p.model.vertexSkins || ap)) {
                const out = { x: new Int32Array(p.model.x.length), y: new Int32Array(p.model.y.length), z: new Int32Array(p.model.z.length) };
                poseModel(p.model, f, p.labels, out, ap);
                let height = 0;
                for (let i = 0; i < out.y.length; i++) if (-out.y[i] > height) height = -out.y[i];
                lit = { ...(ap ? withFaceAlpha(p.gl, ap.alpha) : p.gl), x: out.x, y: out.y, z: out.z, height };
            }
        }
        if (w.modelFlags & 2) return undefined; // orthographic widget models are not drawn yet
        // ei.java type 6: only item models (Kb != -1) are lifted by -J() >> 1; plain models, heads and bodies are drawn about their
        // own origin (the quest journal scroll 275:1/3/4/5 sat height/2 too low and covered its text layer).
        if (w.itemId < 0) lit = { ...lit, height: 0 };
        const sx = w.modelWidth > 0 ? Math.trunc((width << 9) / w.modelWidth) : 512, sy = w.modelHeight > 0 ? Math.trunc((height << 9) / w.modelHeight) : 512;
        // coordinates relative to the widget centre; the client does not clip the model to the widget (chat heads overflow their 32x32 box)
        const cam: Camera = {
            xan: w.modelAngleX, yan: w.modelAngleY, zan: w.modelAngleZ, xoff: w.projectionOffsetX, yoff: w.projectionOffsetY, zoom: w.modelZoom,
            cx: (w.modelOffsetX * sx) >> 9, cy: (w.modelOffsetY * sy) >> 9, sx, sy,
            // ei.java type 6: flag 4 (also CS2 1111) draws with model.a(matrix, null, zoom << 2), a parallel projection at that distance
            flat: !!(w.modelFlags & 4),
        };
        const raster = this.raster;
        const bb = raster.bounds(lit, cam);
        if (!bb) return undefined;
        // Models reach past their widget (chat heads), but a full-screen one (fades, the cracked lens) has to cover its whole widget.
        const MAX = 1024, maxW = Math.max(MAX, width + 4), maxH = Math.max(MAX, height + 4);
        const x0 = Math.floor(Math.max(bb.x0, -maxW / 2)) - 1, y0 = Math.floor(Math.max(bb.y0, -maxH / 2)) - 1;
        const ww = Math.min(maxW, Math.ceil(Math.min(bb.x1, maxW / 2)) + 2 - x0), hh = Math.min(maxH, Math.ceil(Math.min(bb.y1, maxH / 2)) + 2 - y0);
        if (ww <= 0 || hh <= 0) return undefined;
        // Above MAX the software raster works at a fraction of the size and the canvas scales it up.
        const k = Math.ceil(Math.max(ww, hh) / (MAX + 4)), rw = Math.ceil(ww / k), rh = Math.ceil(hh / k);
        raster.resize(rw, rh);
        raster.draw(lit, { ...cam, cx: (cam.cx - x0) / k, cy: (cam.cy - y0) / k, sx: cam.sx / k, sy: cam.sy / k }, p.textures);
        let canvas = this.canvases.get(w);
        if (!canvas) { canvas = document.createElement("canvas"); this.canvases.set(w, canvas); }
        if (canvas.width !== ww || canvas.height !== hh) { canvas.width = ww; canvas.height = hh; }
        const ctx = canvas.getContext("2d")!, img = ctx.createImageData(rw, rh), d = new Uint32Array(img.data.buffer), px = raster.pixels;
        for (let i = 0; i < rw * rh; i++) { const v = px[i]; if (v >>> 24) d[i] = ((v >>> 24) << 24) | ((v & 0xff) << 16) | (v & 0xff00) | ((v >>> 16) & 0xff); }
        if (k === 1) ctx.putImageData(img, 0, 0);
        else {
            const small = this.small ??= document.createElement("canvas"); small.width = rw; small.height = rh;
            small.getContext("2d")!.putImageData(img, 0, 0);
            ctx.clearRect(0, 0, ww, hh); ctx.drawImage(small, 0, 0, rw * k, rh * k);
        }
        return { canvas, offsetX: -x0, offsetY: -y0 };
    }
    /** The character's head on its own, fitted to a square: the picture the photo booth takes. */
    async portrait(appearance: Uint8Array, size: number): Promise<HTMLCanvasElement | undefined> {
        const s = this.s, model = await s.heads.head(appearance);
        if (!model || !model.a.length) return undefined;
        const [textures, materials] = await Promise.all([s.defs.glTextures(model), s.defs.glMaterials()]);
        let gl = { ...glModel(model, 64, 768, materials ?? undefined), height: 0 };
        // Posed as the booth's own preview (interface 549): the first frame of its head animation, which closes the mouth.
        const seq = await s.anims.ensure(PORTRAIT_ANIM).then(() => s.anims.seqIfLoaded(PORTRAIT_ANIM));
        const frame = seq?.frameIds.length ? s.anims.frame(seq.frameIds[0]) : undefined;
        if (frame && model.vertexSkins) {
            const out = { x: new Int32Array(model.x.length), y: new Int32Array(model.y.length), z: new Int32Array(model.z.length) };
            poseModel(model, frame, skinLabels(model), out);
            gl = { ...gl, x: out.x, y: out.y, z: out.z };
        }
        const cam: Camera = { xan: 0, yan: 1979, zan: 0, xoff: 0, yoff: 0, zoom: 1700, cx: 0, cy: 0, sx: 512, sy: 512, flat: false };
        const raster = new GlRaster(), bounds = raster.bounds(gl, cam);
        if (!bounds) return undefined;
        const k = (size * 0.9) / Math.max(1, bounds.x1 - bounds.x0, bounds.y1 - bounds.y0);
        raster.resize(size, size);
        raster.draw(gl, { ...cam, sx: 512 * k, sy: 512 * k, cx: size / 2 - ((bounds.x0 + bounds.x1) / 2) * k, cy: size / 2 - ((bounds.y0 + bounds.y1) / 2) * k }, textures);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext("2d")!, img = ctx.createImageData(size, size), d = new Uint32Array(img.data.buffer), px = raster.pixels;
        for (let i = 0; i < size * size; i++) { const v = px[i]; if (v >>> 24) d[i] = ((v >>> 24) << 24) | ((v & 0xff) << 16) | (v & 0xff00) | ((v >>> 16) & 0xff); }
        ctx.putImageData(img, 0, 0);
        return canvas;
    }
    private readonly raster = new GlRaster();
    private small?: HTMLCanvasElement;

    private async prepare(key: string, w: WidgetInstance): Promise<Prepared | null> {
        const colon = key.indexOf(":"), kind = key.slice(0, colon), arg = key.slice(colon + 1);
        // n.a type 1: r.a(kk, flags, fu.c, 64, 768); items: their definition's ambient/contrast on top
        let model: DecodedModel | null = null, ambient = 64, contrast = 768;
        const s = this.s;
        if (kind === "m") {
            model = await s.defs.model(Number(arg));
        } else if (kind === "i") {
            const def = await s.defs.itemForDraw(w.itemId, w.itemCount);
            const raw = def.modelId >= 0 ? await s.defs.model(def.modelId) : null;
            if (raw) { model = adjustModel(raw, def); ambient = 64 + def.ambient; contrast = 768 + def.contrast; }
        } else if (kind === "nh") {
            // client rb.a(cf, r, ...): a multi-form NPC shows the head of its current form; heads ignore the body resize (97/98) and are
            // built with ambient 64 / contrast 768 (rb.a: r2.a(kk, flags, rb.r, 64, 768)), not the definition's body lighting
            let id = Number(arg);
            const vars = s.vars;
            if (vars) { const r = await s.actors.resolveNpcId(id, vars); id = r.id; }
            const def = id >= 0 ? await s.actors.npcType(id) : null;
            if (def && def.headModels.length) {
                const parts: DecodedModel[] = [];
                for (const m of await Promise.all(def.headModels.map(hid => hid >= 0 && hid !== 0xffff ? s.defs.model(hid) : null))) {
                    if (m) parts.push(adjustModel(m, { recolorFrom: def.recolors.map(p => p[0]), recolorTo: def.recolors.map(p => p[1]), retextureFrom: def.retextures.map(p => p[0]), retextureTo: def.retextures.map(p => p[1]) }));
                }
                if (parts.length) model = mergeParts(parts);
                ambient = 64; contrast = 768;
            }
        } else if (kind === "nb") {
            model = (await s.actors.npc(Number(arg))).mesh;
            ambient = 64; contrast = 850;
        } else if (kind === "ph" || kind === "pb") {
            const a = s.appearance(kind === "ph" || w.model < 0 || w.model === s.localIndex() ? -1 : w.model);
            if (a) model = kind === "ph" ? await s.heads.head(a) : (await s.actors.player(a)).mesh;
            if (kind === "ph") { ambient = 64; contrast = 768; } else { ambient = 64; contrast = 850; } // jaa head variant: r2.a(kk, flags, uaa.d, 64, 768)
        }
        if (!model || !model.a.length) return null;
        await slice();
        // the GL toolkit draws every type-6 model with the interface light rig and its material textures (glModel.ts)
        const [textures, materials] = await Promise.all([s.defs.glTextures(model), s.defs.glMaterials()]);
        return { gl: glModel(model, ambient, contrast, materials ?? undefined), model, labels: skinLabels(model), textures };
    }
}
