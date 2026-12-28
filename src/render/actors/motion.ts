/**
 * Per-cycle (20 ms) actor state of the original 623 client: tile path and speed, turning, the render-animation (BAS) sequence that goes with
 * them, and the server (action) animation with its movement precedence. Ported method by method from the decompiled client; names in the
 * comments are the obfuscated ones (`ec` = actor, `kfa` = NPC, `rda` = player, `tl` = render animation, `wt` = sequence). No GL here.
 *
 * Per cycle (im.a): forced movement (rb.a, gf.a) or path step (pu.a) -> heading (eu.a, ec.d) -> render sequence (bs.a) -> action choice (cr.a)
 * -> frame advance (il.a). Positions are absolute, 512 units per tile, at the footprint centre; headings are 16384 per turn, 0 = south,
 * 4096 = west, 8192 = north.
 *
 * Not ported: lean while turning (tl.i / Z / y, tl.q / J / cb; no 623 render animation sets opcodes 31 / 33 / 34 / 36) and per-body-part
 * rotation and animations (ec.Rb / Jc / bc, tl opcodes 27 / 55; unused by the cache and by this server's update masks).
 */
import type { Bas, Seq } from './anim.ts';
import { Gait } from '../../audio/ambient.ts';

/** MoveEvent.type of an immediate placement (client jc.a: temporary move type 127). */
export const TELEPORT = 127;
/** Forced movement (player mask 0x2000): absolute start / end tiles, delays in cycles from arrival, side byte 0 north, 1 east, 2 south, 3 west. */
export interface ForceMove { startX: number; startY: number; endX: number; endY: number; start: number; end: number; direction: number }
/** One movement update of an actor, in arrival order. `type`: 0 crawl (half speed), 1 walk, 2 run, TELEPORT. */
export interface MoveEvent { seq: number; x: number; y: number; type: number; force?: ForceMove; /** the update also moves the actor (rda.Zc): no path is kept through the forced movement */ moved?: boolean }

/** A sequence that is loaded, or null when the cache has none (client: no frames). */
export type SeqLookup = (id: number) => Seq | null;
/** The turning tiles of a player's run step (scene/walk-routes.ts); undefined when the map is not known. */
export type RunCorners = (from: { x: number; y: number }, to: { x: number; y: number }, size: number) => readonly { x: number; y: number }[] | undefined;
export interface MotionEnv { seq: SeqLookup; /** a sequence entered a frame (lj.a) */ sound?: (seq: Seq, frame: number) => void }

export const NO_BAS: Bas = Object.freeze({
  idle: -1, walk: -1, run: -1, hpBar: -1, timerBar: -1, height: -1, crawl: -1, crawlBack: -1, crawlLeft: -1, crawlRight: -1, runBack: -1, runLeft: -1, runRight: -1,
  walkBack: -1, walkLeft: -1, walkRight: -1, standCcw: -1, standCw: -1, crawlCcw: -1, crawlCw: -1, runCcw: -1, runCw: -1, walkCcw: -1, walkCw: -1,
  turnAccel: 0, turnMax: 0, moveAccel: -1, idles: [], tiltW: 0, tiltD: 0, tiltPitch: 0, tiltRoll: 0,
});

/** Every sequence a render animation can choose. */
export function basSeqs(b: Bas): number[] {
  return [...new Set([b.idle, b.walk, b.run, b.crawl, b.crawlBack, b.crawlLeft, b.crawlRight, b.runBack, b.runLeft, b.runRight, b.walkBack, b.walkLeft, b.walkRight,
    b.standCcw, b.standCw, b.crawlCcw, b.crawlCw, b.runCcw, b.runCw, b.walkCcw, b.walkCw, ...b.idles.map(i => i[0])])].filter(i => i >= 0);
}
/** tl.b: the stand sequence, a weighted random one when the set lists several. */
export function pickIdle(b: Bas, rnd: () => number = Math.random): number {
  if (b.idle !== -1) return b.idle;
  let n = Math.floor(rnd() * b.idles.reduce((a, i) => a + i[1], 0));
  for (const [id, weight] of b.idles) { if (n < weight) return id; n -= weight; }
  return -1;
}
/** ug.a: the gait of a render sequence. */
export function gaitOf(b: Bas, seq: number, idle: boolean): Gait {
  if (seq === -1 || idle) return Gait.Stand;
  if (seq === b.run || seq === b.runBack || seq === b.runLeft || seq === b.runRight) return Gait.Run;
  return seq === b.crawl || seq === b.crawlBack || seq === b.crawlLeft || seq === b.crawlRight ? Gait.Crawl : Gait.Walk;
}
/** Client tl (CS2 4600, ot.java): the pose a render set shows on an interface, the heaviest listed stand sequence or else `idle`. */
export function readyAnim(b: Bas): number {
  let best = b.idle, weight = -1;
  for (const [id, w] of b.idles) if (w > weight) { best = id; weight = w; }
  return best;
}
const isIdle = (b: Bas, id: number) => id !== -1 && (id === b.idle || b.idles.some(i => i[0] === id));

/** Heading of a step direction, by the bits 1 north, 2 south, 4 east, 8 west (haa.b). */
const STEP_HEADING = [-1, 8192, 0, -1, 12288, 10240, 14336, -1, 4096, 6144, 2048];

/**
 * bs.a: the render sequence for a move type (-1 standing), the heading change of this cycle, the remaining turn, the movement direction and
 * whether the actor faces another one. -1 = none; `idle` = pick / keep a stand sequence.
 */
export function chooseBasSeq(b: Bas, moveType: number, turn: number, remaining: number, turning: number, facing: boolean, stepBits: number, heading: number): number | 'idle' {
  if (moveType === -1) {
    if (remaining === 0 && turning <= 25) return 'idle';
    if (turn < 0 && b.standCcw !== -1) return b.standCcw;
    return turn > 0 && b.standCw !== -1 ? b.standCw : b.walk;
  }
  const run = moveType === 2 && b.run !== -1, crawl = moveType === 0 && b.crawl !== -1;
  const ahead = run ? b.run : crawl ? b.crawl : b.walk;
  if (!facing || (remaining < 10240 && remaining > 2048)) {
    if (remaining === 0 && turning <= 25) return ahead;
    const s = turn < 0 ? (run ? b.runCcw : crawl ? b.crawlCcw : b.walkCcw) : turn > 0 ? (run ? b.runCw : crawl ? b.crawlCw : b.walkCw) : -1;
    return s !== -1 ? s : ahead;
  }
  // facing an actor while moving: the movement direction relative to the body
  const rel = (STEP_HEADING[stepBits] - heading) & 0x3fff;
  let s = -1;
  if (rel > 2048 && rel <= 6144) s = run ? b.runRight : crawl ? b.crawlRight : b.walkRight;
  else if (rel >= 10240 && rel < 14336) s = run ? b.runLeft : crawl ? b.crawlLeft : b.walkLeft;
  else if (rel > 6144 && rel < 10240) s = run ? b.runBack : crawl ? b.crawlBack : b.walkBack;
  return s !== -1 ? s : ahead;
}

export class ActorMotion {
  size = 1;
  bas: Bas = NO_BAS;
  /** ec.Bb: turn speed per cycle (NPC definition opcode 103 << 3; players 256); 0 = never turns */
  turnSpeed = 256;
  /** rb.sb (NPC opcode 109 clears it): slows down while turning into a step */
  slowTurns = true;
  /** ec.Nb is set: faces another actor (the target position is given to `step`) */
  facing = false;

  /** footprint centre (ec.r / ec.s) now and one cycle ago, heading (ec.Z.h) likewise */
  r = 0; s = 0; h = 0; prevR = 0; prevS = 0; prevH = 0;
  /** ec.O */ target = 0;
  private turnVel = 0;
  /** ec.Pb: cycles of uninterrupted turning */ private turning = 0;

  // path (ec.Wc / Tc / Mc / Qc): index 0 = newest tile
  private readonly px = new Int32Array(10); private readonly py = new Int32Array(10); private readonly pt = new Int8Array(10);
  /** ec.Qc */ steps = 0;
  /** ec.Nc: steps that were pending when the action began */ private actionSteps = 0;
  /** ec.Vc: cycles the action held the actor back (caught up at double speed) */ private held = 0;
  /** ec.Oc */ private speed = 0;
  private force?: ForceMove & { t0: number; t1: number };
  /** eb.V / pea.c of the last cycle */ private moveType = -1; private stepBits = 0;
  /** heading to take (rda.md) / point to face in half tiles (kfa.Xc, od) once standing */
  private pendingHeading = -1; private pendingPoint?: { x: number; y: number };

  // render sequence (ec.Tb / fb / Fb / zb)
  seq = -1; idle = false; frame = 0; private count = 0;
  // action (ec.oc / Wb / yb / vc / yc / hb)
  private ids: readonly number[] | null = null;
  action = -1; actionFrame = 0; private actionCount = 0; actionLoops = 0; private delay = 0;
  private late = 0;
  /** ec.Lb / Ob: the sequences of spot animations with definition opcode 10 (lca.i) on the actor, one per graphic slot; they hold the path */
  readonly spots: ({ seq: number; start: number; end: number } | undefined)[] = [];

  /** Progress of the shown frames for tweening: cycles spent in the frame (ec.zb / vc) and the frame that follows (ec.tb / W, -1 none). */
  get baseTick() { return this.count; }
  get actionTick() { return this.actionCount; }
  nextBaseFrame(s: Seq) { return this.frame + 1 < s.frameIds.length ? this.frame + 1 : 0; }
  nextActionFrame(s: Seq) {
    const n = s.frameIds.length; let f = this.actionFrame + 1;
    if (f >= n) { f -= s.loopOffset; if (this.actionLoops + 1 >= s.maxLoops || f < 0 || f >= n) return -1; }
    return f;
  }

  constructor(x: number, y: number) { this.place(x, y); }

  get tileX() { return this.px[0]; }
  get tileY() { return this.py[0]; }
  /** Standing on its tile with no step or forced movement left. */
  get still() { return this.steps === 0 && !this.force; }
  /** The action sequence is shown this cycle (Wb != -1, hb == 0). */
  get acting() { return this.action !== -1 && this.delay === 0; }

  private snapToTile() { this.r = this.prevR = this.px[0] * 512 + this.size * 256; this.s = this.prevS = this.py[0] * 512 + this.size * 256; }
  setSize(size: number) { if (size === this.size) return; const d = (size - this.size) * 256; this.size = size; this.r += d; this.s += d; this.prevR += d; this.prevS += d; }
  /** rda.a(-59): immediate placement. */
  place(x: number, y: number) { this.px[0] = x; this.py[0] = y; this.steps = this.actionSteps = this.held = 0; this.snapToTile(); }

  private pushTile(x: number, y: number, type: number) {
    if (this.steps < 9) this.steps++;
    for (let n = this.steps; n > 0; n--) { this.px[n] = this.px[n - 1]; this.py[n] = this.py[n - 1]; this.pt[n] = this.pt[n - 1]; }
    this.px[0] = x; this.py[0] = y; this.pt[0] = type;
  }
  /** rda.a / kfa.a: a step to a new tile. Stand precedence 1 ends the action. */
  move(e: Pick<MoveEvent, 'x' | 'y' | 'type' | 'force' | 'moved'>, now: number, seq: SeqLookup, corners?: RunCorners) {
    if (e.force) {
      this.force = { ...e.force, t0: now + e.force.start, t1: now + e.force.end };
      this.steps = e.moved ? 0 : 1; this.actionSteps = 0;
      if (!e.moved) return;
    }
    if (e.type === TELEPORT) { this.place(e.x, e.y); return; }
    if (this.action !== -1 && seq(this.action)?.standPrecedence === 1) this.stopAction();
    this.pendingHeading = -1;
    if (e.type === 2) {
      // dga.a: a run step is routed over the collision map and its corners are queued (also those of a one-tile diagonal run round a corner)
      const from = { x: this.px[0], y: this.py[0] }, dx = e.x - from.x, dy = e.y - from.y, found = corners?.(from, e, this.size);
      if (found) for (const c of found) this.pushTile(c.x, c.y, 2);
      // map not loaded: as on open ground, where a knight's move turns at the straight tile
      else if (Math.abs(dx) + Math.abs(dy) === 3 && dx && dy) this.pushTile(from.x + Math.trunc(dx / 2), from.y + Math.trunc(dy / 2), 2);
    }
    this.pushTile(e.x, e.y, e.type);
  }

  /** ec.a(byte, boolean, int): heading taken at once. */
  setHeading(h: number, force = false) { if (!force && !this.bas.turnAccel && !this.turnSpeed) return; this.target = h & 0x3fff; this.h = this.target; this.turnVel = 0; if (force) this.prevH = this.h; }
  /** ec.a(int, int): heading to turn to, the short way round. */
  private aim(h: number) {
    if (!this.bas.turnAccel && !this.turnSpeed) return;
    this.h &= 0x3fff; const d = (h - this.h) & 0x3fff; this.target = this.h + (d > 8192 ? d - 16384 : d);
  }
  private aimAt(dr: number, ds: number) { if (dr || ds) this.aim(0x3fff & Math.trunc(2607.5945876176133 * Math.atan2(dr, ds))); }
  faceHeading(h: number) { if (this.steps === 0) this.aim(h); else this.pendingHeading = h; }
  facePoint(x: number, y: number) { this.pendingPoint = { x, y }; }

  /** The model's definition was replaced (rda.a(un)): a stand sequence of another set is replaced. */
  setBas(b: Bas) { this.bas = b; if (this.seq === -1 || (this.idle && !isIdle(b, this.seq))) { this.seq = pickIdle(b); this.idle = this.seq !== -1; } }

  /** An animation is set: shown, delayed, suspended or about to be chosen. */
  get playing() { return this.action !== -1 || (this.ids !== null && this.ids.some(i => i !== -1)); }
  stopAction() { this.ids = null; this.action = -1; }
  /** nn.a / jfa.a: an animation mask (one id per move type: standing, crawl, walk, run). `late` = cycles spent loading the sequences. */
  animate(ids: readonly number[], delay: number, seq: SeqLookup, late = 0) {
    const old = this.ids, prio = (id: number) => (id === -1 ? 5 : seq(id)?.priority ?? 5);
    if (old && this.action !== -1 && old.every((id, i) => id === ids[i])) {
      const mode = seq(this.action)?.replayMode ?? 2;
      if (mode === 1) { this.actionFrame = this.actionCount = this.actionLoops = 0; this.late = late; }
      else if (mode === 2) this.actionLoops = 0;
    }
    if (!old || ids.every(id => id === -1) || ids.some((id, i) => old[i] === -1 || prio(id) >= prio(old[i]))) {
      const same = !!old && this.action !== -1 && ids.includes(this.action);
      this.ids = ids; this.delay = delay; if (!same) this.late = late;
    }
  }

  /** One client cycle. `face` = centre of the faced actor, if it is known. */
  step(now: number, env: MotionEnv, face?: { r: number; s: number }) {
    this.prevR = this.r; this.prevS = this.s; this.prevH = this.h;
    this.moveType = -1; this.stepBits = 0;
    const f = this.force;
    if (f && now < f.t0) this.approachForce(f, now);
    else if (f && now <= f.t1) this.forced(f, now, env);
    else { this.force = undefined; this.walk(env, now); }
    const turn = this.turn(face);
    const c = chooseBasSeq(this.bas, this.moveType, turn, (this.target - this.h) & 0x3fff, this.turning, this.facing, this.stepBits, this.h);
    if (c !== 'idle') { this.seq = c; this.idle = false; }
    else if (!this.idle || !isIdle(this.bas, this.seq)) { this.seq = pickIdle(this.bas); this.idle = this.seq !== -1; }
    if (this.ids) {
      const id = this.ids[this.moveType + 1];
      if (id !== this.action) {
        this.action = id; this.actionFrame = this.actionCount = this.actionLoops = 0; this.actionSteps = this.steps;
        if (id !== -1) { const s = env.seq(id); if (s) env.sound?.(s, 0); }
      }
    }
    this.advanceBase(env);
    for (; this.late > 0 && this.action !== -1; this.late--) this.advanceAction({ seq: env.seq }); // frames missed while the sequence was loading
    this.late = 0;
    this.advanceAction(env);
  }

  /** rb.a: glide to the start tile of a forced movement. */
  private approachForce(f: ForceMove & { t0: number }, now: number) {
    const n = f.t0 - now, c = this.size * 256;
    this.r += Math.trunc((f.startX * 512 + c - this.r) / n); this.s += Math.trunc((f.startY * 512 + c - this.s) / n);
    this.held = 0; this.aim([8192, 12288, 0, 4096][f.direction] ?? this.target);
  }
  /** gf.a: along the forced movement; with an animation that is not tweened the actor moves only when its frame changes. */
  private forced(f: ForceMove & { t0: number; t1: number }, now: number, env: MotionEnv) {
    const s = f.t1 !== now && this.acting ? env.seq(this.action) : null;
    if (!s || s.tween || s.frameLengths[this.actionFrame] < this.actionCount + 1) {
      const n = Math.max(1, f.t1 - f.t0), k = Math.min(n, now - f.t0), c = this.size * 256;
      this.r = Math.trunc(((f.endX * 512 + c) * k + (f.startX * 512 + c) * (n - k)) / n); this.s = Math.trunc(((f.endY * 512 + c) * k + (f.startY * 512 + c) * (n - k)) / n);
    }
    this.held = 0; const h = [8192, 12288, 0, 4096][f.direction]; if (h !== undefined) this.setHeading(h);
  }

  /** pu.a: advance along the path. */
  private walk(env: MotionEnv, now: number) {
    if (this.steps === 0) { this.held = 0; return; }
    if (this.acting) {
      // precedence 0 (the default without an interleave mask): the action plays on the spot and the path waits
      const s = env.seq(this.action);
      if (s && (this.actionSteps > 0 ? s.walkPrecedence : s.standPrecedence) === 0) { this.held++; return; }
    }
    for (const g of this.spots) {
      if (!g || now < g.start || now >= g.end) continue;
      const s = env.seq(g.seq);
      if (s && (this.actionSteps > 0 ? s.walkPrecedence : s.standPrecedence) === 0) { this.held++; return; }
    }
    const { r, s } = this, i = this.steps - 1, c = this.size * 256, tr = this.px[i] * 512 + c, ts = this.py[i] * 512 + c, type = this.pt[i];
    if (tr > r) this.aim(s < ts ? 10240 : s > ts ? 14336 : 12288);
    else if (tr < r) this.aim(s < ts ? 6144 : s > ts ? 2048 : 4096);
    else if (s < ts) this.aim(8192);
    else if (s > ts) this.aim(0);
    if (Math.abs(tr - r) > 1024 || Math.abs(ts - s) > 1024) { // too far to walk: placed
      this.r = this.prevR = tr; this.s = this.prevS = ts; this.setHeading(this.target); this.stepDone(); return;
    }
    let v = 16;
    if (this.slowTurns) {
      if (this.target !== this.h && !this.facing && this.turnSpeed !== 0) v = 8;
      if (this.steps > 2) v = 24;
      if (this.steps > 3) v = 32;
    } else { if (this.steps > 1) v = 24; if (this.steps > 2) v = 32; }
    if (this.held > 0 && this.steps > 1) { v = 32; this.held--; }
    if (type === 2) v <<= 1; else if (type === 0) v >>= 1;
    const a = this.bas.moveAccel;
    if (a !== -1) v = this.accelerate(a, v << 9, Math.max(Math.abs(tr - r), Math.abs(ts - s)) << 9);
    if (tr === r && ts === s) { this.stepDone(); return; }
    if (r < tr) { this.stepBits |= 4; this.r = Math.min(tr, r + v); } else if (r > tr) { this.stepBits |= 8; this.r = Math.max(tr, r - v); }
    if (s < ts) { this.stepBits |= 1; this.s = Math.min(ts, s + v); } else if (s > ts) { this.stepBits |= 2; this.s = Math.max(ts, s - v); }
    this.moveType = v < 32 ? type : 2;
    if (this.r === tr && this.s === ts) this.stepDone();
  }
  private stepDone() { if (this.actionSteps > 0) this.actionSteps--; this.steps--; }
  /** Speed ramp of render animations with opcode 37 (tl.M, ec.Oc). */
  private accelerate(a: number, max: number, left: number): number {
    const v = this.speed;
    if (this.steps !== 1) { if (v < max) this.speed = Math.min(max, v + a); else if (v > 0) this.speed = Math.max(0, v - a); }
    else {
      const sq = v * v;
      if (2 * a * left < sq) this.speed = Math.trunc(v / 2);
      else if (left < sq / 2) this.speed = Math.max(0, v - a);
      else if (v < max) this.speed = Math.min(max, v + a);
    }
    return Math.max(1, this.speed >> 9);
  }

  /** eu.a + ec.d: what to face, then one cycle of turning; returns the heading change. */
  private turn(face?: { r: number; s: number }): number {
    if (this.turnSpeed === 0) return 0;
    if (this.facing && face) this.aimAt(this.r - face.r, this.s - face.s);
    if (this.steps === 0 || this.held > 0) {
      if (this.pendingHeading !== -1) { this.aim(this.pendingHeading); this.pendingHeading = -1; }
      const p = this.pendingPoint; if (p) { this.pendingPoint = undefined; this.aimAt(this.r - p.x * 256, this.s - p.y * 256); }
    }
    const h0 = this.h, b = this.bas;
    if (b.turnAccel) this.ease(b.turnAccel, b.turnMax); else this.ease(this.turnSpeed, this.turnSpeed);
    const d = this.h - h0;
    if (d === 0) { this.turning = 0; this.h = this.target; this.turnVel = 0; } else this.turning++;
    return d;
  }
  /** nda.a: accelerate towards the target heading and brake in time. */
  private ease(accel: number, max: number) {
    const to = this.target, v0 = this.turnVel; let v = v0, go: boolean;
    if (this.h === to && v === 0) return;
    if (v === 0) {
      if (Math.abs(to - this.h) <= accel) { this.h = to; return; }
      go = true;
    } else {
      const brake = Math.trunc(v * v / (2 * accel));
      if (v > 0 && to > this.h) { const at = this.h + brake; go = to > at && at >= this.h; }
      else if (v < 0 && to < this.h) { const at = this.h - brake; go = to < at && at <= this.h; }
      else go = false;
    }
    if (go) {
      if (this.h >= to) { v -= accel; if (max !== 0 && v < -max) v = -max; } else { v += accel; if (max !== 0 && v > max) v = max; }
      if (v !== v0) {
        const brake = Math.trunc(v * v / (2 * accel));
        if (this.h >= to) { if (to < this.h && this.h - brake < to) v = v0; } else if (to < this.h + brake) v = v0;
      }
    } else if (v <= 0) v = Math.min(0, v + accel);
    else v = Math.max(0, v - accel);
    this.turnVel = v; this.h += (v + v0) >> 1;
  }

  /** il.a, first part: the render sequence. A change of sequence keeps the frame index. */
  private advanceBase(env: MotionEnv) {
    if (this.seq === -1) return;
    let s = env.seq(this.seq);
    if (!s || !s.frameIds.length) { this.seq = -1; this.idle = false; return; }
    this.count++;
    if (this.frame < s.frameIds.length && this.count > s.frameLengths[this.frame]) { this.frame++; this.count = 1; env.sound?.(s, this.frame); }
    if (this.frame >= s.frameIds.length) {
      this.frame = this.count = 0;
      if (this.idle) {
        this.seq = pickIdle(this.bas); if (this.seq === -1) { this.idle = false; return; }
        s = env.seq(this.seq); if (!s || !s.frameIds.length) { this.seq = -1; this.idle = false; return; }
      }
      env.sound?.(s, 0);
    }
  }
  /** il.a, action part: walk precedence 3 ends it and 1 suspends it while the steps it began with last. */
  private advanceAction(env: MotionEnv) {
    const walking = this.actionSteps > 0 && !this.force;
    if (this.action !== -1 && this.delay <= 1 && walking) {
      const k = env.seq(this.action)?.walkPrecedence;
      if (k === 3) this.stopAction(); else if (k === 1) this.delay = 2;
    }
    if (this.action !== -1 && this.delay === 0) {
      const s = env.seq(this.action);
      if (!s || !s.frameIds.length) this.stopAction();
      else {
        const n = s.frameIds.length;
        this.actionCount++;
        if (this.actionFrame < n && this.actionCount > s.frameLengths[this.actionFrame]) { this.actionFrame++; this.actionCount = 1; env.sound?.(s, this.actionFrame); }
        if (this.actionFrame >= n) {
          this.actionFrame -= s.loopOffset; this.actionLoops++;
          if (this.actionLoops >= s.maxLoops || this.actionFrame < 0 || this.actionFrame >= n) this.stopAction();
          else env.sound?.(s, this.actionFrame);
        }
      }
    }
    if (this.delay > 0) this.delay--;
  }
}
