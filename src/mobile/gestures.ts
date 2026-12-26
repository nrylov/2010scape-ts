/**
 * Touch gesture state machine (docs/MOBILE-PLAN.md section 4). Pure: feed pointer downs/moves/ups and clock ticks, get desktop-style
 * actions back. The DOM glue (touch.ts) turns actions into synthetic mouse/wheel events and camera nudges.
 *
 * `ctx` classifies where the first finger went down: 'scene' (3D view: drag = camera), 'ui' (interface: drag = left-button drag),
 * 'scroll' (a list with a wheel handler: drag = wheel), 'menu' (an original menu is open: the finger tracks and a tap selects),
 * 'dismiss' (a menu is open and the finger landed outside it: the hover closes it, the rest of the gesture does nothing).
 */
export type TouchCtx = 'scene' | 'ui' | 'scroll' | 'menu' | 'dismiss';
export type Action =
  | { type: 'hover'; x: number; y: number }
  | { type: 'click'; x: number; y: number }
  /** release of a finger tracking an open menu: picks the row under it; anywhere else it only closes the menu, never clicks */
  | { type: 'select'; x: number; y: number }
  | { type: 'menu'; x: number; y: number }
  | { type: 'dragStart'; x: number; y: number }
  | { type: 'dragMove'; x: number; y: number }
  | { type: 'dragEnd'; x: number; y: number }
  | { type: 'camera'; dx: number; dy: number }
  | { type: 'zoom'; factor: number }
  | { type: 'scroll'; x: number; y: number; dy: number }
  | { type: 'end' };

export interface GestureOptions { longPressMs: number; slop: number }
export const DEFAULT_GESTURES: GestureOptions = { longPressMs: 450, slop: 10 };

type State = 'idle' | 'pending' | 'camera' | 'drag' | 'scroll' | 'held' | 'menuTrack' | 'two' | 'done';
interface Pt { x: number; y: number }

export class GestureMachine {
  state: State = 'idle';
  private ctx: TouchCtx = 'scene';
  private readonly pts = new Map<number, Pt>();
  private first = -1;
  private start: Pt = { x: 0, y: 0 };
  private last: Pt = { x: 0, y: 0 };
  private downAt = 0;
  private moved = false;
  private pinch = { dist: 0, mx: 0, my: 0 };
  constructor(readonly opts: GestureOptions = DEFAULT_GESTURES) {}

  get active() { return this.state !== 'idle'; }
  /** a pointer with this id is down (a second down for it means its up was lost) */
  has(id: number) { return this.pts.has(id); }

  down(id: number, x: number, y: number, t: number, ctx: TouchCtx): Action[] {
    this.pts.set(id, { x, y });
    if (this.state === 'idle') {
      this.first = id; this.ctx = ctx; this.start = { x, y }; this.last = { x, y }; this.downAt = t; this.moved = false;
      this.state = ctx === 'menu' ? 'menuTrack' : ctx === 'dismiss' ? 'done' : 'pending';
      return ctx === 'menu' || ctx === 'dismiss' ? [{ type: 'hover', x, y }] : [];
    }
    if (this.pts.size === 2 && this.state !== 'done') {
      const out: Action[] = [];
      // a second finger releases a left-button drag where it started (no accidental drop) and starts the two-finger gesture
      if (this.state === 'drag') out.push({ type: 'dragEnd', x: this.start.x, y: this.start.y });
      if (this.state === 'held' || this.state === 'menuTrack') { this.state = 'done'; return out; }
      this.state = 'two'; this.pinch = this.measure();
      return out;
    }
    return [];
  }

  move(id: number, x: number, y: number, _t: number): Action[] {
    const p = this.pts.get(id); if (!p) return [];
    p.x = x; p.y = y;
    switch (this.state) {
      case 'pending': {
        if (id !== this.first || Math.hypot(x - this.start.x, y - this.start.y) <= this.opts.slop) return [];
        this.moved = true;
        if (this.ctx === 'ui') { this.state = 'drag'; this.last = { x, y }; return [{ type: 'dragStart', x: this.start.x, y: this.start.y }, { type: 'dragMove', x, y }]; }
        if (this.ctx === 'scroll') { this.state = 'scroll'; const dy = y - this.start.y; this.last = { x, y }; return [{ type: 'scroll', x: this.start.x, y: this.start.y, dy }]; }
        this.state = 'camera'; const a: Action = { type: 'camera', dx: x - this.start.x, dy: y - this.start.y }; this.last = { x, y }; return [a];
      }
      case 'camera': { if (id !== this.first) return []; const a: Action = { type: 'camera', dx: x - this.last.x, dy: y - this.last.y }; this.last = { x, y }; return a.dx || a.dy ? [a] : []; }
      case 'scroll': { if (id !== this.first) return []; const dy = y - this.last.y; this.last = { x, y }; return dy ? [{ type: 'scroll', x: this.start.x, y: this.start.y, dy }] : []; }
      case 'drag': { if (id !== this.first) return []; this.last = { x, y }; return [{ type: 'dragMove', x, y }]; }
      case 'held': case 'menuTrack': {
        if (id !== this.first) return [];
        if (Math.hypot(x - this.start.x, y - this.start.y) > this.opts.slop) this.moved = true;
        this.last = { x, y }; return [{ type: 'hover', x, y }];
      }
      case 'two': {
        const m = this.measure(), out: Action[] = [];
        if (this.ctx === 'scene' && this.pinch.dist > 0 && m.dist > 0) { const f = m.dist / this.pinch.dist; if (Math.abs(f - 1) > 0.002) out.push({ type: 'zoom', factor: f }); }
        if (this.ctx !== 'scene') { const dy = m.my - this.pinch.my; if (dy) out.push({ type: 'scroll', x: m.mx, y: m.my, dy }); }
        this.pinch = m; return out;
      }
      default: return [];
    }
  }

  up(id: number, x: number, y: number, _t: number): Action[] {
    if (!this.pts.has(id)) return [];
    const p = this.pts.get(id)!; p.x = x; p.y = y;
    this.pts.delete(id);
    const out: Action[] = [];
    if (id === this.first) {
      switch (this.state) {
        case 'pending': out.push({ type: 'hover', x: this.start.x, y: this.start.y }, { type: 'click', x: this.start.x, y: this.start.y }); break;
        case 'drag': out.push({ type: 'dragEnd', x, y }); break;
        // a held finger that slid onto a menu row selects it (off the menu it cancels); released in place the menu stays open for a later tap
        case 'held': if (this.moved) out.push({ type: 'select', x, y }); break;
        case 'menuTrack': out.push({ type: 'select', x, y }); break;
        default: break;
      }
      if (this.state !== 'two') this.state = 'done';
    }
    if (this.state === 'two' && this.pts.size < 2) this.state = 'done';
    if (this.pts.size === 0) { this.state = 'idle'; this.first = -1; out.push({ type: 'end' }); }
    return out;
  }

  /** Pointer cancel / blur / rotation: releases a drag where it started, nothing is clicked. */
  cancel(): Action[] {
    const out: Action[] = [];
    if (this.state === 'drag') out.push({ type: 'dragEnd', x: this.start.x, y: this.start.y });
    const was = this.state;
    this.pts.clear(); this.state = 'idle'; this.first = -1;
    if (was !== 'idle') out.push({ type: 'end' });
    return out;
  }

  /** Clock: a finger held in place for longPressMs opens the menu (right click). */
  tick(t: number): Action[] {
    if (this.state !== 'pending' || t - this.downAt < this.opts.longPressMs) return [];
    this.state = 'held'; this.moved = false;
    return [{ type: 'hover', x: this.start.x, y: this.start.y }, { type: 'menu', x: this.start.x, y: this.start.y }];
  }
  /** Time (ms) until the pending long press fires, or -1. */
  longPressIn(t: number) { return this.state === 'pending' ? Math.max(0, this.opts.longPressMs - (t - this.downAt)) : -1; }

  private measure() {
    const v = [...this.pts.values()]; if (v.length < 2) return { dist: 0, mx: 0, my: 0 };
    const [a, b] = v; return { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }
}
