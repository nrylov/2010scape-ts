/**
 * What covers the 3D view while map squares load. Follows the original client (ld.c -> kv.a, client state 11):
 *  - the first scene after entering the world: black viewport ('full', bca.C) until everything in reach is built;
 *  - a new place (teleport, instance entered or left): the last picture stays with the small message box ('freeze') until the new squares are built;
 *  - a region rebuild while walking: the original redraws the box over a still picture on every rebuild; here the world keeps running and the
 *    missing squares appear when they are ready. The box is shown ('live') only when ground next to the player is missing.
 */
export type GateMode = 'none' | 'live' | 'freeze' | 'full';
export interface GateInput {
  x: number; y: number;
  /** the region is (or is about to be) an instance */
  dynamic: boolean;
  /** squares within `radius` tiles of the player that still have a level to mesh (default: everything in view) */
  missing(radius?: number): number;
  now: number;
}
/** A step longer than this is a teleport (running moves 2 tiles a tick; the server's walk catch-up stays far below). */
export const JUMP_TILES = 12;
/** Walking: missing ground closer than this shows the box. */
export const LIVE_BOX_TILES = 6;
/** Never hold a picture longer than this (a square that cannot load must not lock the player out). */
export const GATE_TIMEOUT_MS = 20000;
/** The position and the region packet of a teleport may be applied in either order: a jump counts for this long. */
export const JUMP_WINDOW_MS = 1500;

export class LoadingGate {
  mode: GateMode = 'full';
  /** regression counters: covers shown by kind, and region changes that needed none */
  readonly stats = { full: 1, freeze: 0, live: 0, timeouts: 0 };
  private since = -1;
  private jumpedAt = -Infinity;
  private last?: { x: number; y: number; dynamic: boolean };

  update(i: GateInput): GateMode {
    const l = this.last, moved = !!l && (Math.max(Math.abs(i.x - l.x), Math.abs(i.y - l.y)) > JUMP_TILES || l.dynamic !== i.dynamic);
    this.last = { x: i.x, y: i.y, dynamic: i.dynamic };
    if (this.since < 0) this.since = i.now;
    if (moved) this.jumpedAt = i.now;
    if (this.mode === 'full' || this.mode === 'freeze') {
      if (moved) this.since = i.now;
      if (i.missing() === 0) { this.jumpedAt = -Infinity; return this.set('none', i.now); }
      if (i.now - this.since >= GATE_TIMEOUT_MS) { this.stats.timeouts++; this.jumpedAt = -Infinity; return this.set('none', i.now); }
      return this.mode;
    }
    if (i.now - this.jumpedAt < JUMP_WINDOW_MS && i.missing() > 0) return this.set('freeze', i.now);
    return this.set(i.missing(LIVE_BOX_TILES) > 0 ? 'live' : 'none', i.now);
  }
  private set(m: GateMode, now: number): GateMode {
    if (m !== this.mode) { this.mode = m; this.since = now; if (m !== 'none') this.stats[m]++; }
    return m;
  }
}
