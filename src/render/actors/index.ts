/**
 * Animated actors (players and NPCs): models from the 623 cache (appearance / kits / worn items / NPC definitions),
 * skeletal-label animation (idle / walk / run from the BAS set, server animation masks), movement interpolation between
 * the 600 ms server ticks and facing. One dynamic vertex buffer per actor, drawn with the world shader.
 */
import { cachedPose, storePose, bindPositions, type PoseOwner } from '../poseCache.ts';
import { facingYaw, faceTileYaw, faceEntityYaw } from '../../game/facing';
import type { SceneCache, SceneData } from '../../scene/region.ts';
import { litMesh, type LocMesh } from '../../scene/region.ts';
import { hslPalette } from '../../scene/color.ts';
import { VERTEX_STRIDE, VertexWriter } from '../../scene/mesh.ts';
import type { MaterialTable } from '../../scene/materials.ts';
import type { TextureAtlas } from '../textures.ts';
import { ActorModels } from './defs.ts';
import { frameSoundHook } from '../../audio/frameSound.ts';
import { Animations, actionFrameAt, faceLabelsOf, frameHasAlpha, poseModel, replayStart, seqFrameAt, skinLabels, type AlphaPose, type Bas, type Frame, type Seq } from './anim.ts';
import type { DecodedModel } from '../../scene/model.ts';
import { bodyFromVertices } from '../../pick/model.ts';

export interface ActorInput {
  id: string | number;
  kind: 'player' | 'npc';
  /** absolute world tile of the actor's south-west tile (integers, as sent by the server) */
  x: number; y: number; plane?: number;
  /** player appearance block (as received in the player-info appearance mask) */
  appearance?: Uint8Array;
  npcId?: number;
  /** server animation mask; a new `version` restarts the animation even when the id repeats */
  animation?: { id: number; version: number; delay?: number } | null;
  /** RS orientation 0..2047 (0 = south, 512 = west); overrides the facing derived from movement while standing still */
  faceDirection?: number | null;
  /** player face-direction mask arrivals (client rda.md, one-shot): when set, `faceDirection` is applied once while standing, even if the value repeats */
  faceDirectionV?: number;
  /** id (as used in this list) of the actor being faced (server face-entity mask); turned towards while standing still */
  faceTarget?: string | number | null;
  /** tile to face (NPC face-tile mask) */
  /** NPC face-tile mask in half-tile units (server: 2 * tile + size); `v` counts mask arrivals so the same tile re-applies (one-shot, client eu.a) */
  faceTile?: { x: number; y: number; v?: number } | null;
  /** time (performance.now ms) of the last hit splat the actor received; drives the stacked-tile priority (client Hc > cycle, 300 ticks) */
  hitAt?: number | null;
  /** player appearance priority flag (mask 0x8000, client rda.Yc) */
  priority?: boolean;
  /** the local player (always wins a stacked tile: client cb = MAX_VALUE) */
  local?: boolean;
}

/** One uploaded actor model (a vertex buffer posed per frame). */
interface Gpu {
  mesh: DecodedModel; lit: LocMesh; data: Uint8Array; vao: WebGLVertexArrayObject; vbo: WebGLBuffer; vertexCount: number; opaqueCount: number;
  /** positions only (attribute 0): a new pose uploads these 12 of the 36 bytes per vertex; the interleaved `vbo` only when the alpha byte changes */
  posVbo: WebGLBuffer; pos: Float32Array;
  /** the frame `pose` should hold (posed on demand for picking / emitters when the GPU uses a cached pose buffer, render/poseCache.ts) */
  wantKey: number; wantFrame?: Frame;
  labels: number[][]; pose: { x: Int32Array; y: Int32Array; z: Int32Array }; posedKey: number;
  /** face drawn at each corner triple (opaque faces first, then blended) */
  faceOf: Int32Array;
  /** face transparency animated by the current frame (client daa.a type 5: teleports fade the player out, NPC spawn / despawn fades); while set,
   *  the whole face range is drawn in both passes (the world shader keeps alpha >= 0.999 in pass 0 only and the rest in pass 1) */
  ap?: AlphaPose; alphaLive?: boolean;
}

interface Entry {
  input: ActorInput; ready: boolean; failed: boolean;
  /** appearance / NPC id the current (or loading) model was built from */
  key: string | undefined;
  /** bumped on every appearance change: late loads of an older appearance are discarded */
  gen: number;
  models?: { mesh: DecodedModel; size: number; idle: number; walk: number; run: number; turn: number; stackBb?: boolean; stackC?: boolean; stackL?: boolean };
  /** stacked-tile rule (client.a/j/h): drawn last frame (client ib = false) / hidden this frame */
  shown?: boolean; hidden?: boolean;
  /** model drawn now: `baseGpu`, or a sequence hand-override variant of it */
  gpu?: Gpu; baseGpu?: Gpu;
  /** sequence hand overrides ("left,right") -> model built with them; null while loading or after a failure */
  variants: Map<string, Gpu | null>;
  // movement
  plane: number; x: number; y: number; fromX: number; fromY: number; toX: number; toY: number; moveStart: number; moveEnd: number; yaw: number; targetYaw: number; lastFaceDir: number | null | undefined; lastFaceDirV?: number; pendingDir?: number; lastFaceTile: string; pendingTile?: { x: number; y: number };
  // animation
  /** resolved NPC definition id (after transforms), whether it came from a transform chain, last re-check time */
  rid?: number; multi?: boolean; checked?: number; checking?: boolean;
  seqKey: string; soundKey?: string; seqStart: number; action?: { id: number; version: number; start: number; seq?: Seq }; lastFrame: number;
  headIcon?: number;
  /** overlay data of the actor's definition / render animation (client rb.o / rb.c, tl.r / tl.j / tl.G); -1 = none */
  bars?: { hp: number; timer: number; height: number };
  topY?: number; pickKey?: number; pickBounds?: ReturnType<typeof bodyFromVertices>;
}

const TICK_MS = 600;
const NO_HANDS = '';

export class ActorSystem {
  private readonly models: ActorModels;
  private readonly anims: Animations;
  private entries = new Map<string | number, Entry>();
  private lastNow = 0;
  private readonly vars = { varbit: (id: number) => this.scene.varbitValue(id), varp: (id: number) => this.scene.varpValue(id) };
  stats = { actors: 0, ready: 0, uploads: 0 };

  constructor(private readonly gl: WebGL2RenderingContext, cache: SceneCache, private readonly scene: SceneData, private readonly textures: TextureAtlas, private readonly materials?: MaterialTable) {
    this.models = new ActorModels(cache as any);
    this.anims = new Animations(cache);
  }

  /** NPC type (archive 18) as the actor models decode it. */
  npcType(id: number) { return this.models.npcType(id); }
  /** Replaces the actor set. Cheap to call every frame; unchanged actors keep their state. */
  setActors(list: readonly ActorInput[], now = performance.now()) {
    const seen = new Set<string | number>();
    for (const a of list) {
      seen.add(a.id);
      let e = this.entries.get(a.id);
      const key = a.kind === 'player' ? a.appearance && Array.prototype.join.call(a.appearance, ',') : String(a.npcId);
      if (e && e.multi && e.ready && now - (e.checked ?? 0) > 500 && !e.checking) {
        const en = e; en.checking = true; en.checked = now;
        void this.models.resolveNpcId(a.npcId!, this.vars).then(r => { if (r.id !== en.rid && this.entries.get(a.id) === en) this.reload(en); }).catch(() => {}).finally(() => { en.checking = false; });
      }
      if (!e) {
        e = { input: a, ready: false, failed: false, key: undefined, gen: 0, variants: new Map(), plane: a.plane ?? 0, x: a.x, y: a.y, fromX: a.x, fromY: a.y, toX: a.x, toY: a.y, moveStart: 0, moveEnd: 0, yaw: 0, targetYaw: 0, lastFaceDir: undefined, lastFaceTile: '', seqKey: '', seqStart: now, lastFrame: -1 };
        this.entries.set(a.id, e);
      }
      e.input = a;
      // An appearance change rebuilds the model in place (client: the player's model is simply re-assembled): the old
      // model stays drawn until the new one is ready, and position, facing and the playing animation are kept.
      if (e.key !== key && (a.kind === 'npc' || a.appearance)) { e.key = key; this.reload(e); }
      const dx = a.x - e.toX, dy = a.y - e.toY;
      if (dx || dy) {
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3 || (a.plane ?? 0) !== e.plane) { e.x = e.fromX = a.x; e.y = e.fromY = a.y; e.moveEnd = 0; }
        else { e.fromX = e.x; e.fromY = e.y; e.moveStart = now; e.moveEnd = now + TICK_MS; e.targetYaw = Math.atan2(dx, -dy); }
        e.toX = a.x; e.toY = a.y;
      }
      e.plane = a.plane ?? 0;
      if (a.faceDirectionV != null) {
        // Face-direction mask (client jc.a 0x10 / eu.a): stored as a pending heading and applied once the actor stands (Qc == 0).
        if (a.faceDirectionV !== e.lastFaceDirV) { e.lastFaceDirV = a.faceDirectionV; e.pendingDir = a.faceDirection != null && a.faceDirection >= 0 ? a.faceDirection : undefined; }
      } else if (a.faceDirection !== e.lastFaceDir) {
        e.lastFaceDir = a.faceDirection;
        if (a.faceDirection != null && a.faceDirection >= 0) { e.targetYaw = facingYaw(a.faceDirection); if (!e.moveEnd) e.yaw = e.targetYaw; }
      }
      const ft = a.faceTile ? `${a.faceTile.x},${a.faceTile.y},${a.faceTile.v ?? 0}` : '';
      if (ft !== e.lastFaceTile) { e.lastFaceTile = ft; e.pendingTile = a.faceTile ? { x: a.faceTile.x, y: a.faceTile.y } : undefined; }
      if (a.animation && (!e.action || e.action.id !== a.animation.id || e.action.version !== a.animation.version)) {
        if (a.animation.id === 0xffff || a.animation.id < 0) {
          // animation mask -1 (65535): stop the current animation, back to the render set (client: seq reset)
          e.action = { id: -1, version: a.animation.version, start: now, seq: undefined };
        } else {
          // Same id re-sent while it is still playing (client jfa.a): the sequence's replay mode decides - 1 restarts, 2 (default) only
          // resets the loop counter so the animation carries on, 0 ignores it. Otherwise (other id or already stopped) it starts afresh.
          const cur = e.action, delay = Math.max(0, a.animation.delay ?? 0);
          if (cur && cur.id === a.animation.id && cur.seq && !actionFrameAt(cur.seq, now - cur.start).done) {
            const ns = replayStart(cur.seq, cur.start, now, delay);
            if (ns !== null) cur.start = ns;
            cur.version = a.animation.version;
          } else {
            const act = { id: a.animation.id, version: a.animation.version, start: now + delay * 20, seq: undefined as Seq | undefined };
            e.action = act;
            const en = e, gen = e.gen;
            void this.anims.ensure(a.animation.id).then(s => {
              act.seq = s;
              // load the hand-override model (emote hides the held weapon) before the first frame, so the weapon never flashes
              if (s && en.input.kind === 'player' && (s.leftHand >= 0 || s.rightHand >= 0) && en.input.appearance && this.alive(en, gen)) {
                const h = `${s.leftHand},${s.rightHand}`;
                if (!en.variants.has(h)) { en.variants.set(h, null); void this.loadVariant(en, h, s.leftHand, s.rightHand, gen); }
              }
            });
          }
        }
      }
    }
    for (const [id, e] of this.entries) if (!seen.has(id)) { this.freeEntry(e); this.entries.delete(id); }
  }

  private reload(e: Entry) { const gen = ++e.gen; void this.load(e, gen); }

  private alive(e: Entry, gen: number) { return e.gen === gen && this.entries.get(e.input.id) === e; }

  private async load(e: Entry, gen: number) {
    try {
      const a = e.input;
      let mesh: DecodedModel, size = 1, idle = -1, walk = -1, run = -1, turn = 32, flags: { stackBb: boolean; stackC: boolean; stackL: boolean } | undefined;
      if (a.kind === 'player') {
        const p = await this.models.player(a.appearance!);
        mesh = p.mesh;
        if (p.npcId !== undefined) { const n = await this.models.npc(p.npcId); size = n.size; ({ idle, walk, run } = await this.npcSeqs(n, p.renderAnim)); const ba = await this.anims.basFor(n.renderAnim >= 0 ? n.renderAnim : p.renderAnim); e.bars = { hp: ba?.hpBar ?? -1, timer: ba?.timerBar ?? -1, height: ba?.height ?? -1 }; }
        else { const bas = await this.anims.basFor(p.renderAnim); e.bars = { hp: bas?.hpBar ?? -1, timer: bas?.timerBar ?? -1, height: bas?.height ?? -1 }; idle = bas?.idle ?? 808; walk = bas?.walk ?? 819; run = bas?.run ?? 824; }
      } else {
        const res = await this.models.resolveNpcId(a.npcId!, this.vars);
        if (!this.alive(e, gen)) return;
        e.rid = res.id; e.multi = res.multi; e.checked = performance.now();
        if (res.id < 0) { this.freeModels(e); e.ready = false; e.failed = true; return; } // invisible form
        const n = await this.models.npc(res.id);
        mesh = n.mesh; size = n.size; turn = n.turnSpeed; e.headIcon = n.headIcon; flags = { stackBb: n.stackBb, stackC: n.stackC, stackL: n.stackL }; ({ idle, walk, run } = await this.npcSeqs(n));
        const ba = await this.anims.basFor(n.renderAnim);
        e.bars = { hp: n.hpBarSprite !== undefined && n.hpBarSprite !== -1 ? n.hpBarSprite : (ba?.hpBar ?? -1), timer: n.timerBarSprite !== undefined && n.timerBarSprite !== -1 ? n.timerBarSprite : (ba?.timerBar ?? -1), height: ba?.height ?? -1 };
      }
      await Promise.all([idle, walk, run].map(s => this.anims.ensure(s)));
      if (!this.alive(e, gen)) return;
      const gpu = await this.build(mesh);
      if (!this.alive(e, gen)) { this.freeGpu(gpu); return; }
      this.freeModels(e);
      Object.assign(e, { models: { mesh, size, idle, walk, run, turn, ...flags }, gpu, baseGpu: gpu, variants: new Map(), lastFrame: -1, topY: undefined, pickKey: undefined, ready: true, failed: false });
    } catch (err) {
      console.warn('actor load failed', e.input.id, err);
      if (this.alive(e, gen) && !e.ready) e.failed = true; // a failed appearance update keeps the previous model
    }
  }

  /** Player model with a sequence's hand overrides (client jaa.a: op 6 -> shield slot 5, op 7 -> weapon slot 3). */
  private async loadVariant(e: Entry, hands: string, left: number, right: number, gen: number) {
    try {
      const p = await this.models.player(e.input.appearance!, undefined, { left, right });
      if (!this.alive(e, gen)) return;
      const gpu = await this.build(p.mesh);
      if (!this.alive(e, gen) || !e.variants.has(hands)) { this.freeGpu(gpu); return; }
      e.variants.set(hands, gpu);
    } catch (err) { console.warn('actor hand-override model failed', e.input.id, hands, err); }
  }

  private async build(mesh: DecodedModel): Promise<Gpu> {
    // lighting from the rest pose (players: ambient 64, contrast 850, light (-30,-50,-30) as in the original)
    const nf = mesh.a.length;
    const alphas = new Uint8Array(nf); if (mesh.alphas) for (let i = 0; i < nf; i++) alphas[i] = mesh.alphas[i] & 255;
    const lit = litMesh({ x: mesh.x, y: mesh.y, z: mesh.z, a: mesh.a, b: mesh.b, c: mesh.c, colors: mesh.colors, alphas, tex: mesh.textures ?? new Int16Array(nf).fill(-1), texCoord: mesh.texCoords ?? new Int8Array(nf).fill(-1), render: mesh.renderTypes ?? new Int8Array(nf), texP: mesh.texP ?? [], texM: mesh.texM ?? [], texN: mesh.texN ?? [], faceUv: mesh.faceUv }, 64, 850, [-30, -50, -30]);
    const w = new VertexWriter();
    const opaque: number[] = [], blended: number[] = [];
    for (let f = 0; f < lit.faces; f++) (lit.alpha[f] < 255 ? blended : opaque).push(f);
    for (const f of [...opaque, ...blended]) for (let k = 0; k < 3; k++) {
      const i = f * 3 + k;
      w.vertex(lit.x[i], -lit.y[i], -lit.z[i], lit.nx[i], -lit.ny[i], -lit.nz[i], lit.unlit[i], lit.baked[i], lit.alpha[f], 255, lit.u[i], lit.v[i], lit.material[f], 0);
    }
    // corner order after the opaque/blended split
    const order = [...opaque, ...blended];
    const corner = new Int32Array(order.length * 3);
    order.forEach((f, o) => { for (let k = 0; k < 3; k++) corner[o * 3 + k] = lit.corner[f * 3 + k]; });
    lit.corner = corner;
    const data = w.finish(); await this.textures.prepare(data); this.textures.remap(data);
    const gl = this.gl;
    const vao = gl.createVertexArray()!, vbo = gl.createBuffer()!;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    const S = VERTEX_STRIDE;
    const f32 = new Float32Array(data.buffer, data.byteOffset, data.byteLength >> 2), pos = new Float32Array(w.count * 3);
    for (let i = 0; i < w.count; i++) { pos[i * 3] = f32[i * 9]; pos[i * 3 + 1] = f32[i * 9 + 1]; pos[i * 3 + 2] = f32[i * 9 + 2]; }
    const posVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, posVbo); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.BYTE, true, S, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, S, 16);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, S, 20);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 2, gl.FLOAT, false, S, 24);
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 2, gl.UNSIGNED_SHORT, false, S, 32);
    gl.bindVertexArray(null);
    return { mesh, lit, data, vao, vbo, posVbo, pos, wantKey: -1, vertexCount: w.count, opaqueCount: opaque.length * 3, labels: skinLabels(mesh), pose: { x: new Int32Array(mesh.x.length), y: new Int32Array(mesh.y.length), z: new Int32Array(mesh.z.length) }, posedKey: -1, faceOf: Int32Array.from(order) };
  }

  /** NPC stand/walk/run sequences: the BAS from NPC opcode 127 (623 stores them there), else the legacy stand/walk seq opcodes. */
  private async npcSeqs(n: { standSeq: number; walkSeq: number; renderAnim: number }, override = -1) {
    const bas = await this.anims.basFor(n.renderAnim >= 0 ? n.renderAnim : override);
    return { idle: bas && bas.idle >= 0 ? bas.idle : n.standSeq, walk: bas && bas.walk >= 0 ? bas.walk : n.walkSeq, run: bas?.run ?? -1 };
  }

  private freeGpu(g: Gpu) { this.gl.deleteVertexArray(g.vao); this.gl.deleteBuffer(g.vbo); this.gl.deleteBuffer(g.posVbo); }
  /** CPU pose of the wanted frame into `pose` / `pos` (the integer poseModel result every path uses). */
  private poseNow(g: Gpu, ap?: AlphaPose) {
    poseModel(g.mesh, g.wantFrame!, g.labels, g.pose, ap);
    g.posedKey = g.wantKey;
    const pos = g.pos, corner = g.lit.corner;
    for (let i = 0; i < corner.length; i++) { const v = corner[i], w = i * 3; pos[w] = g.pose.x[v]; pos[w + 1] = -g.pose.y[v]; pos[w + 2] = -g.pose.z[v]; }
  }
  /** Pose caches per decoded model: positions depend only on the model and the frame, so actors sharing a model share its poses. */
  private readonly poseOwners = new WeakMap<DecodedModel, PoseOwner>();
  private poseOwner(m: DecodedModel): PoseOwner { let o = this.poseOwners.get(m); if (!o) this.poseOwners.set(m, o = { poses: new Map(), gl: this.gl }); return o; }
  /** `pose` up to date (a cached pose skips the CPU pose until something reads the vertices). */
  private ensurePose(g: Gpu) { if (g.wantFrame && g.posedKey !== g.wantKey) this.poseNow(g); }
  private freeModels(e: Entry) {
    if (e.baseGpu) this.freeGpu(e.baseGpu);
    for (const v of e.variants.values()) if (v && v !== e.baseGpu) this.freeGpu(v);
    e.variants = new Map(); e.gpu = e.baseGpu = undefined;
  }
  private freeEntry(e: Entry) { e.gen++; this.freeModels(e); }

  /**
   * Stacked actors (client.a computes a priority `cb` per actor, client.j keeps the highest per tile, client.h hides the rest):
   * an actor standing still on its tile centre is added to the scene only if it is the single highest-priority actor of the
   * tile(s) it covers; ties go to the last in list order. Moving actors are never hidden. Hidden actors are neither drawn
   * nor picked (the original never adds them to the scene).
   */
  resolveStacks(now: number) {
    const cbOf = (e: Entry): number => {
      const a = e.input, size = e.models?.size ?? 1, m = e.models;
      if (a.local) return 0x7fffffff;
      let n = (e.shown === false ? 0 : 1) + ((a.hitAt != null && now - a.hitAt < 300 * TICK_MS) ? 2 : 0) + ((5 - size) << 2);
      if (a.kind === 'player') n += a.priority ? 512 : 32 + 256;
      else { n += m?.stackBb ? 64 : 128; n += m?.stackL ? 1024 : m?.stackC ? 0 : 256; }
      return n + 1;
    };
    const centered = (e: Entry) => e.x === e.toX && e.y === e.toY && Number.isInteger(e.x) && Number.isInteger(e.y);
    const planes = new Map<number, Entry[]>();
    for (const e of this.entries.values()) { if (e.failed) { e.hidden = false; continue; } let l = planes.get(e.plane); if (!l) planes.set(e.plane, l = []); l.push(e); }
    const tiles = (e: Entry, margin: number): number[] => {
      const size = e.models?.size ?? 1, r = Math.round((e.x + size / 2) * 512), q = Math.round((e.y + size / 2) * 512), out: number[] = [];
      const m = (size - 1) * 256 + margin;
      for (let x = (r - m) >> 9; x <= (r + m) >> 9; x++) for (let y = (q - m) >> 9; y <= (q + m) >> 9; y++) out.push((x << 16) ^ y);
      return out;
    };
    for (const list of planes.values()) {
      const owner = new Map<number, number>(), count = new Map<number, number>(), cbs = new Map<Entry, number>();
      for (const e of list) {
        if (!centered(e)) continue;
        const cb = cbOf(e); cbs.set(e, cb);
        for (const t of tiles(e, 60)) { const h = owner.get(t) ?? 0; if (cb > h) { owner.set(t, cb); count.set(t, 1); } else if (cb === h) count.set(t, (count.get(t) ?? 0) + 1); }
      }
      for (const e of list) {
        const cb = cbs.get(e);
        if (cb === undefined) { e.hidden = false; e.shown = true; continue; }
        let hide: boolean;
        if ((e.models?.size ?? 1) === 1) {
          const t = tiles(e, 60)[0];
          if (cb === owner.get(t)) { const c = count.get(t) ?? 1; if (c > 1) { count.set(t, c - 1); hide = true; } else hide = false; } else hide = true;
        } else {
          const ts = tiles(e, 252);
          if (ts.some(t => owner.get(t) === cb && (count.get(t) ?? 1) <= 1)) hide = false;
          else { for (const t of ts) if (owner.get(t) === cb) count.set(t, (count.get(t) ?? 1) - 1); hide = true; }
        }
        e.hidden = hide; e.shown = !hide;
      }
    }
  }

  /** Advances movement + animation and uploads re-posed vertices. Call once per rendered frame. */
  update(now: number, focus?: { x: number; y: number; r: number }) {
    if (!this.lastNow) this.lastNow = now;
    // exponential approach of the facing: 0.192 of the remaining angle per 16 ms, scaled to the real frame interval
    const turnBlend = 1 - Math.pow(1 - 0.012 * 16, Math.max(0, now - this.lastNow) / 16);
    let ready = 0;
    for (const e of this.entries.values()) {
      // movement
      if (now < e.moveEnd) { const t = (now - e.moveStart) / (e.moveEnd - e.moveStart); e.x = e.fromX + (e.toX - e.fromX) * t; e.y = e.fromY + (e.toY - e.fromY) * t; }
      else { e.x = e.toX; e.y = e.toY; }
      const moving = now < e.moveEnd;
      // Client eu.a: an actor whose turn speed (NPC def opcode 103 << 3) is 0 never turns to a face entity or face tile; the add-block
      // orientation and movement still set its heading.
      const turns = e.input.kind !== 'npc' || (e.models?.turn ?? 1) !== 0;
      if (!moving && e.pendingDir != null) { if (turns) e.targetYaw = facingYaw(e.pendingDir); e.pendingDir = undefined; }
      if (!moving && e.pendingTile && e.models) {
        // Face-tile mask (client kfa.Xc/od): one-shot, applied while standing; value 2 * tile + size is the aimed point in half tiles.
        const t = e.pendingTile; e.pendingTile = undefined;
        if (turns) { const y = faceTileYaw(t.x, t.y, e.x, e.y, e.models.size); if (y !== undefined) e.targetYaw = y; }
      }
      if (!moving && turns && e.input.faceTarget != null) {
        const t = this.entries.get(e.input.faceTarget);
        if (t && t !== e) {
          const sa = e.models?.size ?? 1, sb = t.models?.size ?? 1;
          const y = faceEntityYaw(e.x, e.y, sa, t.x, t.y, sb);
          if (y !== undefined) e.targetYaw = y;
        }
      }
      let d = e.targetYaw - e.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      const nt = e.input.kind === 'npc' ? e.models?.turn ?? 0 : 0;
      if (nt > 0) { const step = (nt << 3) * (Math.PI * 2 / 16384) * Math.max(0, now - this.lastNow) / 20; e.yaw += Math.max(-step, Math.min(step, d)); } // client: def turn speed << 3 units (of 16384) per 20 ms tick
      else e.yaw += d * turnBlend; // frame-rate independent (was 0.192 of the rest per frame: twice as fast at 120 Hz as at 60 Hz)
      if (!e.ready || !e.baseGpu) continue;
      ready++;
      const m = e.models!;
      const fast = Math.hypot(e.toX - e.fromX, e.toY - e.fromY) > 1.5;
      let seqId = moving ? (fast && m.run >= 0 ? m.run : m.walk >= 0 ? m.walk : m.idle) : m.idle;
      let seq: Seq | undefined; let looping = true, start = e.seqStart;
      let actFrame = -1, actLoop = 0;
      if (e.action?.seq) {
        const as = e.action.seq, dt = Math.max(0, now - this.lastNow);
        if (moving && as.walkPrecedence === 3) e.action = { ...e.action, seq: undefined }; // client il.java: movement precedence 3 cancels it
        else if (moving && as.walkPrecedence === 1) e.action.start += dt; // precedence 1: paused while walking, resumes standing
        else if (now >= e.action.start && !moving) {
          const f = actionFrameAt(as, now - e.action.start);
          if (!f.done) { seq = as; seqId = e.action.id; looping = false; start = e.action.start; actFrame = f.frame; actLoop = f.loop; }
          else e.action = { ...e.action, seq: undefined }; // maxLoops reached: back to the render set (stand/walk/run)
        } else if (now >= e.action.start && actionFrameAt(as, now - e.action.start).done) e.action = { ...e.action, seq: undefined };
      }
      // the playing sequence's hand overrides replace the shield / weapon (client jaa.a uses the primary sequence only)
      const hands = !looping && seq && e.input.kind === 'player' && (seq.leftHand >= 0 || seq.rightHand >= 0) ? `${seq.leftHand},${seq.rightHand}` : NO_HANDS;
      let gpu = e.baseGpu;
      if (hands !== NO_HANDS) {
        const v = e.variants.get(hands);
        if (v === undefined) { e.variants.set(hands, null); void this.loadVariant(e, hands, seq!.leftHand, seq!.rightHand, e.gen); }
        else if (v) gpu = v;
      }
      if (gpu !== e.gpu) { e.gpu = gpu; e.lastFrame = -1; }
      if (!seq) seq = this.anims.seqIfLoaded(seqId);
      const key = `${seqId}:${looping ? 'l' : 'a'}`;
      if (key !== e.seqKey) { e.seqKey = key; e.seqStart = start = looping ? now : start; }
      if (!seq) continue;
      const { frame, loop } = actFrame >= 0 ? { frame: actFrame, loop: actLoop } : seqFrameAt(seq, now - (looping ? e.seqStart : start), looping);
      const fk = seqId * 1000 + frame;
      if (seq.sounds && frameSoundHook.sink) {
        // client lj.a: the frame's sound is requested each time the sequence enters the frame (also on every loop)
        const sk = `${e.seqKey}:${frame}:${loop}`;
        if (sk !== e.soundKey) { e.soundKey = sk; frameSoundHook.sink(seq, frame, { self: e.input.id === 'self', x: Math.floor(e.x + ((e.models?.size ?? 1) - 1) / 2), y: Math.floor(e.y + ((e.models?.size ?? 1) - 1) / 2), plane: e.input.plane ?? 0 }); }
      }
      if (fk === e.lastFrame) continue;
      if (focus && Math.hypot(e.x - focus.x, e.y - focus.y) > focus.r) continue; // out of reach: posed again when it comes back (lastFrame unchanged)
      e.lastFrame = fk;
      const fr = this.anims.frame(seq.frameIds[frame]);
      const gl = this.gl;
      if (fr && gpu.labels.length) {
        const alphaFrame = frameHasAlpha(fr) && !!gpu.mesh.faceSkins;
        if (alphaFrame && !gpu.ap) { const n = gpu.mesh.a.length, base = new Uint8Array(n); if (gpu.mesh.alphas) for (let i = 0; i < n; i++) base[i] = gpu.mesh.alphas[i] & 255; gpu.ap = { base, faceLabels: faceLabelsOf(gpu.mesh), alpha: new Uint8Array(n) }; }
        gpu.wantKey = fk; gpu.wantFrame = fr;
        if (!alphaFrame && !gpu.alphaLive) {
          // positions only: each distinct pose is uploaded once, a repeat re-points the VAO at its buffer (render/poseCache.ts)
          const owner = this.poseOwner(gpu.mesh); // shared by every actor drawing this model (same NPC type / appearance)
          let buf = cachedPose(owner, fk);
          if (!buf) { this.poseNow(gpu); buf = storePose(owner, fk, gpu.pos); this.stats.uploads++; }
          if (!buf) { buf = gpu.posVbo; gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, gpu.pos); } // cache full: stream it
          bindPositions(gl, gpu.vao, buf);
          continue;
        }
        this.poseNow(gpu, alphaFrame ? gpu.ap : undefined);
        const pos = gpu.pos;
        const alphaChanged = alphaFrame || gpu.alphaLive;
        if (alphaChanged) { // vertex alpha byte (offset 19): 255 = opaque, from the model's transparency byte (0 = opaque)
          const src = alphaFrame ? gpu.ap!.alpha : gpu.ap!.base, fo = gpu.faceOf, d = gpu.data;
          for (let o = 0; o < fo.length; o++) { const tr = src[fo[o]], a = tr === 0 ? 255 : 255 - tr; for (let k = 0; k < 3; k++) d[(o * 3 + k) * VERTEX_STRIDE + 19] = a; }
          gpu.alphaLive = alphaFrame;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, gpu.posVbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos); bindPositions(gl, gpu.vao, gpu.posVbo);
        if (alphaChanged) { gl.bindBuffer(gl.ARRAY_BUFFER, gpu.vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, gpu.data); }
        this.stats.uploads++;
      }
    }
    this.resolveStacks(now);
    this.stats.actors = this.entries.size; this.stats.ready = ready; this.lastNow = now;
  }

  /** Draw all ready actors for one pass (0 = opaque faces, 1 = alpha-blended faces) with the world program bound. */
  draw(pass: number, setModel: (x: number, y: number, z: number, yaw: number) => void) {
    const gl = this.gl;
    for (const e of this.entries.values()) {
      const g = e.gpu; if (!e.ready || !g || e.hidden) continue;
      const size = e.models!.size;
      const wx = (e.x + size / 2) * 128, wz = (e.y + size / 2) * 128;
      const ground = -this.scene.groundHeight(wx, wz);
      // RS model front is -z (toes at negative model z); GL z = -RS z, so the front is GL +z (south) at yaw 0 = orientation 0
      setModel(wx, ground, -wz, e.yaw);
      gl.bindVertexArray(g.vao);
      const op = g.opaqueCount;
      if (g.alphaLive) gl.drawArrays(gl.TRIANGLES, 0, g.vertexCount);
      else if (pass === 0 && op) gl.drawArrays(gl.TRIANGLES, 0, op);
      else if (pass === 1 && g.vertexCount > op) gl.drawArrays(gl.TRIANGLES, op, g.vertexCount - op);
    }
    gl.bindVertexArray(null);
  }

  /**
   * Particle emitters of actor models (client ec.Rc: the au system of a player / NPC, fed with the emitters of its transformed model every frame):
   * worn items with emitter faces (god halos 18744-18746, faithful shield 18747, dungeoneering master cape 19709/19710) and NPCs such as the
   * Pest Queen and the strykewyrms. Same placement as draw(): scene coordinates (x east, y down, z north).
   */
  emitParticles(ps: { moveEmitter(key: string, type: number, tri: number[]): void }) {
    const t = this.emitTri;
    for (const e of this.entries.values()) {
      const g = e.gpu; if (!e.ready || !g || e.hidden) continue;
      const em = g.mesh.emitters; if (!em) continue;
      this.ensurePose(g);
      const size = e.models!.size, wx = (e.x + size / 2) * 128, wz = (e.y + size / 2) * 128, ground = this.scene.groundHeight(wx, wz);
      const posed = g.posedKey !== -1, X = posed ? g.pose.x : g.mesh.x, Y = posed ? g.pose.y : g.mesh.y, Z = posed ? g.pose.z : g.mesh.z;
      const c = Math.cos(e.yaw), s = Math.sin(e.yaw), m = g.mesh;
      for (let i = 0; i < em.length; i++) {
        const f = em[i].face, vs = [m.a[f], m.b[f], m.c[f]];
        for (let k = 0; k < 3; k++) {
          const v = vs[k], x = X[v], z = -Z[v]; // GL axes, rotated by the world shader's yaw, then back to scene axes
          t[k * 3] = x * c + z * s + wx; t[k * 3 + 1] = Y[v] + ground; t[k * 3 + 2] = -(-x * s + z * c) + wz;
        }
        ps.moveEmitter(`a${String(e.input.id)}:${i}`, em[i].type, t);
      }
    }
  }
  private readonly emitTri = new Array<number>(9).fill(0);

  /** Tile position currently rendered for an actor (interpolated), for overlays such as hit splats and names. */
  positionOf(id: string | number): { x: number; y: number } | undefined { const e = this.entries.get(id); return e && { x: e.x, y: e.y }; }
  /** NPC head icon index (definition opcode 102, after transforms), or undefined. */
  headIconOf(id: string | number): number | undefined { return this.entries.get(id)?.headIcon; }
  /** Custom health-bar / timer-bar sprite groups (-1 = default) and the NPC/render-animation overrides for an actor. */
  barsOf(id: string | number): { hp: number; timer: number } | undefined { const b = this.entries.get(id)?.bars; return b && { hp: b.hp, timer: b.timer }; }
  /** Head anchor for overlays: centred tile position (interpolated) and model top above the ground in scene units (the original's `Jb`; 200 until the model has loaded). Fills `out`; false if the actor is unknown. */
  headOf(id: string | number, out: { x: number; y: number; top: number }): boolean {
    const e = this.entries.get(id); if (!e) return false;
    const m = e.models?.mesh;
    let t = e.topY;
    if (t === undefined && m) { let min = 0; for (let i = 0; i < m.y.length; i++) if (m.y[i] < min) min = m.y[i]; t = e.topY = -min; }
    const size = e.models?.size ?? 1;
    out.x = e.x + size / 2; out.y = e.y + size / 2; out.top = e.bars && e.bars.height !== -1 ? e.bars.height : (t ?? 200);   // ec.g: render animation height override (tl.G) wins
    return true;
  }
  /** Where `draw` places an actor: world-unit centre (x east, z north; GL z = -z), GL ground height and yaw (effects attach spot animations to it). */
  placementOf(id: string | number, out: { x: number; z: number; ground: number; yaw: number }): boolean {
    const e = this.entries.get(id); if (!e) return false;
    const size = e.models?.size ?? 1, wx = (e.x + size / 2) * 128, wz = (e.y + size / 2) * 128;
    out.x = wx; out.z = wz; out.ground = -this.scene.groundHeight(wx, wz); out.yaw = e.yaw;
    return true;
  }
  /** Current (posed) model bounds for picking, GL axes, with the placement used by `draw`; false while the model is not ready. */
  pickBody(id: string | number, out: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number; pc: number; yaw: number; ox: number; oy: number; oz: number; plane: number }): boolean {
    const e = this.entries.get(id); const g = e?.gpu; if (!e || !e.ready || !g || e.hidden) return false;
    this.ensurePose(g);
    const key = g.posedKey;
    if (e.pickKey !== key || !e.pickBounds) { e.pickKey = key; e.pickBounds = key >= 0 ? bodyFromVertices(g.pose.x, g.pose.y, g.pose.z) : bodyFromVertices(g.mesh.x, g.mesh.y, g.mesh.z); }
    Object.assign(out, e.pickBounds);
    const size = e.models!.size, wx = (e.x + size / 2) * 128, wz = (e.y + size / 2) * 128;
    out.yaw = e.yaw; out.ox = wx; out.oy = -this.scene.groundHeight(wx, wz); out.oz = -wz; out.plane = e.input.plane ?? 0;
    return true;
  }
  /** Diagnostics: current movement/facing/animation state of an actor. */
  debugOf(id: string | number) { const e = this.entries.get(id); return e && { x: e.x, y: e.y, toX: e.toX, toY: e.toY, yaw: e.yaw, targetYaw: e.targetYaw, seqKey: e.seqKey, frame: e.lastFrame, action: e.action && { id: e.action.id, version: e.action.version, start: e.action.start, loaded: !!e.action.seq }, hands: e.gpu !== e.baseGpu, models: e.models && { idle: e.models.idle, walk: e.models.walk, run: e.models.run, size: e.models.size }, ready: e.ready }; }
  /** Actors currently loading or failed (diagnostics). */
  get pending() { let n = 0; for (const e of this.entries.values()) if (!e.ready && !e.failed) n++; return n; }
}
