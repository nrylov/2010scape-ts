/**
 * Projectile flight and sequence timing, ported from the 623 client (`kh`, projectile entity; `le.a` per-cycle driver).
 * All lengths are 128-unit model space (the client's 512-unit scene tile / 4), heights point up, times are 20 ms client cycles.
 * Re-aiming each cycle at a moving target and the parabola for a given slope follow `kh.a(IIIII)V` and `kh.a(II)V` exactly.
 */
import type { Seq } from '../render/actors/anim.ts';

export const CYCLE_MS = 20;
/** client units of a slope step: 0.02454369 rad = pi / 128 */
export const SLOPE_RAD = 0.02454369;

export interface FlightInit {
  /** start tile centre (world units) and start height above the ground */
  x: number; z: number; startHeight: number;
  /** ground height (up) at the start tile centre */
  groundAtStart: number;
  /** cycle numbers: first visible cycle and the cycle the projectile reaches its target */
  startCycle: number; endCycle: number;
  /** 0..255 slope index (curve), -1 = straight line */
  slope: number;
  /** distance the projectile starts ahead of its source along the flight direction (world units) */
  offset: number;
  /** ground-following flight (packet flag): height = terrain + startHeight all the way */
  groundFollow: boolean;
}

export class Flight {
  /** current position (world x east, z north), height above sea (GL y), velocities per cycle */
  x: number; z: number; h: number;
  vx = 0; vz = 0; vh = 0; accel = 0; speed = 0;
  yaw = 0; pitch = 0;
  private started = false;
  /** last whole cycle advanced to */
  private cycle = 0;
  private readonly startCycle: number; private readonly endCycle: number; private readonly slope: number; private readonly follow: boolean; private readonly offset: number; private readonly startHeight: number;
  constructor(init: FlightInit) {
    this.x = init.x; this.z = init.z; this.h = init.groundAtStart + init.startHeight;
    this.startCycle = init.startCycle; this.endCycle = init.endCycle; this.slope = init.slope; this.follow = init.groundFollow; this.offset = init.offset; this.startHeight = init.startHeight;
    this.cycle = init.startCycle - 1;
  }
  get visibleFrom() { return this.startCycle; }
  get arrival() { return this.endCycle; }
  /** `kh.a(endZ, endX, endH, cycle)`: aim at a target point (height up, absolute) at `cycle`; the first call also moves the start by `offset`. */
  aim(tx: number, tz: number, th: number, cycle: number, groundAt: (x: number, z: number) => number) {
    if (!this.started) {
      const dx = tx - this.x, dz = tz - this.z, len = Math.hypot(dx, dz);
      if (len > 0) { this.x += this.offset * dx / len; this.z += this.offset * dz / len; }
      if (this.follow) this.h = groundAt(this.x, this.z) + this.startHeight;
    }
    const d = 1 + (this.endCycle - cycle);
    this.vz = (tz - this.z) / d; this.vx = (tx - this.x) / d;
    this.speed = Math.hypot(this.vx, this.vz);
    if (this.slope !== -1) {
      if (!this.started) this.vh = this.speed * Math.tan(SLOPE_RAD * this.slope);
      this.accel = 2 * (th - this.h - d * this.vh) / (d * d);
    } else this.vh = (th - this.h) / d;
  }
  /**
   * The `le.a` driver: once per whole cycle up to the arrival, re-aim at the target and move one cycle. Never call `aim`
   * with a fraction of a cycle: the remaining time then tends to zero and the arc turns straight down at impact.
   */
  advanceTo(cycle: number, tx: number, tz: number, th: number, groundAt: (x: number, z: number) => number) {
    const last = Math.min(Math.floor(cycle), this.endCycle);
    while (this.cycle < last) { this.aim(tx, tz, th, ++this.cycle, groundAt); this.step(1, groundAt); }
  }
  /** `kh.a(512, dt)`: advance `dt` cycles. */
  step(dt: number, groundAt: (x: number, z: number) => number) {
    this.x += this.vx * dt; this.z += this.vz * dt;
    if (this.follow) this.h = groundAt(this.x, this.z) + this.startHeight;
    else if (this.slope === -1) this.h += dt * this.vh;
    else { this.h += 0.5 * this.accel * dt * dt + dt * this.vh; this.vh += dt * this.accel; }
    this.started = true;
    this.yaw = Math.atan2(this.vx, -this.vz);
    this.pitch = Math.atan2(this.vh, this.speed);
  }
}

/**
 * Frame of a sequence that plays forever the way `kh`/loc animation do: after the last frame it returns to frame `length - loopOffset`
 * when that is a valid frame, else to 0. `elapsedMs` since the animation started.
 */
export function seqLoopFrame(s: Seq, elapsedMs: number): number {
  const n = s.frameIds.length; if (n <= 1) return 0;
  const len = (i: number) => Math.max(s.frameLengths[i], 1);
  let cycles = Math.floor(elapsedMs / CYCLE_MS);
  const loopStart = s.loopOffset >= 0 && s.loopOffset <= n ? n - s.loopOffset : 0;
  const start = loopStart >= 0 && loopStart < n ? loopStart : 0;
  let f = 0;
  for (let guard = 0; guard < 100000; guard++) {
    const l = len(f);
    if (cycles < l) return f;
    cycles -= l; f++;
    if (f >= n) { f = start; // guard against a zero-length loop body
      let loopLen = 0; for (let i = f; i < n; i++) loopLen += len(i);
      if (loopLen > 0) cycles %= loopLen; }
  }
  return f;
}

/** Frame of a sequence that plays once (spot animations): `done` once every frame length elapsed. */
export function seqOnceFrame(s: Seq, elapsedMs: number): { frame: number; done: boolean } {
  const n = s.frameIds.length; if (!n) return { frame: 0, done: true };
  let cycles = Math.floor(elapsedMs / CYCLE_MS);
  for (let f = 0; f < n; f++) {
    const l = Math.max(s.frameLengths[f], 1);
    if (cycles < l) return { frame: f, done: false };
    cycles -= l;
  }
  return { frame: n - 1, done: true };
}
