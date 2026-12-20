/**
 * Animated actors (players and NPCs): models from the 623 cache (appearance / kits / worn items / NPC definitions),
 * skeletal-label animation (idle / walk / run from the BAS set, server animation masks), movement interpolation between
 * the 600 ms server ticks and facing. One dynamic vertex buffer per actor, drawn with the world shader.
 */
import type { SceneCache, SceneData } from '../../scene/region.ts';
import { litMesh, type LocMesh } from '../../scene/region.ts';
import { hslPalette } from '../../scene/color.ts';
import { VERTEX_STRIDE, VertexWriter } from '../../scene/mesh.ts';
import type { MaterialTable } from '../../scene/materials.ts';
import type { TextureAtlas } from '../textures.ts';
import { ActorModels } from './defs.ts';
import { Animations, poseModel, seqFrameAt, skinLabels, type Bas, type Seq } from './anim.ts';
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
  animation?: { id: number; version: number } | null;
  /** RS orientation 0..2047 (0 = south, 512 = west); overrides the facing derived from movement while standing still */
  faceDirection?: number | null;
  /** id (as used in this list) of the actor being faced (server face-entity mask); turned towards while standing still */
  faceTarget?: string | number | null;
  /** tile to face (NPC face-tile mask) */
  faceTile?: { x: number; y: number } | null;
}

interface Entry {
  input: ActorInput; ready: boolean; failed: boolean;
  models?: { mesh: DecodedModel; size: number; idle: number; walk: number; run: number };
  lit?: LocMesh; data?: Uint8Array; vao?: WebGLVertexArrayObject; vbo?: WebGLBuffer; vertexCount: number; opaqueFirst: boolean;
  labels: number[][]; base: DecodedModel | null; pose?: { x: Int32Array; y: Int32Array; z: Int32Array };
  // movement
  x: number; y: number; fromX: number; fromY: number; toX: number; toY: number; moveStart: number; moveEnd: number; yaw: number; targetYaw: number; lastFaceDir: number | null | undefined; lastFaceTile: string;
  // animation
  /** resolved NPC definition id (after transforms), whether it came from a transform chain, last re-check time */
  rid?: number; multi?: boolean; checked?: number;
  seq?: Seq; seqKey: string; seqStart: number; action?: { id: number; version: number; start: number; seq?: Seq }; lastFrame: number;
}

const TICK_MS = 600;

export class ActorSystem {
  private readonly models: ActorModels;
  private readonly anims: Animations;
  private entries = new Map<string | number, Entry>();
  private readonly vars = { varbit: (id: number) => this.scene.varbitValue(id), varp: (id: number) => this.scene.varpValue(id) };
  stats = { actors: 0, ready: 0, uploads: 0 };

  constructor(private readonly gl: WebGL2RenderingContext, cache: SceneCache, private readonly scene: SceneData, private readonly textures: TextureAtlas, private readonly materials?: MaterialTable) {
    this.models = new ActorModels(cache as any);
    this.anims = new Animations(cache);
  }

  /** Replaces the actor set. Cheap to call every frame; unchanged actors keep their state. */
  setActors(list: readonly ActorInput[], now = performance.now()) {
    const seen = new Set<string | number>();
    for (const a of list) {
      seen.add(a.id);
      let e = this.entries.get(a.id);
      const key = a.kind === 'player' ? a.appearance && Array.prototype.join.call(a.appearance, ',') : String(a.npcId);
      if (e && e.multi && e.ready !== undefined && now - (e.checked ?? 0) > 500 && !(e as any).checking) {
        (e as any).checking = true; e.checked = now;
        void this.models.resolveNpcId(a.npcId!, this.vars).then(r => { if (r.id !== e!.rid) { this.free(e!); if (this.entries.get(a.id) === e) this.entries.delete(a.id); } }).catch(() => {}).finally(() => { (e as any).checking = false; });
      }
      if (e && (e as any).key !== key) { this.free(e); this.entries.delete(a.id); e = undefined; }
      if (!e) {
        e = { input: a, ready: false, failed: false, vertexCount: 0, opaqueFirst: true, labels: [], base: null, x: a.x, y: a.y, fromX: a.x, fromY: a.y, toX: a.x, toY: a.y, moveStart: 0, moveEnd: 0, yaw: 0, targetYaw: 0, lastFaceDir: undefined, lastFaceTile: '', seqKey: '', seqStart: now, lastFrame: -1 };
        (e as any).key = key;
        this.entries.set(a.id, e);
        if (a.kind === 'npc' || a.appearance) void this.load(e);
      }
      const dx = a.x - e.toX, dy = a.y - e.toY;
      if (dx || dy) {
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3 || (a.plane ?? 0) !== (e.input.plane ?? 0)) { e.x = e.fromX = a.x; e.y = e.fromY = a.y; e.moveEnd = 0; }
        else { e.fromX = e.x; e.fromY = e.y; e.moveStart = now; e.moveEnd = now + TICK_MS; e.targetYaw = Math.atan2(dx, -dy); }
        e.toX = a.x; e.toY = a.y;
      }
      if (a.faceDirection !== e.lastFaceDir) {
        e.lastFaceDir = a.faceDirection;
        if (a.faceDirection != null && a.faceDirection >= 0) { e.targetYaw = -a.faceDirection * Math.PI * 2 / 2048; if (!e.moveEnd) e.yaw = e.targetYaw; }
      }
      const ft = a.faceTile ? `${a.faceTile.x},${a.faceTile.y}` : '';
      if (ft !== e.lastFaceTile) {
        e.lastFaceTile = ft;
        if (a.faceTile) { const fx = a.faceTile.x - a.x, fy = a.faceTile.y - a.y; if (fx || fy) { e.targetYaw = Math.atan2(fx, -fy); if (e.moveEnd === 0 && e.yaw === 0) e.yaw = e.targetYaw; } }
      }
      if (a.animation && (!e.action || e.action.id !== a.animation.id || e.action.version !== a.animation.version) && a.animation.id !== 0xffff && a.animation.id >= 0) {
        const act = { id: a.animation.id, version: a.animation.version, start: now, seq: undefined as Seq | undefined };
        e.action = act;
        void this.anims.ensure(a.animation.id).then(s => { act.seq = s; });
      }
      e.input = a;
    }
    for (const [id, e] of this.entries) if (!seen.has(id)) { this.free(e); this.entries.delete(id); }
  }

  private async load(e: Entry) {
    try {
      const a = e.input;
      let mesh: DecodedModel, size = 1, idle = -1, walk = -1, run = -1;
      if (a.kind === 'player') {
        const p = await this.models.player(a.appearance!);
        mesh = p.mesh;
        if (p.npcId !== undefined) { const n = await this.models.npc(p.npcId); size = n.size; ({ idle, walk, run } = await this.npcSeqs(n, p.renderAnim)); }
        else { const bas = await this.anims.basFor(p.renderAnim); idle = bas?.idle ?? 808; walk = bas?.walk ?? 819; run = bas?.run ?? 824; }
      } else {
        const res = await this.models.resolveNpcId(a.npcId!, this.vars);
        e.rid = res.id; e.multi = res.multi; e.checked = performance.now();
        if (res.id < 0) { e.failed = true; return; } // invisible form
        const n = await this.models.npc(res.id);
        mesh = n.mesh; size = n.size; ({ idle, walk, run } = await this.npcSeqs(n));
      }
      await Promise.all([idle, walk, run].map(s => this.anims.ensure(s)));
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
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, S, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.BYTE, true, S, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, S, 16);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, S, 20);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 2, gl.FLOAT, false, S, 24);
      gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 2, gl.UNSIGNED_SHORT, false, S, 32);
      gl.bindVertexArray(null);
      Object.assign(e, { models: { mesh, size, idle, walk, run }, lit, data, vao, vbo, vertexCount: w.count, opaqueCount: opaque.length * 3, labels: skinLabels(mesh), base: mesh, pose: { x: new Int32Array(mesh.x.length), y: new Int32Array(mesh.y.length), z: new Int32Array(mesh.z.length) }, ready: true });
    } catch (err) { console.warn('actor load failed', e.input.id, err); e.failed = true; }
  }

  /** NPC stand/walk/run sequences: the BAS from NPC opcode 127 (623 stores them there), else the legacy stand/walk seq opcodes. */
  private async npcSeqs(n: { standSeq: number; walkSeq: number; renderAnim: number }, override = -1) {
    const bas = await this.anims.basFor(n.renderAnim >= 0 ? n.renderAnim : override);
    return { idle: bas && bas.idle >= 0 ? bas.idle : n.standSeq, walk: bas && bas.walk >= 0 ? bas.walk : n.walkSeq, run: bas?.run ?? -1 };
  }

  private free(e: Entry) { if (e.vao) this.gl.deleteVertexArray(e.vao); if (e.vbo) this.gl.deleteBuffer(e.vbo); }

  /** Advances movement + animation and uploads re-posed vertices. Call once per rendered frame. */
  update(now: number) {
    let ready = 0;
    for (const e of this.entries.values()) {
      // movement
      if (now < e.moveEnd) { const t = (now - e.moveStart) / (e.moveEnd - e.moveStart); e.x = e.fromX + (e.toX - e.fromX) * t; e.y = e.fromY + (e.toY - e.fromY) * t; }
      else { e.x = e.toX; e.y = e.toY; }
      const moving = now < e.moveEnd;
      if (!moving && e.input.faceTarget != null) {
        const t = this.entries.get(e.input.faceTarget);
        if (t && t !== e) {
          const sa = e.models?.size ?? 1, sb = t.models?.size ?? 1;
          const fx = (t.x + sb / 2) - (e.x + sa / 2), fy = (t.y + sb / 2) - (e.y + sa / 2);
          if (Math.abs(fx) > 0.01 || Math.abs(fy) > 0.01) e.targetYaw = Math.atan2(fx, -fy);
        }
      }
      let d = e.targetYaw - e.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      e.yaw += d * Math.min(1, 0.012 * 16);
      if (!e.ready) continue;
      ready++;
      const m = e.models!;
      const fast = Math.hypot(e.toX - e.fromX, e.toY - e.fromY) > 1.5;
      let seqId = moving ? (fast && m.run >= 0 ? m.run : m.walk >= 0 ? m.walk : m.idle) : m.idle;
      let seq: Seq | undefined; let looping = true, start = e.seqStart;
      if (e.action?.seq && !moving) {
        const f = seqFrameAt(e.action.seq, now - e.action.start, false);
        if (!f.done) { seq = e.action.seq; seqId = e.action.id; looping = false; start = e.action.start; }
        else e.action = { ...e.action, seq: undefined };
      }
      if (!seq) seq = this.anims.seqIfLoaded(seqId);
      const key = `${seqId}:${looping ? 'l' : e.action?.version}`;
      if (key !== e.seqKey) { e.seqKey = key; e.seqStart = start = looping ? now : start; }
      if (!seq) continue;
      const { frame } = seqFrameAt(seq, now - (looping ? e.seqStart : start), looping);
      const fk = seqId * 1000 + frame;
      if (fk === e.lastFrame) continue;
      e.lastFrame = fk;
      const fr = this.anims.frame(seq.frameIds[frame]);
      const gl = this.gl;
      if (fr && e.base && e.pose && e.labels.length) {
        poseModel(e.base, fr, e.labels, e.pose);
        (e as any).posedKey = fk;
        const f32 = new Float32Array(e.data!.buffer, e.data!.byteOffset, e.data!.byteLength >> 2), corner = e.lit!.corner;
        for (let i = 0; i < corner.length; i++) { const v = corner[i], w = i * 9; f32[w] = e.pose.x[v]; f32[w + 1] = -e.pose.y[v]; f32[w + 2] = -e.pose.z[v]; }
        gl.bindBuffer(gl.ARRAY_BUFFER, e.vbo!); gl.bufferSubData(gl.ARRAY_BUFFER, 0, e.data!);
        this.stats.uploads++;
      }
    }
    this.stats.actors = this.entries.size; this.stats.ready = ready;
  }

  /** Draw all ready actors for one pass (0 = opaque faces, 1 = alpha-blended faces) with the world program bound. */
  draw(pass: number, setModel: (x: number, y: number, z: number, yaw: number) => void) {
    const gl = this.gl;
    for (const e of this.entries.values()) {
      if (!e.ready || !e.vao) continue;
      const size = e.models!.size;
      const wx = (e.x + size / 2) * 128, wz = (e.y + size / 2) * 128;
      const ground = -this.scene.groundHeight(wx, wz);
      // RS model front is -z (toes at negative model z); GL z = -RS z, so the front is GL +z (south) at yaw 0 = orientation 0
      setModel(wx, ground, -wz, e.yaw);
      gl.bindVertexArray(e.vao);
      const op = (e as any).opaqueCount as number;
      if (pass === 0 && op) gl.drawArrays(gl.TRIANGLES, 0, op);
      else if (pass === 1 && e.vertexCount > op) gl.drawArrays(gl.TRIANGLES, op, e.vertexCount - op);
    }
    gl.bindVertexArray(null);
  }

  /** Tile position currently rendered for an actor (interpolated), for overlays such as hit splats and names. */
  positionOf(id: string | number): { x: number; y: number } | undefined { const e = this.entries.get(id); return e && { x: e.x, y: e.y }; }
  /** Head anchor for overlays: centred tile position (interpolated) and model top above the ground in scene units (the original's `Jb`; 200 until the model has loaded). Fills `out`; false if the actor is unknown. */
  headOf(id: string | number, out: { x: number; y: number; top: number }): boolean {
    const e = this.entries.get(id); if (!e) return false;
    const m = e.models?.mesh;
    let t = (e as any).topY as number | undefined;
    if (t === undefined && m) { let min = 0; for (let i = 0; i < m.y.length; i++) if (m.y[i] < min) min = m.y[i]; t = (e as any).topY = -min; }
    const size = e.models?.size ?? 1;
    out.x = e.x + size / 2; out.y = e.y + size / 2; out.top = t ?? 200;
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
    const e = this.entries.get(id); if (!e || !e.ready || !e.base || !e.pose) return false;
    const key: number = (e as any).posedKey ?? -1;
    if ((e as any).pickKey !== key || !(e as any).pickBounds) { (e as any).pickKey = key; (e as any).pickBounds = key >= 0 ? bodyFromVertices(e.pose.x, e.pose.y, e.pose.z) : bodyFromVertices(e.base.x, e.base.y, e.base.z); }
    Object.assign(out, (e as any).pickBounds);
    const size = e.models!.size, wx = (e.x + size / 2) * 128, wz = (e.y + size / 2) * 128;
    out.yaw = e.yaw; out.ox = wx; out.oy = -this.scene.groundHeight(wx, wz); out.oz = -wz; out.plane = e.input.plane ?? 0;
    return true;
  }
  /** Diagnostics: current movement/facing/animation state of an actor. */
  debugOf(id: string | number) { const e = this.entries.get(id); return e && { x: e.x, y: e.y, toX: e.toX, toY: e.toY, yaw: e.yaw, targetYaw: e.targetYaw, seqKey: e.seqKey, models: e.models && { idle: e.models.idle, walk: e.models.walk, run: e.models.run, size: e.models.size }, ready: e.ready }; }
  /** Actors currently loading or failed (diagnostics). */
  get pending() { let n = 0; for (const e of this.entries.values()) if (!e.ready && !e.failed) n++; return n; }
}
