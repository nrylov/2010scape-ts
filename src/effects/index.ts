/**
 * World effects drawn through the actor model pipeline (same shader, lighting and texture atlas), all driven by the client's rules:
 *  - spot animations on actors (player masks 0x8 / 0x1000, NPC mask 0x800): `ec.a(IIIIZ)` / `rda`, raised by the mask height, once through the sequence;
 *  - tile spot graphics (SpotGraphic 101): `es.J` / `vr`;
 *  - projectiles (86): `rca.a` / `kh` / `le.a`, tracking the target entity every cycle;
 *  - ground item piles (GroundItemAdd/Remove/Update, ZoneClear): `kga`/`nj.a`/`k`, the three most valuable distinct items of a tile;
 *  - animated locs and ObjectAnim (16): see locs.ts.
 * Hint arrows are a 2D overlay (hintarrow.ts).
 */
import { QUALITY, type SceneRenderer } from '../render/index.ts';
import type { SceneCache } from '../scene/region.ts';
import type { ClientWorld, ProjectileEvent } from '../game/world.ts';
import { poseModel, type AlphaPose } from '../render/actors/anim.ts';
import { ModelInstance, groundMatrix, pitchMatrix } from './gpu.ts';
import { EffectLibrary, type SpotModel } from './library.ts';
import { CYCLE_MS, Flight, seqLoopFrame, seqOnceFrame } from './motion.ts';
import { AnimatedLocs } from './locs.ts';

type Pose = { x: Int32Array; y: Int32Array; z: Int32Array };
type SetModel = (x: number, y: number, z: number, yaw: number) => void;
interface Placed { inst: ModelInstance; x: number; y: number; z: number; yaw: number; /** particle emitter owner key, posed vertices (rest pose when absent) and GL-axis rotation of the instance */ key?: string; pose?: Pose; mat?: ArrayLike<number> }
/** transparency pose state of a template whose sequence animates face alpha */
function alphaPoseOf(t: { faceLabels?: number[][]; baseAlpha?: Uint8Array }): AlphaPose | undefined { return t.faceLabels && t.baseAlpha ? { base: t.baseAlpha, faceLabels: t.faceLabels, alpha: new Uint8Array(t.baseAlpha.length) } : undefined; }

/** posed copy of a spot-animation model */
interface Spot { model?: SpotModel; inst?: ModelInstance; pose?: Pose; ap?: AlphaPose; lastFrame: number; failed: boolean; /** pose holds the current frame (else the rest pose is drawn) */ posed?: boolean; mat?: ArrayLike<number>; key?: string }

interface ActorGraphic extends Spot { key: string; actorId: string; id: number; height: number; rotation: number; start: number; absentSince: number }
interface TileGraphic extends Spot { id: number; x: number; y: number; plane: number; height: number; rotation: number; start: number }
interface Shot extends Spot { flight: Flight; target: number; endHeight: number; endX: number; endZ: number; last: number; started: boolean; id: number; plane: number }
interface Pile { x: number; y: number; plane: number; items: { id: number; amount: number }[]; models: (ModelInstance | undefined)[]; building: boolean; stamp: number; /** GL placement of the pile (centre of the tile, slope lift) */ place?: { x: number; y: number; z: number } }

const MAX_SHOTS = 128, MAX_GRAPHICS = 256;

export class EffectSystem {
  readonly lib: EffectLibrary;
  private readonly actorGraphics = new Map<string, ActorGraphic>();
  private tileGraphics: TileGraphic[] = [];
  private shots: Shot[] = [];
  private piles = new Map<string, Pile>();
  private groundRev = -1; private groundPlane = -1;
  private readonly locs: AnimatedLocs;
  private placed: Placed[] = [];
  private tmp = { x: 0, z: 0, ground: 0, yaw: 0 };
  private serial = 0;
  private readonly tri = new Array<number>(9).fill(0);
  private head = { x: 0, y: 0, top: 0 };
  stats = { actorGraphics: 0, tileGraphics: 0, projectiles: 0, piles: 0, drawn: 0, locs: { entities: 0, ready: 0, drawn: 0 } };

  constructor(private readonly scene: SceneRenderer, private readonly world: ClientWorld, cache: SceneCache) {
    this.lib = new EffectLibrary(cache, scene.data, scene.textures, scene.data.options.materials);
    this.locs = new AnimatedLocs(scene.gl, scene.data, scene.textures, this.lib.anims);
  }

  /** Subscribes to the world's effect events. */
  attach() {
    const w = this.world;
    w.onGraphic = (npc, index, slot, id, height, delay, rotation) => this.actorGraphic(npc ? `n${index}` : index === w.index ? 'self' : `p${index}`, slot, id, height, delay, rotation);
    w.onSpotGraphic = (id, x, y, plane, height, delay, rotation) => this.tileGraphic(id, x, y, plane, height, delay, rotation);
    w.onProjectile = p => this.projectile(p);
    w.onObjectAnim = (x, y, plane, shape, rotation, anim) => this.objectAnim(x, y, plane, shape, anim);
  }

  // ---- events --------------------------------------------------------------------------------------------------
  private actorGraphic(actorId: string, slot: number, id: number, height: number, delay: number, _rotation: number) {
    const key = `${actorId}#${slot}`, old = this.actorGraphics.get(key);
    if (old) { old.inst?.free(); this.actorGraphics.delete(key); }
    this.scene.actors.holdBySpot(actorId, slot);
    if (id < 0) return;
    if (this.actorGraphics.size >= MAX_GRAPHICS) { const k = this.actorGraphics.keys().next().value!; this.actorGraphics.get(k)?.inst?.free(); this.actorGraphics.delete(k); }
    const now = performance.now();
    const g: ActorGraphic = { key, actorId, id, height, rotation: _rotation & 7, start: now + delay * CYCLE_MS, absentSince: 0, lastFrame: -1, failed: false };
    this.actorGraphics.set(key, g);
    void this.lib.spot(id).then(m => {
      g.model = m; if (!m?.tpl) g.failed = true; g.start = Math.max(g.start, performance.now());
      if (m?.def.holds && m.def.seq >= 0 && this.actorGraphics.get(key) === g) this.scene.actors.holdBySpot(actorId, slot, m.def.seq, g.start);
    });
  }
  private tileGraphic(id: number, x: number, y: number, plane: number, height: number, delay: number, rotation: number) {
    if (this.tileGraphics.length >= MAX_GRAPHICS) { this.tileGraphics.shift()?.inst?.free(); }
    const g: TileGraphic = { id, x, y, plane, height, rotation: rotation & 7, start: performance.now() + delay * CYCLE_MS, lastFrame: -1, failed: false };
    this.tileGraphics.push(g);
    void this.lib.spot(id).then(m => { g.model = m; if (!m?.tpl) g.failed = true; g.start = Math.max(g.start, performance.now()); });
  }
  private projectile(p: ProjectileEvent) {
    if (p.id === 0xffff) return;
    const w = this.world, now = performance.now(), cyc = now / CYCLE_MS;
    const f = p.fine; // half-tile projectiles (packets 104/20) carry exact positions
    const sx = f ? f.startX : p.x * 128 + 64, sz = f ? f.startZ : p.y * 128 + 64, ex = f ? f.endX : (p.x + p.dx) * 128 + 64, ez = f ? f.endZ : (p.y + p.dy) * 128 + 64;
    const g = (x: number, z: number) => -this.scene.data.groundHeight(x, z);
    const flight = new Flight({ x: sx, z: sz, startHeight: p.startHeight, groundAtStart: g(sx, sz), startCycle: cyc + p.delay, endCycle: cyc + p.arrival, slope: p.slope, offset: p.offset, groundFollow: p.flag });
    flight.aim(ex, ez, g(ex, ez) + p.endHeight, cyc + p.delay, g);
    if (this.shots.length >= MAX_SHOTS) this.shots.shift()?.inst?.free();
    const s: Shot = { flight, target: p.target, endHeight: p.endHeight, endX: ex, endZ: ez, last: 0, started: false, lastFrame: -1, failed: false, id: p.id, plane: p.plane };
    void w;
    this.shots.push(s);
    void this.lib.spot(p.id).then(m => { s.model = m; if (!m?.tpl) s.failed = true; });
  }
  private objectAnim(x: number, y: number, plane: number, shape: number, anim: number) {
    const now = performance.now();
    if (this.locs.setOverride(plane, x, y, shape, anim, now)) return;
    // a static loc: pull it out of the baked mesh (ObjectAnim of a loc without a default sequence) at once, then rebuild its level
    const data = this.scene.data, k = `${plane}:${x}:${y}:${shape <= 3 ? 0 : shape <= 8 ? 1 : shape <= 21 ? 2 : 3}`;
    if (data.animForce.has(k)) return;
    data.animForce.add(k);
    const level = data.levelOf(plane, x, y);
    void this.scene.patchTile(level, x, y).catch(() => {}).then(() => this.scene.buildLevel(x >> 6, y >> 6, level, true)).catch(e => console.warn('object animation rebuild', e));
  }

  /** world entity id of a projectile target (positive = NPC index + 1, negative = -(player index + 1)) */
  private targetActor(t: number): string | undefined {
    if (t > 0) return `n${t - 1}`;
    if (t < 0) { const i = -t - 1; return i === this.world.index ? 'self' : `p${i}`; }
    return undefined;
  }

  // ---- per frame -----------------------------------------------------------------------------------------------
  update(now: number) {
    const w = this.world, scene = this.scene, plane = w.plane, lib = this.lib, placed = this.placed; placed.length = 0;
    const ground = (x: number, z: number) => -scene.data.groundHeight(x, z);

    // actor graphics
    for (const [key, g] of this.actorGraphics) {
      if (g.failed) { g.inst?.free(); this.actorGraphics.delete(key); continue; }
      if (!scene.actors.placementOf(g.actorId, this.tmp)) { if (!g.absentSince) g.absentSince = now; else if (now - g.absentSince > 1500) { g.inst?.free(); this.actorGraphics.delete(key); } continue; }
      g.absentSince = 0;
      if (now < g.start || !g.model) continue;
      const alive = this.poseSpot(g, now, true);
      if (alive === 'done') { g.inst?.free(); this.actorGraphics.delete(key); continue; }
      if (g.inst && scene.actors.visible(g.actorId)) placed.push({ inst: g.inst, x: this.tmp.x, y: this.tmp.ground + g.height, z: -this.tmp.z, yaw: this.tmp.yaw - g.rotation * Math.PI / 4, key: g.key, pose: g.posed ? g.pose : undefined });
    }
    // tile graphics
    this.tileGraphics = this.tileGraphics.filter(g => {
      if (g.failed) { g.inst?.free(); return false; }
      if (now < g.start || !g.model) return true;
      if (g.model.def.seq < 0) { g.inst?.free(); return false; } // client vr: no sequence = finished at once
      const alive = this.poseSpot(g, now, true);
      if (alive === 'done') { g.inst?.free(); return false; }
      if (g.plane === plane && g.inst) { const wx = g.x * 128 + 64, wz = g.y * 128 + 64; placed.push({ inst: g.inst, x: wx, y: ground(wx, wz) + g.height / 4, z: -wz, yaw: -g.rotation * Math.PI / 4, key: g.key ??= `t${this.serial++}`, pose: g.posed ? g.pose : undefined }); }
      return true;
    });
    // projectiles
    const cyc = now / CYCLE_MS;
    this.shots = this.shots.filter(s => {
      if (s.failed) { s.inst?.free(); return false; }
      const f = s.flight;
      if (cyc > f.arrival + 1) { s.inst?.free(); return false; }
      if (cyc < f.visibleFrom) return true;
      const wasStarted = s.started;
      // re-aim at the tracked target every cycle (le.a), then advance
      const actor = this.targetActor(s.target);
      if (actor && scene.actors.centreOf(actor, this.head)) { s.endX = this.head.x * 128; s.endZ = this.head.y * 128; }
      f.aim(s.endX, s.endZ, ground(s.endX, s.endZ) + s.endHeight, Math.max(cyc, f.visibleFrom), ground);
      f.step(wasStarted ? Math.min(cyc - s.last, 5) : Math.max(0, cyc - f.visibleFrom), ground);
      s.last = cyc; s.started = true;
      if (!s.model) return true;
      this.poseShot(s, now);
      if (s.inst && s.plane === plane) placed.push({ inst: s.inst, x: f.x, y: f.h, z: -f.z, yaw: f.yaw, key: s.key ??= `s${this.serial++}`, pose: s.posed ? s.pose : undefined, mat: s.mat });
      return true;
    });
    this.updatePiles(now, plane);
    for (const p of this.piles.values()) { if (p.plane !== plane || !p.place) continue; for (const inst of p.models) if (inst) placed.push({ inst, x: p.place.x, y: p.place.y, z: p.place.z, yaw: 0 }); }
    // animated locs (world-space vertices, no origin)
    const fc = scene.freeCamera;
    this.locs.update(now, plane, fc ? { x: fc.x, z: fc.z } : undefined);
    void lib;
    this.emitParticles(placed);
    this.stats = { actorGraphics: this.actorGraphics.size, tileGraphics: this.tileGraphics.length, projectiles: this.shots.length, piles: this.piles.size, drawn: placed.length, locs: this.locs.stats };
  }

  /**
   * Particle emitters on spot-animation / projectile models (87 spot animations in the 623 cache: skill-cape emotes 812-835, the elemental
   * spells 2701-2736, strykewyrm attacks, ...): like the client's `au` of `ec` / `kh` / `vr` the emitter face of the posed, placed model is handed
   * to the scene particle system every frame in scene coordinates; emitters of models that are no longer drawn stop spawning.
   */
  private emitParticles(placed: Placed[]) {
    const ps = this.scene.particles;
    if (QUALITY[this.scene.quality].particles) for (const p of placed) {
      const base = p.inst.tpl.base, em = base.emitters; if (!em || !p.key) continue;
      const X = p.pose?.x ?? base.x, Y = p.pose?.y ?? base.y, Z = p.pose?.z ?? base.z, m = p.mat, c = Math.cos(p.yaw), s = Math.sin(p.yaw), t = this.tri;
      for (let i = 0; i < em.length; i++) {
        const f = em[i].face; if (f >= base.a.length) continue;
        const vs = [base.a[f], base.b[f], base.c[f]];
        for (let k = 0; k < 3; k++) {
          const v = vs[k];
          // ModelInstance.upload: GL axes (x, -y, -z), optional rotation, then the world shader's yaw and the placement origin; back to scene axes
          let x = X[v], y = -Y[v], z = -Z[v];
          if (m) { const nx = m[0] * x + m[1] * y + m[2] * z, ny = m[3] * x + m[4] * y + m[5] * z, nz = m[6] * x + m[7] * y + m[8] * z; x = nx; y = ny; z = nz; }
          const gx = x * c + z * s + p.x, gz = -x * s + z * c + p.z, gy = y + p.y;
          t[k * 3] = gx; t[k * 3 + 1] = -gy; t[k * 3 + 2] = -gz;
        }
        ps.moveEmitter(`${p.key}:${i}`, em[i].type, t);
      }
    }
  }

  /** Advances a spot animation once through its sequence; 'done' after the last frame. Allocates its GPU copy on first use. */
  private poseSpot(g: Spot & { start: number }, now: number, once: boolean): 'live' | 'done' {
    const m = g.model!; if (!m.tpl) return 'done';
    const seq = m.def.seq >= 0 ? this.lib.anims.seqIfLoaded(m.def.seq) : undefined;
    let frame = 0;
    if (m.def.seq >= 0) {
      if (!seq) return 'live'; // sequence still loading
      const r = once ? seqOnceFrame(seq, now - g.start) : { frame: seqLoopFrame(seq, now - g.start), done: false };
      if (r.done) return 'done';
      frame = r.frame;
    }
    if (!g.inst) { g.inst = new ModelInstance(this.scene.gl, m.tpl); g.pose = { x: new Int32Array(m.tpl.base.x.length), y: new Int32Array(m.tpl.base.y.length), z: new Int32Array(m.tpl.base.z.length) }; g.lastFrame = -1; g.ap = alphaPoseOf(m.tpl); }
    if (frame !== g.lastFrame) {
      g.lastFrame = frame;
      const fr = seq ? this.lib.anims.frame(seq.frameIds[frame]) : undefined;
      if (fr && (m.tpl.labels.length || g.ap)) { poseModel(m.tpl.base, fr, m.tpl.labels, g.pose!, g.ap); g.inst.upload(g.pose!, undefined, undefined, g.ap?.alpha); g.posed = true; } else { g.inst.upload(undefined, undefined, undefined, g.ap?.alpha); g.posed = false; }
    }
    return 'live';
  }
  private poseShot(s: Shot, now: number) {
    const m = s.model!; if (!m.tpl) return;
    const seq = m.def.seq >= 0 ? this.lib.anims.seqIfLoaded(m.def.seq) : undefined;
    if (m.def.seq >= 0 && !seq) return;
    if (!s.inst) { s.inst = new ModelInstance(this.scene.gl, m.tpl); s.pose = { x: new Int32Array(m.tpl.base.x.length), y: new Int32Array(m.tpl.base.y.length), z: new Int32Array(m.tpl.base.z.length) }; s.ap = alphaPoseOf(m.tpl); }
    const frame = seq ? seqLoopFrame(seq, now - s.flight.visibleFrom * CYCLE_MS) : 0;
    const fr = seq ? this.lib.anims.frame(seq.frameIds[frame]) : undefined;
    let pose: Pose | undefined;
    if (fr && (m.tpl.labels.length || s.ap)) { poseModel(m.tpl.base, fr, m.tpl.labels, s.pose!, s.ap); pose = s.pose; }
    s.posed = !!pose; s.mat = pitchMatrix(s.flight.pitch);
    s.inst.upload(pose, s.mat, undefined, s.ap?.alpha);
  }

  // ---- ground items ----------------------------------------------------------------------------------------------
  private updatePiles(now: number, plane: number) {
    const w = this.world;
    if (this.groundRev === w.groundRev && this.groundPlane === plane) return;
    this.groundRev = w.groundRev; this.groundPlane = plane;
    const byTile = new Map<string, { x: number; y: number; items: { id: number; amount: number }[] }>();
    for (const g of w.groundItems) {
      if (g.plane !== plane) continue;
      const k = `${g.x},${g.y}`; let t = byTile.get(k); if (!t) byTile.set(k, t = { x: g.x, y: g.y, items: [] });
      t.items.push({ id: g.id, amount: g.amount });
    }
    for (const [k, p] of this.piles) if (!byTile.has(k)) { for (const m of p.models) m?.free(); this.piles.delete(k); }
    for (const [k, t] of byTile) {
      const sig = t.items.map(i => `${i.id}x${i.amount}`).join(',');
      const old = this.piles.get(k);
      if (old && (old as any).sig === sig) continue;
      const stamp = (old?.stamp ?? 0) + 1;
      const pile: Pile = old ?? { x: t.x, y: t.y, plane, items: t.items, models: [], building: false, stamp };
      pile.stamp = stamp; pile.items = t.items; pile.plane = plane; (pile as any).sig = sig;
      this.piles.set(k, pile);
      void this.buildPile(pile, stamp);
    }
    void now;
  }
  /** The client shows the three most valuable distinct item ids of a tile (`kga`, `nj.a` ordering), all at the tile centre. */
  private async buildPile(pile: Pile, stamp: number) {
    try {
      const values = await Promise.all(pile.items.map(i => this.lib.pileValue(i.id, i.amount)));
      const order = pile.items.map((it, i) => ({ it, v: values[i], i })).sort((a, b) => b.v - a.v || a.i - b.i);
      const shown: { id: number; amount: number }[] = [];
      for (const o of order) { if (shown.some(s => s.id === o.it.id)) continue; shown.push(o.it); if (shown.length === 3) break; }
      const models = await Promise.all(shown.map(s => this.lib.itemModel(s.id, s.amount)));
      if (pile.stamp !== stamp || !this.piles.has(`${pile.x},${pile.y}`)) return;
      for (const m of pile.models) m?.free();
      // k.a: the models are tilted onto the terrain under their footprint (corners at +-V, V = largest model radius) and lifted so no corner sinks
      let V = 0; for (const m of models) if (m.tpl) { const b = m.tpl.base; for (let i = 0; i < b.x.length; i++) V = Math.max(V, Math.abs(b.x[i]), Math.abs(b.z[i])); }
      // the whole footprint is sampled on the heightmap of the pile's own tile (k.w: the plane above on a bridge deck)
      const data = this.scene.data, on = data.surfacePlane(pile.x, pile.y);
      const cx = pile.x * 128 + 64, cz = pile.y * 128 + 64, g = (x: number, z: number) => -data.surfaceHeight(on, x, z);
      const h11 = g(cx - V, cz - V), h14 = g(cx + V, cz - V), h17 = g(cx - V, cz + V), h20 = g(cx + V, cz + V), centre = g(cx, cz);
      const rise = V > 0 ? Math.atan2(Math.max(h20, h17) - Math.max(h11, h14), 2 * V) : 0, roll = V > 0 ? Math.atan2(Math.max(h20, h14) - Math.min(h11, h17), 2 * V) : 0;
      const lift = Math.max(h20 + h11, h14 + h17) / 2 - centre;
      pile.place = { x: cx, y: centre + lift + 2.5, z: -cz };
      const mat = groundMatrix(rise, roll);
      pile.models = models.map(m => { if (!m.tpl) return undefined; const inst = new ModelInstance(this.scene.gl, m.tpl); inst.upload(undefined, mat); return inst; });
    } catch (e) { console.warn('ground pile', e); }
  }
  /** Diagnostics: live effect placements (GL coordinates). */
  debug() {
    return { placed: this.placed.map(p => [Math.round(p.x), Math.round(p.y), Math.round(p.z), +p.yaw.toFixed(2)]), shots: this.shots.map(s => ({ id: s.id, x: Math.round(s.flight.x), z: Math.round(s.flight.z), h: Math.round(s.flight.h), yaw: +s.flight.yaw.toFixed(2), pitch: +s.flight.pitch.toFixed(2), ready: !!s.inst, cyc: +(performance.now() / CYCLE_MS).toFixed(0), from: +s.flight.visibleFrom.toFixed(0), to: +s.flight.arrival.toFixed(0) })), graphics: [...this.actorGraphics.values()].map(g => [g.key, g.id, g.height, !!g.model, !!g.inst]) };
  }
  /** Diagnostics: shown pile contents. */
  pileAt(x: number, y: number) { const p = this.piles.get(`${x},${y}`); return p && { items: p.items, models: p.models.filter(Boolean).length }; }

  // ---- drawing ---------------------------------------------------------------------------------------------------
  /** Draws one pass (0 opaque, 1 blended) with the world program bound; world-space locs go first with an identity placement. */
  draw(pass: number, setModel: SetModel) {
    const gl = this.scene.gl;
    if (this.locs.draws.length) this.locs.drawAll(pass, setModel);
    for (const p of this.placed) { if (!p.inst.hasPass(pass)) continue; setModel(p.x, p.y, p.z, p.yaw); p.inst.draw(pass); }
    gl.bindVertexArray(null);
  }

  dispose() {
    for (const g of this.actorGraphics.values()) g.inst?.free();
    for (const g of this.tileGraphics) g.inst?.free();
    for (const s of this.shots) s.inst?.free();
    for (const p of this.piles.values()) for (const m of p.models) m?.free();
    this.locs.dispose();
    this.actorGraphics.clear(); this.tileGraphics = []; this.shots = []; this.piles.clear();
  }
}
