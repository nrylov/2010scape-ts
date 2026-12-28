/**
 * Animated actors (players and NPCs): models from the 623 cache (appearance / kits / worn items / NPC definitions),
 * skeletal-label animation. Movement, turning and the choice and timing of sequences run in the client's 20 ms cycles
 * (motion.ts); positions and headings are interpolated between the last two cycles for display. One dynamic vertex buffer
 * per actor, drawn with the world shader.
 */
import { cachedPose, storePose, bindPositions, type PoseOwner } from '../poseCache.ts';
import type { SceneCache, SceneData } from '../../scene/region.ts';
import { litMesh, type LocMesh } from '../../scene/region.ts';
import { hslPalette } from '../../scene/color.ts';
import { VERTEX_STRIDE, VertexWriter } from '../../scene/mesh.ts';
import type { MaterialTable } from '../../scene/materials.ts';
import type { TextureAtlas } from '../textures.ts';
import { ActorModels, parseAppearance } from './defs.ts';
import { faceOrder } from './faceOrder.ts';
import { budget } from '../budget.ts';
import { PLAYER_SHADOW, shadowMesh, type ShadowStyle } from './shadow.ts';
import { frameSoundHook } from '../../audio/frameSound.ts';
import type { Gait } from '../../audio/ambient.ts';
import type { NpcType } from '../../defs/npc.ts';
import { Animations, faceLabelsOf, frameHasAlpha, poseModel, skinLabels, tweenFrame, type AlphaPose, type Bas, type Frame, type PoseMerge, type Seq } from './anim.ts';
import { ActorMotion, NO_BAS, basSeqs, gaitOf, type MotionEnv, type MoveEvent, type RunCorners } from './motion.ts';
import { WalkRoutes } from '../../scene/walk-routes.ts';
import type { DecodedModel } from '../../scene/model.ts';
import { bodyFromVertices } from '../../pick/model.ts';

export interface ActorInput {
  id: string | number;
  kind: 'player' | 'npc';
  /** absolute world tile of the actor's south-west tile (integers, as sent by the server) */
  x: number; y: number; plane?: number;
  /** player appearance block (as received in the player-info appearance mask) */
  appearance?: Uint8Array;
  /** not drawn, picked or counted in a stack (`hiddenPlayer` in game/world.ts) */
  invisible?: boolean;
  npcId?: number;
  /** server animation mask; a new `version` restarts the animation even when the id repeats */
  animation?: { id: number; version: number; delay?: number; ids?: readonly number[] } | null;
  /** movement updates, oldest first (new ones have a higher seq); without them steps are derived from the change of x / y */
  moves?: readonly MoveEvent[];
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
  wantKey: number; wantFrame?: Frame; /** the frame is an action over the render sequence (interleave mask) */ wantMerge?: PoseMerge;
  labels: number[][]; pose: { x: Int32Array; y: Int32Array; z: Int32Array }; posedKey: number;
  /** face drawn at each corner triple (opaque faces first, then blended) */
  faceOf: Int32Array;
  /** faces drawn blended when unanimated; `prio` = element buffer in the original's all-faces priority order (built on the first transparency animation) */
  opaqueFaces: number; prio?: WebGLBuffer;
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
  models?: { mesh: DecodedModel; size: number; idle: number; walk: number; run: number; tilt?: { w: number; d: number; pitch: number; roll: number }; stackBb?: boolean; stackC?: boolean; stackL?: boolean; shadow?: ShadowStyle | null };
  /** character shadow, built the first time it is drawn (null: not yet) */
  shadow?: Gpu | null;
  /** stacked-tile rule (client.a/j/h): drawn last frame (client ib = false) / hidden this frame */
  shown?: boolean; hidden?: boolean;
  /** model drawn now: `baseGpu`, or a sequence hand-override variant of it */
  gpu?: Gpu; baseGpu?: Gpu;
  /** sequence hand overrides ("left,right") -> model built with them; null while loading or after a failure */
  variants: Map<string, Gpu | null>;
  // movement: `motion` holds the client state, x / y / yaw the interpolated placement, toX / toY the last tile of the path
  motion: ActorMotion; env: MotionEnv; lastMove: number;
  plane: number; x: number; y: number; toX: number; toY: number; yaw: number; targetYaw: number; lastFaceDir: number | null | undefined; lastFaceDirV?: number; lastFaceTile: string;
  // animation
  /** resolved NPC definition id (after transforms), whether it came from a transform chain, last re-check time */
  rid?: number; multi?: boolean; checked?: number; checking?: boolean;
  seqKey: string; lastFrame: number; /** tween cycle of the frame and of the render frame under it (0 = none) */ lastTween?: number;
  /** last animation mask; `seq` once it is loaded, undefined again when the animation has ended */
  action?: { id: number; version: number; start: number; seq?: Seq };
  /** animation masks waiting for their sequences, in order */
  waiting: { ids: readonly number[]; delay: number; cycle: number }[];
  headIcon?: number;
  /** overlay data of the actor's definition / render animation (client rb.o / rb.c, tl.r / tl.j / tl.G); -1 = none */
  bars?: { hp: number; timer: number; height: number };
  /** tile the walk routes were last prepared for */
  routeX?: number; routeY?: number;
  topY?: number; pickKey?: number; pickBounds?: ReturnType<typeof bodyFromVertices>;
}

const TICK_MS = 600, CYCLE_MS = 20;
/** Cycles run at most after a pause (hidden tab); longer catch-ups than MUTE_CYCLES play no frame sounds. */
const MAX_CYCLES = 500, MUTE_CYCLES = 25;
/** Pose keys: sequence * 1000 + frame (< 2^26); an action over a render sequence adds (that sequence's key + 1) * MERGED. */
const MERGED = 2 ** 26;
const yawOf = (h: number) => -(h - 16384 * Math.round(h / 16384)) * Math.PI / 8192;
const NO_HANDS = '';

export class ActorSystem {
  private readonly models: ActorModels;
  private readonly anims: Animations;
  private readonly routes: WalkRoutes;
  private entries = new Map<string | number, Entry>();
  /** client cycle (20 ms) the actors have been advanced to */
  private cycle = -1;
  private muted = false;
  private readonly vars = { varbit: (id: number) => this.scene.varbitValue(id), varp: (id: number) => this.scene.varpValue(id) };
  stats = { actors: 0, ready: 0, uploads: 0 };

  constructor(private readonly gl: WebGL2RenderingContext, cache: SceneCache, private readonly scene: SceneData, private readonly textures: TextureAtlas, private readonly materials?: MaterialTable) {
    this.models = new ActorModels(cache as any);
    this.anims = new Animations(cache);
    this.routes = new WalkRoutes(scene);
  }

  /** A graphic on an actor changed slot: with `seq` (a definition with opcode 10) it holds the actor's path while it plays from `startMs`. */
  holdBySpot(id: string | number, slot: number, seq = -1, startMs = 0) {
    const e = this.entries.get(id); if (!e) return;
    e.motion.spots[slot] = undefined;
    if (seq < 0) return;
    void this.anims.ensure(seq).then(s => {
      if (!s || this.entries.get(id) !== e) return;
      const start = Math.floor(startMs / CYCLE_MS);
      e.motion.spots[slot] = { seq, start, end: start + s.frameLengths.reduce((a, b) => a + b, 0) };
    });
  }

  /** Scans the wearable-item list ahead of the first worn item (every item group: seconds on a cold cache). */
  prefetchWearables() { void this.models.wearables().catch(() => {}); }
  /** NPC type (archive 18) as the actor models decode it. */
  npcType(id: number) { return this.models.npcType(id); }
  /** Sequence lookup of the motion state: undefined definitions count as empty (client: no frames). */
  private readonly seqOf = (id: number): Seq | null => this.anims.seqIfLoaded(id) ?? null;
  private readonly settled = (id: number) => id < 0 || this.anims.settled(id);

  private newEntry(a: ActorInput): Entry {
    const motion = new ActorMotion(a.x, a.y);
    if (a.kind === 'npc') motion.turnSpeed = 0; // known with the definition
    if (a.faceDirectionV == null && a.faceDirection != null && a.faceDirection >= 0) motion.setHeading(a.faceDirection << 3, true);
    const e: Entry = { input: a, ready: false, failed: false, key: undefined, gen: 0, variants: new Map(), motion, env: { seq: this.seqOf }, lastMove: a.moves?.length ? a.moves[a.moves.length - 1].seq : 0,
      plane: a.plane ?? 0, x: a.x, y: a.y, toX: a.x, toY: a.y, yaw: yawOf(motion.h), targetYaw: yawOf(motion.h), lastFaceDir: a.faceDirection, lastFaceTile: '', seqKey: '', lastFrame: -1, waiting: [] };
    e.env.sound = (seq, frame) => {
      if (!seq.sounds || this.muted || !e.ready || !frameSoundHook.sink) return;
      const o = ((e.models?.size ?? 1) - 1) / 2;
      frameSoundHook.sink(seq, frame, { self: e.input.id === 'self', x: Math.floor(e.x + o), y: Math.floor(e.y + o), plane: e.input.plane ?? 0 });
    };
    return e;
  }

  /** Runs the client cycles up to `now`, all actors in step (they face each other). */
  private advance(now: number) {
    const to = Math.floor(now / CYCLE_MS);
    if (this.cycle < 0 || to < this.cycle) this.cycle = to;
    this.muted = to - this.cycle > MUTE_CYCLES;
    this.cycle = Math.max(this.cycle, to - MAX_CYCLES);
    while (this.cycle < to) {
      this.cycle++;
      for (const e of this.entries.values()) {
        const m = e.motion;
        while (e.waiting.length && e.waiting[0].ids.every(this.settled)) { const w = e.waiting.shift()!; m.animate(w.ids, w.delay, this.seqOf, Math.max(0, this.cycle - w.cycle - 1)); }
        const target = e.input.faceTarget == null ? undefined : this.entries.get(e.input.faceTarget);
        m.facing = e.input.faceTarget != null;
        m.step(this.cycle, e.env, target && target !== e ? target.motion : undefined);
      }
    }
    this.muted = false;
  }

  /** Movement updates since the last call. */
  private applyMoves(e: Entry, a: ActorInput) {
    const m = e.motion, player = a.kind === 'player', plane = a.plane ?? 0;
    if (player && (e.routeX !== a.x || e.routeY !== a.y)) { e.routeX = a.x; e.routeY = a.y; this.routes.prepare(a.x, a.y); }
    const corners: RunCorners | undefined = player ? (from, to, size) => this.routes.corners(from, to, plane, size) : undefined;
    if (a.moves) {
      let fresh = 0; for (const v of a.moves) if (v.seq > e.lastMove) fresh++;
      if (fresh > 8) m.place(a.x, a.y); // after a pause: too far behind to walk
      else if (fresh) for (const v of a.moves) if (v.seq > e.lastMove) m.move(v, this.cycle, this.seqOf, corners);
      if (a.moves.length) e.lastMove = Math.max(e.lastMove, a.moves[a.moves.length - 1].seq);
      if (m.tileX !== a.x || m.tileY !== a.y) m.place(a.x, a.y);
    } else if (a.x !== m.tileX || a.y !== m.tileY) {
      const d = Math.max(Math.abs(a.x - m.tileX), Math.abs(a.y - m.tileY));
      if (d > 2 || (a.plane ?? 0) !== e.plane) m.place(a.x, a.y); else m.move({ x: a.x, y: a.y, type: d, moved: true }, this.cycle, this.seqOf, corners);
    }
    e.plane = a.plane ?? 0; e.toX = a.x; e.toY = a.y;
  }

  /** A new animation mask, or none any more (reset packet: the client clears the actor's animation). */
  private applyAnimation(e: Entry, a: ActorInput, now: number) {
    const an = a.animation;
    if (!an) { if (e.action) { e.action = undefined; e.waiting.length = 0; e.motion.stopAction(); } return; }
    if (e.action && e.action.id === an.id && e.action.version === an.version) return;
    const id = an.id === 0xffff ? -1 : an.id, delay = Math.max(0, an.delay ?? 0), ids = an.ids ?? [id, id, id, id];
    const act: NonNullable<Entry['action']> = e.action = { id: an.id, version: an.version, start: now + delay * CYCLE_MS };
    if (!e.waiting.length && ids.every(this.settled)) { act.seq = this.seqOf(id) ?? undefined; e.motion.animate(ids, delay, this.seqOf); }
    else e.waiting.push({ ids, delay, cycle: this.cycle });
    const gen = e.gen;
    for (const q of new Set(ids)) if (q >= 0) void this.anims.ensure(q).then(s => {
      if (q === id && e.action === act && e.waiting.length) act.seq = s;
      // load the hand-override model (emote hides the held weapon) before the first frame, so the weapon never flashes
      if (s && e.input.kind === 'player' && (s.leftHand >= 0 || s.rightHand >= 0) && e.input.appearance && this.alive(e, gen)) {
        const h = `${s.leftHand},${s.rightHand}`;
        if (!e.variants.has(h)) { e.variants.set(h, null); void this.loadVariant(e, h, s.leftHand, s.rightHand, gen); }
      }
    });
  }

  /** Replaces the actor set. Cheap to call every frame; unchanged actors keep their state. */
  setActors(list: readonly ActorInput[], now = performance.now()) {
    this.advance(now);
    const seen = new Set<string | number>();
    for (const a of list) {
      seen.add(a.id);
      let e = this.entries.get(a.id);
      const key = a.kind === 'player' ? a.appearance && Array.prototype.join.call(a.appearance, ',') : String(a.npcId);
      if (e && e.multi && (e.ready || (e.rid ?? 0) < 0) && now - (e.checked ?? 0) > 500 && !e.checking) {
        const en = e; en.checking = true; en.checked = now;
        void this.models.resolveNpcId(a.npcId!, this.vars).then(r => { if (r.id !== en.rid && this.entries.get(a.id) === en) this.reload(en); }).catch(() => {}).finally(() => { en.checking = false; });
      }
      if (!e) this.entries.set(a.id, e = this.newEntry(a));
      e.input = a;
      // An appearance change rebuilds the model in place (client: the player's model is simply re-assembled): the old
      // model stays drawn until the new one is ready, and position, facing and the playing animation are kept.
      if (e.key !== key && (a.kind === 'npc' || a.appearance)) { e.key = key; this.reload(e); }
      if (a.kind === 'npc') this.applyMoves(e, a); // NPC steps come before the masks, a flagged player's step after them
      if (a.faceDirectionV != null) {
        // Face-direction mask (client jc.a 0x10 / eu.a): stored as a pending heading and applied once the actor stands (Qc == 0).
        if (a.faceDirectionV !== e.lastFaceDirV) { e.lastFaceDirV = a.faceDirectionV; if (a.faceDirection != null && a.faceDirection >= 0) e.motion.faceHeading(a.faceDirection << 3); }
      } else if (a.faceDirection !== e.lastFaceDir) {
        e.lastFaceDir = a.faceDirection; // NPC add-block orientation: only used for a new NPC (un.t)
        if (a.kind === 'player' && a.faceDirection != null && a.faceDirection >= 0) e.motion.faceHeading(a.faceDirection << 3);
      }
      const ft = a.faceTile ? `${a.faceTile.x},${a.faceTile.y},${a.faceTile.v ?? 0}` : '';
      if (ft !== e.lastFaceTile) { e.lastFaceTile = ft; if (a.faceTile) e.motion.facePoint(a.faceTile.x, a.faceTile.y); }
      this.applyAnimation(e, a, now);
      if (a.kind === 'player') this.applyMoves(e, a);
    }
    for (const [id, e] of this.entries) if (!seen.has(id)) { this.freeEntry(e); this.entries.delete(id); }
  }

  private tweenSerial = 0;
  /** options 'Character shadows' (6010) and 'Idle animations' (6029: 0 few, 1 many, 2 all) */
  characterShadows = false;
  idleAnimations = 1;
  /** Frame `frame` of the sequence, `t` of its cycles towards frame `next` (-1: as it is). */
  private tweened(s: Seq, frame: number, next: number, t: number): Frame | undefined {
    const cur = this.anims.frame(s.frameIds[frame]), to = next < 0 ? undefined : this.anims.frame(s.frameIds[next]);
    return cur && to && t ? tweenFrame(cur, to, t, s.frameLengths[frame]) : cur;
  }

  private reload(e: Entry) { const gen = ++e.gen; void this.load(e, gen); }

  private alive(e: Entry, gen: number) { return e.gen === gen && this.entries.get(e.input.id) === e; }

  private async load(e: Entry, gen: number) {
    try {
      const a = e.input;
      let mesh: DecodedModel, size = 1, bas: Bas, turnSpeed = 256, slowTurns = true, flags: { stackBb: boolean; stackC: boolean; stackL: boolean } | undefined;
      let shadow: ShadowStyle | null = null;
      // the movement set's sequences load beside the model, not after it (basFor / ensure are cached: awaited again below)
      const warm = (renderAnim: number) => { if (renderAnim >= 0) void this.anims.basFor(renderAnim).then(b => b && Promise.all(basSeqs(b).map(s => this.anims.ensure(s)))).catch(() => {}); };
      if (a.kind === 'player') {
        warm(parseAppearance(a.appearance!).renderAnim);
        const p = await this.models.player(a.appearance!);
        mesh = p.mesh;
        if (p.npcId !== undefined) { const n = await this.models.npc(p.npcId); size = n.size; bas = await this.npcBas(n, p.renderAnim); }
        else bas = await this.anims.basFor(p.renderAnim) ?? { ...NO_BAS, idle: 808, walk: 819, run: 824 };
        e.bars = { hp: bas.hpBar, timer: bas.timerBar, height: bas.height };
        shadow = p.npcId !== undefined ? (await this.models.npc(p.npcId)).shadow ?? null : PLAYER_SHADOW;
      } else {
        const res = await this.models.resolveNpcId(a.npcId!, this.vars);
        if (!this.alive(e, gen)) return;
        e.rid = res.id; e.multi = res.multi; e.checked = performance.now();
        if (res.id < 0) { this.freeModels(e); e.ready = false; e.failed = true; e.headIcon = e.bars = undefined; return; } // invisible form
        void this.models.npcType(res.id).then(t => warm(t.renderAnim), () => {});
        const n = await this.models.npc(res.id);
        mesh = n.mesh; size = n.size; turnSpeed = n.turnSpeed << 3; slowTurns = n.rotates; e.headIcon = n.headIcon; flags = { stackBb: n.stackBb, stackC: n.stackC, stackL: n.stackL }; shadow = n.shadow ?? null;
        bas = await this.npcBas(n);
        e.bars = { hp: n.hpBarSprite !== undefined && n.hpBarSprite !== -1 ? n.hpBarSprite : bas.hpBar, timer: n.timerBarSprite !== undefined && n.timerBarSprite !== -1 ? n.timerBarSprite : bas.timerBar, height: bas.height };
      }
      // every sequence the set can choose: they share the frame groups of stand / walk / run almost always
      await Promise.all(basSeqs(bas).map(s => this.anims.ensure(s)));
      if (!this.alive(e, gen)) return;
      const gpu = await this.build(mesh);
      if (!this.alive(e, gen)) { this.freeGpu(gpu); return; }
      this.freeModels(e);
      const mo = e.motion; mo.setSize(size); mo.turnSpeed = turnSpeed; mo.slowTurns = slowTurns; mo.setBas(bas);
      Object.assign(e, { models: { mesh, size, idle: bas.idle, walk: bas.walk, run: bas.run, shadow: bas.noShadow ? null : shadow, ...(bas.tiltW || bas.tiltD ? { tilt: { w: bas.tiltW, d: bas.tiltD, pitch: bas.tiltPitch, roll: bas.tiltRoll } } : {}), ...flags }, gpu, baseGpu: gpu, variants: new Map(), lastFrame: -1, topY: undefined, pickKey: undefined, ready: true, failed: false });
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
    // draw order of the original's model (faceOrder.ts): material groups, blended faces last by priority
    const blend = (f: number) => lit.alpha[f] < 255;
    const order = faceOrder([...opaque, ...blended], blend, mesh.textures, mesh.priorities, this.materials);
    for (const f of order) for (let k = 0; k < 3; k++) {
      const i = f * 3 + k;
      w.vertex(lit.x[i], -lit.y[i], -lit.z[i], lit.nx[i], -lit.ny[i], -lit.nz[i], lit.unlit[i], lit.baked[i], lit.alpha[f], 255, lit.u[i], lit.v[i], lit.material[f], 0);
    }
    // corner order after sorting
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
    return { mesh, lit, data, vao, vbo, posVbo, pos, wantKey: -1, vertexCount: w.count, opaqueCount: opaque.length * 3, labels: skinLabels(mesh), pose: { x: new Int32Array(mesh.x.length), y: new Int32Array(mesh.y.length), z: new Int32Array(mesh.z.length) }, posedKey: -1, faceOf: Int32Array.from(order), opaqueFaces: opaque.length };
  }

  /** NPC render animation: NPC opcode 127 (623 stores it there), else `override`; missing sets leave the legacy stand / walk sequences. */
  private async npcBas(n: { standSeq: number; walkSeq: number; renderAnim: number }, override = -1): Promise<Bas> {
    return await this.anims.basFor(n.renderAnim >= 0 ? n.renderAnim : override) ?? { ...NO_BAS, idle: n.standSeq, walk: n.walkSeq };
  }

  /** Element order for a transparency-animated model: the original builds it with flag 0x100, so every face is sorted by priority. */
  private priorityIndices(g: Gpu) {
    const gl = this.gl, fo = g.faceOf, at = new Int32Array(g.mesh.a.length);
    for (let o = 0; o < fo.length; o++) at[fo[o]] = o;
    const order = faceOrder([...fo].sort((a, b) => a - b), f => at[f] >= g.opaqueFaces, g.mesh.textures, g.mesh.priorities, this.materials, true);
    const idx = new Uint32Array(order.length * 3);
    order.forEach((f, i) => { for (let k = 0; k < 3; k++) idx[i * 3 + k] = at[f] * 3 + k; });
    g.prio = gl.createBuffer()!;
    gl.bindVertexArray(g.vao); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.prio); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); gl.bindVertexArray(null);
  }
  private freeGpu(g: Gpu) { if (g.prio) this.gl.deleteBuffer(g.prio); this.gl.deleteVertexArray(g.vao); this.gl.deleteBuffer(g.vbo); this.gl.deleteBuffer(g.posVbo); }
  /** CPU pose of the wanted frame into `pose` / `pos` (the integer poseModel result every path uses). */
  private poseNow(g: Gpu, ap?: AlphaPose) {
    poseModel(g.mesh, g.wantFrame!, g.labels, g.pose, ap, g.wantMerge);
    g.posedKey = g.wantKey;
    const pos = g.pos, corner = g.lit.corner;
    for (let i = 0; i < corner.length; i++) { const v = corner[i], w = i * 3; pos[w] = g.pose.x[v]; pos[w + 1] = -g.pose.y[v]; pos[w + 2] = -g.pose.z[v]; }
  }
  /** Back to the unposed model (client: a model drawn without a sequence). */
  private unpose(g: Gpu) {
    const gl = this.gl, { pos, lit: { corner }, mesh: m } = g;
    g.wantFrame = g.wantMerge = undefined; g.wantKey = g.posedKey = -1;
    for (let i = 0; i < corner.length; i++) { const v = corner[i], w = i * 3; pos[w] = m.x[v]; pos[w + 1] = -m.y[v]; pos[w + 2] = -m.z[v]; }
    gl.bindBuffer(gl.ARRAY_BUFFER, g.posVbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos); bindPositions(gl, g.vao, g.posVbo);
    if (g.alphaLive) this.writeAlpha(g, g.ap!.base);
    g.alphaLive = false; this.stats.uploads++;
  }
  /** Vertex alpha byte (offset 19) of every face: 255 = opaque, from transparency bytes (0 = opaque). Sent only when one differs: many frames
   *  carry a transparency group without changing it. */
  private writeAlpha(g: Gpu, src: ArrayLike<number>) {
    const fo = g.faceOf, d = g.data, gl = this.gl; let dirty = false;
    for (let o = 0; o < fo.length; o++) { const a = 255 - src[fo[o]]; if (d[o * 3 * VERTEX_STRIDE + 19] !== a) { dirty = true; for (let k = 0; k < 3; k++) d[(o * 3 + k) * VERTEX_STRIDE + 19] = a; } }
    if (dirty) { gl.bindBuffer(gl.ARRAY_BUFFER, g.vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, d); }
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
    if (e.shadow) this.freeGpu(e.shadow);
    e.shadow = undefined;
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
    for (const e of this.entries.values()) { if (e.input.invisible) { e.hidden = true; e.shown = false; continue; } if (e.failed) { e.hidden = false; continue; } let l = planes.get(e.plane); if (!l) planes.set(e.plane, l = []); l.push(e); }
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
    this.advance(now);
    const part = Math.min(1, Math.max(0, now / CYCLE_MS - this.cycle));
    let ready = 0, players = 0;
    for (const e of this.entries.values()) if (e.input.kind === 'player') players++;
    // option 'Idle animations' (client.a()): few / many stop standing players animating once more than 50 / 200 are around
    const stillIdle = this.idleAnimations === 0 && players > 50 || this.idleAnimations === 1 && players > 200;
    for (const e of this.entries.values()) {
      const mo = e.motion, half = mo.size * 256;
      e.x = (mo.prevR + (mo.r - mo.prevR) * part - half) / 512; e.y = (mo.prevS + (mo.s - mo.prevS) * part - half) / 512;
      e.yaw = yawOf(mo.prevH + ((((mo.h - mo.prevH + 8192) & 0x3fff) - 8192) * part)); e.targetYaw = yawOf(mo.target);
      if (e.action?.seq && !e.waiting.length && !mo.playing) e.action.seq = undefined;
      if (!e.ready || !e.baseGpu) continue;
      ready++;
      // Shown (client rda / kfa.a): the action, unless delayed or suspended by movement, and the render sequence; a stand sequence gives way
      // to the action, any other is combined with it through the action's interleave mask (without one the action replaces it).
      const act = mo.acting ? this.seqOf(mo.action) : null, base = mo.seq !== -1 && !(mo.idle && (act || stillIdle && e.input.kind === 'player')) ? this.seqOf(mo.seq) : null;
      const seq = act ?? base;
      if (!seq) { e.seqKey = ''; e.lastFrame = -1; if (e.gpu?.wantFrame) this.unpose(e.gpu); continue; } // no stand sequence at all: the model as it is, not the last frame shown
      const seqId = act ? mo.action : mo.seq, frame = act ? mo.actionFrame : mo.frame < seq.frameIds.length ? mo.frame : 0;
      const under = act?.interleave && base ? base : null, underFrame = under && mo.frame < under.frameIds.length ? mo.frame : 0;
      // the playing sequence's hand overrides replace the shield / weapon (client jaa.a uses the primary sequence only)
      const hands = act && e.input.kind === 'player' && (seq.leftHand >= 0 || seq.rightHand >= 0) ? `${seq.leftHand},${seq.rightHand}` : NO_HANDS;
      let gpu = e.baseGpu;
      if (hands !== NO_HANDS) {
        const v = e.variants.get(hands);
        if (v === undefined) { e.variants.set(hands, null); void this.loadVariant(e, hands, seq.leftHand, seq.rightHand, e.gen); }
        else if (v) gpu = v;
      }
      if (gpu !== e.gpu) { e.gpu = gpu; e.lastFrame = -1; }
      e.seqKey = `${seqId}:${act ? 'a' : 'l'}`;
      const plain = seqId * 1000 + frame, fk = under ? (mo.seq * 1000 + underFrame + 1) * MERGED + plain : plain;
      // tweened sequences (op 15) move towards the next frame every client cycle; not on phones, where it would re-pose each cycle
      const smooth = !budget.lowMemory;
      const next = smooth && seq.tween ? (act ? mo.nextActionFrame(seq) : mo.nextBaseFrame(seq)) : -1, tt = next < 0 ? 0 : Math.min(255, act ? mo.actionTick : mo.baseTick);
      const unext = smooth && under?.tween ? mo.nextBaseFrame(under) : -1, utt = unext < 0 ? 0 : Math.min(255, mo.baseTick);
      const tween = tt + utt * 256;
      if (fk === e.lastFrame && tween === (e.lastTween ?? 0)) continue;
      if (focus && Math.hypot(e.x - focus.x, e.y - focus.y) > focus.r) continue; // out of reach: posed again when it comes back (lastFrame unchanged)
      e.lastFrame = fk; e.lastTween = tween;
      const fr = this.tweened(seq, frame, next, tt), ufr = under ? this.tweened(under, underFrame, unext, utt) : undefined;
      const gl = this.gl;
      if (fr && gpu.labels.length) {
        const merge = ufr ? { frame: ufr, mask: act!.interleave! } : undefined;
        const alphaFrame = (frameHasAlpha(fr) || (!!ufr && frameHasAlpha(ufr))) && !!gpu.mesh.faceSkins;
        if (alphaFrame && !gpu.ap) { const n = gpu.mesh.a.length, base = new Uint8Array(n); if (gpu.mesh.alphas) for (let i = 0; i < n; i++) base[i] = gpu.mesh.alphas[i] & 255; gpu.ap = { base, faceLabels: faceLabelsOf(gpu.mesh), alpha: new Uint8Array(n) }; }
        const pk = tween && !under ? fk + tt / 256 : fk; // pose key: each tween step is its own pose
        gpu.wantKey = tween && under ? -2 - this.tweenSerial++ : pk; gpu.wantFrame = fr; gpu.wantMerge = merge;
        if (!alphaFrame && !gpu.alphaLive) {
          // positions only: each distinct pose is uploaded once, a repeat re-points the VAO at its buffer (render/poseCache.ts)
          // Combinations of an action with the walk cycle hardly ever repeat: streamed, so they cannot fill the cache.
          const owner = this.poseOwner(gpu.mesh); // shared by every actor drawing this model (same NPC type / appearance)
          let buf = merge ? undefined : cachedPose(owner, pk);
          if (!buf) { this.poseNow(gpu); if (!merge) buf = storePose(owner, pk, gpu.pos); this.stats.uploads++; }
          if (!buf) { buf = gpu.posVbo; gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, gpu.pos); } // cache full: stream it
          bindPositions(gl, gpu.vao, buf);
          continue;
        }
        this.poseNow(gpu, alphaFrame ? gpu.ap : undefined);
        if (alphaFrame && !gpu.prio && gpu.mesh.priorities) this.priorityIndices(gpu);
        gl.bindBuffer(gl.ARRAY_BUFFER, gpu.posVbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, gpu.pos); bindPositions(gl, gpu.vao, gpu.posVbo);
        this.writeAlpha(gpu, alphaFrame ? gpu.ap!.alpha : gpu.ap!.base); gpu.alphaLive = alphaFrame;
        this.stats.uploads++;
      }
    }
    this.resolveStacks(now);
    this.stats.actors = this.entries.size; this.stats.ready = ready;
  }

  /**
   * Ground tilt of actors whose render animation has a box (client ec.a(IBIIII) after rda / kfa: the lowest corner of each side gives
   * pitch and roll, the lower diagonal pair the height; heights are RS y, down positive).
   */
  private tilt(e: Entry, wx: number, wz: number) {
    const t = e.models!.tilt!, c = Math.cos(-e.yaw), s = Math.sin(-e.yaw), w = t.w / 2, d = t.d / 2;
    const at = (x: number, z: number) => this.scene.groundHeight(wx + x * c + z * s, wz - x * s + z * c);
    const a = at(-w, -d), b = at(w, -d), cc = at(-w, d), dd = at(w, d);
    const angle = (rise: number, run: number, limit: number) => { const r = run ? Math.atan2(rise, run) : 0, max = limit * Math.PI / 8192; return max ? Math.max(-max, Math.min(max, r)) : r; };
    const out = this.tiltOut;
    out.pitch = angle(Math.min(a, b) - Math.min(cc, dd), t.d, t.pitch); out.roll = angle(Math.min(a, cc) - Math.min(b, dd), t.w, t.roll);
    out.lift = this.scene.groundHeight(wx, wz) - (Math.min(dd + a, cc + b) >> 1);
    return out;
  }
  private readonly tiltOut = { pitch: 0, roll: 0, lift: 0 };

  /** Draw all ready actors for one pass (0 = opaque faces, 1 = alpha-blended faces) with the world program bound. */
  draw(pass: number, setModel: (x: number, y: number, z: number, yaw: number, pitch?: number, roll?: number, lift?: number) => void, shadows = false) {
    const gl = this.gl; let tilted = false;
    if (shadows && pass === 1 && this.characterShadows && !budget.lowMemory) tilted = this.drawShadows(setModel);
    for (const e of this.entries.values()) {
      const g = e.gpu; if (!e.ready || !g || e.hidden) continue;
      const size = e.models!.size;
      const wx = (e.x + size / 2) * 128, wz = (e.y + size / 2) * 128;
      const ground = -this.scene.groundHeight(wx, wz);
      // RS model front is -z (toes at negative model z); GL z = -RS z, so the front is GL +z (south) at yaw 0 = orientation 0
      if (e.models!.tilt) { const t = this.tilt(e, wx, wz); setModel(wx, ground, -wz, e.yaw, t.pitch, t.roll, t.lift); tilted = true; }
      else setModel(wx, ground, -wz, e.yaw);
      gl.bindVertexArray(g.vao);
      const op = g.opaqueCount;
      if (g.alphaLive && g.prio) gl.drawElements(gl.TRIANGLES, g.vertexCount, gl.UNSIGNED_INT, 0);
      else if (g.alphaLive) gl.drawArrays(gl.TRIANGLES, 0, g.vertexCount);
      else if (pass === 0 && op) gl.drawArrays(gl.TRIANGLES, 0, op);
      else if (pass === 1 && g.vertexCount > op) gl.drawArrays(gl.TRIANGLES, op, g.vertexCount - op);
    }
    if (tilted) setModel(0, 0, 0, 0); // what is drawn next is not an actor
    gl.bindVertexArray(null);
  }

  /** The translucent discs under the actors (shadow.ts), placed and tilted like them; returns whether the tilt uniform was left set. */
  private drawShadows(setModel: (x: number, y: number, z: number, yaw: number, pitch?: number, roll?: number, lift?: number) => void): boolean {
    const gl = this.gl; let tilted = false;
    for (const e of this.entries.values()) {
      const style = e.models?.shadow;
      if (!e.ready || e.hidden || !style) continue;
      if (e.shadow === undefined) this.loadShadow(e, style);
      const g = e.shadow; if (!g) continue;
      const size = e.models!.size, wx = (e.x + size / 2) * 128, wz = (e.y + size / 2) * 128;
      const ground = -this.scene.groundHeight(wx, wz) + 2; // a little above the ground it would otherwise fight with
      if (e.models!.tilt) { const t = this.tilt(e, wx, wz); setModel(wx, ground, -wz, e.yaw, t.pitch, t.roll, t.lift); tilted = true; }
      else setModel(wx, ground, -wz, e.yaw);
      gl.bindVertexArray(g.vao); gl.drawArrays(gl.TRIANGLES, 0, g.vertexCount);
    }
    return tilted;
  }

  private loadShadow(e: Entry, style: ShadowStyle) {
    e.shadow = null;
    const { mesh, size } = e.models!, gen = e.gen;
    void this.build(shadowMesh(mesh, size, style)).then(g => {
      if (this.alive(e, gen) && e.shadow === null) e.shadow = g; else this.freeGpu(g);
    }).catch(err => console.warn('actor shadow failed', e.input.id, err));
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
  /** NPC definition with its form resolved from the live variables (null = invisible now). */
  async resolveNpcType(id: number): Promise<{ type: NpcType | null; multi: boolean }> {
    const r = await this.models.resolveNpcId(id, this.vars);
    return { type: r.id < 0 ? null : await this.models.npcType(r.id), multi: r.multi };
  }
  /** Where an actor makes its ambient sound (src/audio/ambient.ts): centre and size in 1/512 tiles, and its gait (ug.a). False if the actor is unknown. */
  soundPose(id: string | number, out: { r: number; s: number; size: number; gait: Gait }): boolean {
    const m = this.entries.get(id)?.motion; if (!m) return false;
    out.r = m.r; out.s = m.s; out.size = m.size << 8; out.gait = gaitOf(m.bas, m.seq, m.idle);
    return true;
  }
  /** NPC head icon index (definition opcode 102, after transforms), or undefined. */
  headIconOf(id: string | number): number | undefined { return this.entries.get(id)?.headIcon; }
  /** Custom health-bar / timer-bar sprite groups (-1 = default) and the NPC/render-animation overrides for an actor. */
  barsOf(id: string | number): { hp: number; timer: number } | undefined { const b = this.entries.get(id)?.bars; return b && { hp: b.hp, timer: b.timer }; }
  /** False when an NPC's current form is invisible (transform to -1): the original skips it in the scene, the picks and every overhead element (client.java:225, rg.a). */
  visible(id: string | number): boolean { const e = this.entries.get(id); return !!e && !(e.rid !== undefined && e.rid < 0); }
  /** Centred tile position (interpolated), also for an NPC in an invisible form (minimap hint markers, projectile targets). */
  centreOf(id: string | number, out: { x: number; y: number }): boolean {
    const e = this.entries.get(id); if (!e) return false;
    const size = e.models?.size ?? 1; out.x = e.x + size / 2; out.y = e.y + size / 2; return true;
  }
  /** Head anchor for overlays: centred tile position (interpolated) and model top above the ground in scene units (the original's `Jb`; 200 until the model has loaded). Fills `out`; false if the actor is unknown or invisible. */
  headOf(id: string | number, out: { x: number; y: number; top: number }): boolean {
    const e = this.entries.get(id); if (!e || !this.visible(id)) return false;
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
  debugOf(id: string | number) { const e = this.entries.get(id); return e && { x: e.x, y: e.y, toX: e.toX, toY: e.toY, yaw: e.yaw, targetYaw: e.targetYaw, seqKey: e.seqKey, frame: e.lastFrame % MERGED, /** render sequence under an interleaved action */ under: e.lastFrame >= MERGED ? Math.floor(Math.floor(e.lastFrame / MERGED - 1) / 1000) : -1, action: e.action && { id: e.action.id, version: e.action.version, start: e.action.start, loaded: !!e.action.seq }, hands: e.gpu !== e.baseGpu, models: e.models && { idle: e.models.idle, walk: e.models.walk, run: e.models.run, size: e.models.size }, ready: e.ready }; }
  /** Actors currently loading or failed (diagnostics). */
  get pending() { let n = 0; for (const e of this.entries.values()) if (!e.ready && !e.failed) n++; return n; }
}
