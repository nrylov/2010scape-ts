/*
 * Type-6 model widgets (client ei.java widget draw + n.java model builder). Model sources by `modelType` (client n.fc):
 *   1 model id / item model (Kb), 2 NPC chat head, 3 local player chat head, 5 player body (own when index < 0), 6 NPC body.
 * Camera: yaw/roll/pitch of the widget, offsets, zoom; projection centre at the widget centre shifted by the projection offsets
 * scaled by (size << 9) / reference size. Animations (IfSetAnim) pose the unlit skeleton; lighting is computed once from the rest pose.
 */
import type { WidgetInstance } from "../ui/state";
import type { ModelDraw, WidgetModelRenderer } from "../ui/modelHost";
import type { DecodedModel } from "../scene/model";
import { ACTOR_LIGHT, ITEM_LIGHT, lightModel, Raster, type Camera, type LitModel, type LightVector } from "./raster";
import { adjustModel, mergeParts, type MediaDefs } from "./models";
import { PlayerHeads } from "./playerHeads";
import type { ActorModels } from "../render/actors/defs";
import { Animations, poseModel, skinLabels } from "../render/actors/anim";
import { slice } from "../scene/sched";

export interface WidgetMediaServices {
    defs: MediaDefs; actors: ActorModels; anims: Animations; heads: PlayerHeads;
    /** appearance block of the local player (index < 0) or a visible player */
    appearance(index: number): Uint8Array | undefined;
    localIndex(): number;
}

interface Prepared { lit: LitModel; model: DecodedModel; labels: number[][]; textures: Map<number, Int32Array> }

const MAX_PREPARED = 96;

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
        let lit = p.lit;
        if (w.animation >= 0) {
            const seq = this.s.anims.seqIfLoaded(w.animation);
            if (!seq) { void this.s.anims.ensure(w.animation).then(() => { this.rev++; this.invalidate(); }); return undefined; }
            const f = seq.frameIds.length ? this.s.anims.frame(seq.frameIds[Math.min(frame, seq.frameIds.length - 1)]) : undefined;
            if (f && p.model.vertexSkins) {
                const out = { x: new Int32Array(p.model.x.length), y: new Int32Array(p.model.y.length), z: new Int32Array(p.model.z.length) };
                poseModel(p.model, f, p.labels, out);
                let height = 0;
                for (let i = 0; i < out.y.length; i++) if (-out.y[i] > height) height = -out.y[i];
                lit = { ...p.lit, x: out.x, y: out.y, z: out.z, height };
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
        };
        const raster = this.raster;
        const bb = raster.bounds(lit, cam);
        if (!bb) return undefined;
        const MAX = 1024;
        const x0 = Math.floor(Math.max(bb.x0, -MAX / 2)) - 1, y0 = Math.floor(Math.max(bb.y0, -MAX / 2)) - 1;
        const ww = Math.min(MAX, Math.ceil(Math.min(bb.x1, MAX / 2)) + 2 - x0), hh = Math.min(MAX, Math.ceil(Math.min(bb.y1, MAX / 2)) + 2 - y0);
        if (ww <= 0 || hh <= 0) return undefined;
        raster.resize(ww, hh);
        raster.draw(lit, { ...cam, cx: cam.cx - x0, cy: cam.cy - y0 }, p.textures);
        let canvas = this.canvases.get(w);
        if (!canvas) { canvas = document.createElement("canvas"); this.canvases.set(w, canvas); }
        if (canvas.width !== ww || canvas.height !== hh) { canvas.width = ww; canvas.height = hh; }
        const ctx = canvas.getContext("2d")!, img = ctx.createImageData(ww, hh), d = new Uint32Array(img.data.buffer), px = raster.pixels;
        for (let i = 0; i < ww * hh; i++) { const v = px[i]; if (v >>> 24) d[i] = ((v >>> 24) << 24) | ((v & 0xff) << 16) | (v & 0xff00) | ((v >>> 16) & 0xff); }
        ctx.putImageData(img, 0, 0);
        return { canvas, offsetX: -x0, offsetY: -y0 };
    }
    private readonly raster = new Raster(64, 64);

    private async prepare(key: string, w: WidgetInstance): Promise<Prepared | null> {
        const colon = key.indexOf(":"), kind = key.slice(0, colon), arg = key.slice(colon + 1);
        let model: DecodedModel | null = null, ambient = 64, contrast = 768, light: LightVector = ITEM_LIGHT;
        const s = this.s;
        if (kind === "m") {
            model = await s.defs.model(Number(arg));
        } else if (kind === "i") {
            const def = await s.defs.itemForDraw(w.itemId, w.itemCount);
            const raw = def.modelId >= 0 ? await s.defs.model(def.modelId) : null;
            if (raw) { model = adjustModel(raw, def); ambient = 64 + def.ambient; contrast = 768 + def.contrast; }
        } else if (kind === "nh") {
            const def = await s.defs.npcHead(Number(arg));
            if (def && def.headModels.length) {
                const parts: DecodedModel[] = [];
                for (const id of def.headModels) { const m = id >= 0 ? await s.defs.model(id) : null; if (m) parts.push(adjustModel(m, def)); }
                if (parts.length) model = mergeParts(parts);
                ambient = 64; contrast = 850; light = ACTOR_LIGHT;
            }
        } else if (kind === "nb") {
            model = (await s.actors.npc(Number(arg))).mesh;
            ambient = 64; contrast = 850; light = ACTOR_LIGHT;
        } else if (kind === "ph" || kind === "pb") {
            const a = s.appearance(kind === "ph" || w.model < 0 || w.model === s.localIndex() ? -1 : w.model);
            if (a) model = kind === "ph" ? await s.heads.head(a) : (await s.actors.player(a)).mesh;
            ambient = 64; contrast = 850; light = ACTOR_LIGHT;
        }
        if (!model || !model.a.length) return null;
        await slice();
        const textures = await s.defs.textureSet(model);
        // Interface (type 6) models: the reference draws most textured faces (wood, metal, mushrooms) flat in the lit face colour, but the
        // parchment material keeps its texel detail. Empirical (interface audit, docs/parity/INTERFACES-AUDIT.md): models with a material whose
        // average lightness is below 90/127 (paper 373: 87) stay textured; the exact reference rule is not derived yet.
        if (kind === 'm' && !(globalThis as any).__before) {
            const av = await s.defs.textureAverages(model);
            // model level: any dark-average material (the parchment's paper) keeps all of the model's textures
            if (av.size && [...av.values()].every(hsl => (hsl & 127) >= 90)) textures.clear();
        }
        return { lit: lightModel(model, ambient, contrast, light, textures), model, labels: skinLabels(model), textures };
    }
}
