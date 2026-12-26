/**
 * Animated locs: scenery whose definition carries a sequence (fires, fountains, torches, banners ...) or that an ObjectAnim packet animates.
 * The scene leaves them out of its baked meshes (`SceneData.animLocs`); here they are posed per frame from the loc sequence, which loops
 * as the client's `wt` loop offset dictates. Vertex transforms replicate `SceneData.buildLocMesh` so the rest pose lines up with the baked one.
 */
import { turn } from '../scene/sched.ts';
import { freePoses, type PoseOwner } from '../render/poseCache.ts';
import { budget } from '../render/budget.ts';
import { GL_CONTRAST_BASE, type SceneData } from '../scene/region.ts';
import { boundsOf, makeContour, type Contour } from '../scene/contour.ts';
import type { DecodedModel } from '../scene/model.ts';
import type { LocType } from '../scene/defs.ts';
import type { TextureAtlas } from '../render/textures.ts';
import { frameHasAlpha, poseModel, type AlphaPose, type Animations, type Seq } from '../render/actors/anim.ts';
import type { AnimLoc } from './types.ts';
import { ModelInstance, ModelTemplate } from './gpu.ts';
import { seqLoopFrame } from './motion.ts';

const layerOf = (shape: number) => (shape <= 3 ? 0 : shape <= 8 ? 1 : shape <= 21 ? 2 : 3);
export const animKey = (plane: number, x: number, y: number, shape: number) => `${plane}:${x}:${y}:${layerOf(shape)}`;

/** Merges the models of a loc shape the way `buildLocMesh` does (mirroring flips z and the face winding). */
function mergeLoc(parts: DecodedModel[], mirrored: boolean): DecodedModel {
  let nv = 0, nf = 0; for (const m of parts) { nv += m.x.length; nf += m.a.length; }
  const x = new Int32Array(nv), y = new Int32Array(nv), z = new Int32Array(nv), a = new Int32Array(nf), b = new Int32Array(nf), c = new Int32Array(nf);
  const colors = new Uint16Array(nf), alphas = new Int8Array(nf), textures = new Int16Array(nf).fill(-1), texCoords = new Int8Array(nf).fill(-1), renderTypes = new Int8Array(nf);
  const vertexSkins = new Uint8Array(nv).fill(255), faceSkins = new Uint8Array(nf).fill(255);
  const texP: number[] = [], texM: number[] = [], texN: number[] = [];
  let faceUv: Float32Array | undefined;
  let vo = 0, fo = 0;
  for (const m of parts) {
    const to = texP.length;
    for (let i = 0; i < m.x.length; i++) { x[vo + i] = m.x[i]; y[vo + i] = m.y[i]; z[vo + i] = mirrored ? -m.z[i] : m.z[i]; if (m.vertexSkins) vertexSkins[vo + i] = m.vertexSkins[i] as number; }
    for (let i = 0; i < m.a.length; i++) {
      if (mirrored) { a[fo + i] = m.c[i] + vo; b[fo + i] = m.b[i] + vo; c[fo + i] = m.a[i] + vo; } else { a[fo + i] = m.a[i] + vo; b[fo + i] = m.b[i] + vo; c[fo + i] = m.c[i] + vo; }
      colors[fo + i] = m.colors[i];
      if (m.faceUv) { // mirroring swaps corners a and c
        faceUv ??= new Float32Array(nf * 6).fill(NaN);
        const s = i * 6, o = (fo + i) * 6, f = m.faceUv;
        if (mirrored) { faceUv[o] = f[s + 4]; faceUv[o + 1] = f[s + 5]; faceUv[o + 2] = f[s + 2]; faceUv[o + 3] = f[s + 3]; faceUv[o + 4] = f[s]; faceUv[o + 5] = f[s + 1]; }
        else for (let j = 0; j < 6; j++) faceUv[o + j] = f[s + j];
      }
      if (m.alphas) alphas[fo + i] = m.alphas[i];
      if (m.faceSkins) faceSkins[fo + i] = m.faceSkins[i] as number;
      if (m.textures) textures[fo + i] = m.textures[i];
      if (m.texCoords && m.texCoords[i] >= 0) texCoords[fo + i] = to + m.texCoords[i];
      if (m.renderTypes) renderTypes[fo + i] = m.renderTypes[i];
    }
    if (m.texP) for (let i = 0; i < m.texP.length; i++) { texP.push(m.texP[i] + vo); texM.push(m.texM![i] + vo); texN.push(m.texN![i] + vo); }
    vo += m.x.length; fo += m.a.length;
  }
  return { x, y, z, a, b, c, colors, alphas, textures, texCoords, renderTypes, vertexSkins, faceSkins, ...(faceUv ? { faceUv } : {}), texP: Uint16Array.from(texP), texM: Uint16Array.from(texM), texN: Uint16Array.from(texN) };
}

/** Rotation / scale / offset steps of `buildLocMesh` after merging, applied to `pre` (RS axes) into `out`. */
export function placeLocVertices(lt: LocType, type: number, rotation: number, pre: { x: ArrayLike<number>; y: ArrayLike<number>; z: ArrayLike<number> }, out: { x: Int32Array; y: Int32Array; z: Int32Array }) {
  const n = out.x.length, { x, y, z } = out;
  for (let i = 0; i < n; i++) { x[i] = pre.x[i]; y[i] = pre.y[i]; z[i] = pre.z[i]; }
  const rotY = (fn: (px: number, pz: number) => [number, number]) => { for (let i = 0; i < n; i++) { const [px, pz] = fn(x[i], z[i]); x[i] = px; z[i] = pz; } };
  const s = Math.sin(Math.PI / 4), co = Math.cos(Math.PI / 4);
  if (type === 4 && rotation > 3) { rotY((px, pz) => [Math.trunc(s * pz + co * px), Math.trunc(co * pz - s * px)]); for (let i = 0; i < n; i++) { x[i] += 45; z[i] -= 45; } }
  const r = rotation & 3;
  if (r === 1) rotY((px, pz) => [pz, -px]); else if (r === 2) rotY((px, pz) => [-px, -pz]); else if (r === 3) rotY((px, pz) => [-pz, px]);
  if (lt.scaleX !== 128 || lt.scaleY !== 128 || lt.scaleZ !== 128) for (let i = 0; i < n; i++) { x[i] = Math.trunc(x[i] * lt.scaleX / 128); y[i] = Math.trunc(y[i] * lt.scaleY / 128); z[i] = Math.trunc(z[i] * lt.scaleZ / 128); }
  if (lt.offsetX || lt.offsetY || lt.offsetZ) for (let i = 0; i < n; i++) { x[i] += lt.offsetX; y[i] += lt.offsetY; z[i] += lt.offsetZ; }
  if (type === 10 && rotation > 3) rotY((px, pz) => [Math.trunc(s * pz + co * px), Math.trunc(co * pz - s * px)]);
}

const ORIGIN: readonly number[] = [0, 0, 0];
interface Entity {
  key: string; al: AnimLoc; fk: string;
  state: 'loading' | 'ready' | 'failed'; loaded?: Promise<void>;
  tpl?: ModelTemplate; inst?: ModelInstance;
  pre?: { x: Int32Array; y: Int32Array; z: Int32Array }; posed?: { x: Int32Array; y: Int32Array; z: Int32Array }; fin?: { x: Int32Array; y: Int32Array; z: Int32Array };
  seqId: number; seq?: Seq; start: number; lastFrame: number;
  /** Face transparency posed by the sequence (posts whose rings appear only while lit, ...). */
  ap?: AlphaPose;
  /** Ground contour built from the rest model's bounds (null = none). */
  contour?: Contour | null;
}

export class AnimatedLocs {
  private entities = new Map<string, Entity>();
  private rev = -1;
  /** ObjectAnim overrides by `plane:x:y:layer`; -1 stops the animation. */
  readonly overrides = new Map<string, number>();
  /** `o`: GL placement for model-local (shared-pose) instances; absent = world positions baked into the instance */
  readonly draws: { inst: ModelInstance; o?: [number, number, number] }[] = [];
  /** shared pose caches of uncontoured animated locs, by loc type / shape / rotation (the same template vertex order) */
  private readonly shared = new Map<string, PoseOwner>();
  /** Draws one pass of the animated locs (world program bound). */
  drawAll(pass: number, setModel: (x: number, y: number, z: number, yaw: number) => void) {
    let cur: readonly number[] | undefined;
    for (const d of this.draws) {
      if (!d.inst.hasPass(pass)) continue;
      const o = d.o ?? ORIGIN; if (o !== cur) { setModel(o[0], o[1], o[2], 0); cur = o; }
      d.inst.draw(pass);
    }
  }
  stats = { entities: 0, ready: 0, drawn: 0 };
  constructor(private readonly gl: WebGL2RenderingContext, private readonly data: SceneData, private readonly textures: TextureAtlas, private readonly anims: Animations) {
    data.prepareAnimated = list => this.prepare(list);
  }
  /** entities loaded ahead of their appearance in `data.animLocs` (a changed loc about to be installed), oldest first, bounded */
  private readonly ahead = new Map<string, Entity>();
  private keyOf(al: AnimLoc) { return `${al.level}:${al.p.plane}:${al.p.x}:${al.p.y}:${al.p.shape}:${al.modelType}:${al.rotation}:${al.lt.id}`; }
  private create(k: string, al: AnimLoc, now: number): Entity {
    const e: Entity = { key: k, al, fk: animKey(al.p.plane, al.p.x, al.p.y, al.p.shape), state: 'loading', seqId: -1, start: now, lastFrame: -1 };
    const ov = this.overrides.get(e.fk);
    this.setSeq(e, ov !== undefined ? ov : al.lt.seqId, now);
    e.loaded = this.load(e);
    return e;
  }
  /** Loads the models and sequences of locs that are about to be installed, so they are drawn from the first frame after it. */
  private async prepare(list: readonly AnimLoc[]) {
    await Promise.all(list.map(async al => {
      const k = this.keyOf(al); let e = this.entities.get(k) ?? this.ahead.get(k);
      if (!e) { this.ahead.set(k, e = this.create(k, al, performance.now())); if (this.ahead.size > 64) this.ahead.delete(this.ahead.keys().next().value!); }
      await e.loaded; if (e.seqId >= 0) await this.anims.ensure(e.seqId);
    }));
  }

  /** Seq an entity at this placement currently plays (diagnostics / ObjectAnim of an already animated loc). */
  setOverride(plane: number, x: number, y: number, shape: number, anim: number, now: number) {
    const k = animKey(plane, x, y, shape);
    this.overrides.set(k, anim);
    let hit = false;
    for (const e of this.entities.values()) if (animKey(e.al.p.plane, e.al.p.x, e.al.p.y, e.al.p.shape) === k) { hit = true; this.setSeq(e, anim, now); }
    return hit;
  }
  private setSeq(e: Entity, seqId: number, now: number) {
    e.seqId = seqId; e.seq = undefined; e.start = now; e.lastFrame = -1;
    if (seqId >= 0) void this.anims.ensure(seqId).then(async s => {
      // the template in use cannot change face transparency: build one that can before this sequence plays
      if (e.state === 'ready' && !e.tpl!.faceOf && this.fades(s)) { e.loaded = this.load(e); await e.loaded; }
      if (e.seqId === seqId) { e.seq = s; e.start = performance.now(); e.lastFrame = -1; }
    });
  }

  private sync(now: number) {
    this.rev = this.data.animRev;
    const want = new Map<string, AnimLoc>();
    for (const list of this.data.animLocs.values()) for (const al of list) want.set(this.keyOf(al), al);
    for (const [k, e] of this.entities) if (!want.has(k)) { e.inst?.free(); this.entities.delete(k); }
    for (const [k, al] of want) {
      const old = this.entities.get(k);
      if (old) { old.al = al; old.contour = undefined; continue; }
      const ahead = this.ahead.get(k); this.ahead.delete(k);
      if (ahead) { ahead.al = al; ahead.contour = undefined; ahead.start = now; const ov = this.overrides.get(ahead.fk); if (ov !== undefined && ov !== ahead.seqId) this.setSeq(ahead, ov, now); }
      this.entities.set(k, ahead ?? this.create(k, al, now));
    }
  }

  private fades(s: Seq | undefined) { return !!s && s.frameIds.some(id => { const f = this.anims.frame(id); return !!f && frameHasAlpha(f); }); }

  private async load(e: Entity) {
    try {
      const { lt, modelType: type, rotation } = e.al;
      let ids: number[] | undefined;
      if (!lt.types) ids = type === 10 ? lt.models[0] : undefined; else { const i = lt.types.indexOf(type); ids = i >= 0 ? lt.models[i] : undefined; }
      if (!ids?.length) { e.state = 'failed'; return; }
      const parts: DecodedModel[] = [];
      for (const id of ids) { const m = await this.data.model(id); if (!m) { e.state = 'failed'; return; } parts.push(m); }
      const due = turn(); if (due) await due; // hundreds of locs share cached models: without this they all mesh in one task
      const mirrored = lt.isRotated || (type === 2 && rotation > 3);
      const merged = mergeLoc(parts, mirrored);
      for (let i = 0; i < merged.colors.length; i++) { const ri = lt.recolorFrom.indexOf(merged.colors[i]); if (ri >= 0) merged.colors[i] = lt.recolorTo[ri]; }
      if (merged.textures) for (let i = 0; i < merged.textures.length; i++) if (merged.textures[i] !== -1) { const ti = lt.retextureFrom.indexOf(merged.textures[i]); if (ti >= 0) merged.textures[i] = lt.retextureTo[ti]; }
      const n = merged.x.length, mk = () => ({ x: new Int32Array(n), y: new Int32Array(n), z: new Int32Array(n) });
      const fin = mk(); placeLocVertices(lt, type, rotation, merged, fin);
      const animAlpha = this.fades(await this.anims.ensure(e.seqId));
      const tpl = await ModelTemplate.build(this.textures, { mesh: merged, pos: fin, animAlpha, ambient: lt.ambient + 64, contrast: lt.contrast + GL_CONTRAST_BASE, light: [-50, -10, -50] }, this.data.options.materials);
      if (!tpl) { e.state = 'failed'; return; }
      e.pre = { x: merged.x, y: merged.y, z: merged.z }; e.posed = mk(); e.fin = fin; e.inst?.free(); e.inst = undefined; e.tpl = tpl; e.state = 'ready';
      e.ap = tpl.faceLabels && tpl.baseAlpha ? { base: tpl.baseAlpha, faceLabels: tpl.faceLabels, alpha: Uint8Array.from(tpl.baseAlpha) } : undefined;
    } catch (err) { console.warn('animated loc', e.al.lt.id, err); e.state = 'failed'; }
  }

  update(now: number, plane: number, eye?: { x: number; z: number }) {
    if (this.rev !== this.data.animRev) this.sync(now);
    this.draws.length = 0; let ready = 0;
    const gl = this.gl, reach = Math.min(34, budget.maxDrawTiles + 2) * 128; // nothing past the (lean-capped) draw distance is posed
    for (const e of this.entities.values()) {
      if (e.state !== 'ready') continue;
      ready++;
      const al = e.al;
      if (al.level > plane) continue;
      if (eye && Math.hypot(al.px - eye.x, -al.pz - eye.z) > reach) continue;
      if (!e.inst) { e.inst = new ModelInstance(gl, e.tpl!); e.lastFrame = -1; }
      let frame = 0;
      if (e.seq && e.seq.frameIds.length) frame = seqLoopFrame(e.seq, now - e.start);
      const fk = e.seq ? e.seq.id * 1024 + frame : -2; // pose-cache key: the loc can switch sequences (ObjectAnim)
      const cacheable = !!e.seq && !e.tpl!.faceOf;
      // uncontoured looping locs share their poses with every loc of the same type / shape / rotation (positions model-local, placed by
      // the draw origin); contoured ones (terrain-following vertices) keep poses of their own with the placement baked in
      const share = cacheable && !al.contour;
      if (fk !== e.lastFrame && cacheable && e.inst.useCached(fk, share ? this.owner(al) : e.inst)) e.lastFrame = fk; // already uploaded: rebind only
      if (fk !== e.lastFrame) {
        e.lastFrame = fk;
        let pose: { x: Int32Array; y: Int32Array; z: Int32Array } = e.fin!;
        const fr = e.seq ? this.anims.frame(e.seq.frameIds[frame]) : undefined;
        if (fr && (e.tpl!.labels.length || e.ap)) {
          poseModel(e.tpl!.base, fr, e.tpl!.labels, e.posed!, e.ap);
          placeLocVertices(al.lt, al.modelType, al.rotation, e.posed!, e.fin!); pose = e.fin!;
        } else placeLocVertices(al.lt, al.modelType, al.rotation, e.pre!, e.fin!);
        const { px, py, pz } = al;
        if (e.contour === undefined) e.contour = al.contour ? makeContour(al.contour, boundsOf(e.fin!.x, e.fin!.y, e.fin!.z)) : null;
        const contour = e.contour, v = [0, 0, 0]; // RS model-local vertex <-> GL axes (y, z negated)
        if (share) e.inst.upload(pose, undefined, undefined, undefined, fk, this.owner(al)); // model-local: placed at draw time
        else e.inst.upload(pose, undefined, (o) => {
          if (contour) { v[0] = o[0]; v[1] = -o[1]; v[2] = -o[2]; contour(v); o[0] = v[0]; o[1] = -v[1]; o[2] = -v[2]; }
          o[0] += px; o[1] -= py; o[2] -= pz;
        }, e.ap?.alpha, cacheable ? fk : undefined);
      }
      this.draws.push(share ? { inst: e.inst, o: [al.px, -al.py, -al.pz] } : { inst: e.inst });
    }
    this.stats = { entities: this.entities.size, ready, drawn: this.draws.length };
  }

  private owner(al: AnimLoc): PoseOwner {
    const k = `${al.lt.id}:${al.modelType}:${al.rotation}`; let o = this.shared.get(k);
    if (!o) this.shared.set(k, o = { poses: new Map(), gl: this.gl });
    return o;
  }
  dispose() { for (const e of this.entities.values()) e.inst?.free(); this.entities.clear(); for (const o of this.shared.values()) freePoses(o); this.shared.clear(); }
}
