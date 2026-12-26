/**
 * Touch input layer (docs/MOBILE-PLAN.md): pointer events of touch/pen pointers on the stage run through the gesture machine; its actions become the synthetic mouse, wheel and camera
 * input a desktop player would produce, dispatched at the original client coordinates so Rs623Ui, scene picking and plugins see
 * ordinary events. Shell elements (data-mobile-shell) are never targets.
 */
import { GestureMachine, type Action, type TouchCtx, DEFAULT_GESTURES } from './gestures.ts';
import type { TouchFeedback } from './feedback.ts';

/** What is under a client point on the current surface (game or login screen). */
export interface TouchSurface {
  classify(x: number, y: number): TouchCtx;
  /** an original menu is open and (x, y) is outside it (a tap there only dismisses it) */
  outsideOpenMenu(x: number, y: number): boolean;
  menuOpen(): boolean;
  /** stage-space CSS size used to scale camera drags */
  viewSize(): { w: number; h: number };
  /** touch hit-slop: the client point a tap at (x, y) should land on instead, or null */
  snap?(x: number, y: number): { x: number; y: number } | null;
}
export interface TouchOptions {
  stage: HTMLElement;
  surface: () => TouchSurface | undefined;
  camera: (dYaw: number, dPitch: number, zoom: number) => void;
  /** camera drag direction: +1 = finger right turns like the Left arrow, finger down tilts like the Up arrow */
  invert?: () => { x: boolean; y: boolean };
  /** A finger tap or long press is about to act at (x, y): the shell opens or closes the keyboard; a returned point replaces the click's. */
  press?: (x: number, y: number, kind: 'click' | 'menu') => { x: number; y: number } | undefined;
  /** optional visual feedback (tap marker, long-press ring from the overlay pack) */
  feedback?: TouchFeedback;
}
type Mapper = (x: number, y: number) => { x: number; y: number };
/** Returns the point mapping of a magnifier as it is now (frozen for the whole gesture), or null when it shows nothing. */
type Remap = () => Mapper | null;

export const SHELL_ATTR = 'data-mobile-shell';
const WHEEL_STEP = 16;

export class TouchInput {
  readonly machine = new GestureMachine(DEFAULT_GESTURES);
  private readonly remaps = new WeakMap<Element, Remap>();
  /** remap captured at the first finger's down (a gesture stays on the surface it started on) */
  private remap: Mapper | null = null;
  private timer = 0;
  private leaveTimer = 0;
  private scrollAcc = 0;
  /** The pointer was moved onto the scrolled list for this gesture: the UI scrolls the widget under its last mouse position, which a finger never sets by itself. */
  private scrollHovered = false;
  /** raw client position of the latest touch event (feedback is drawn under the finger, not at the remapped point) */
  private finger = { x: 0, y: 0 };
  private readonly offs: (() => void)[] = [];
  /** last synthetic actions, for tests (window.__mobile.touch.log) */
  readonly log: string[] = [];

  constructor(private readonly o: TouchOptions) {
    const opts = { capture: true, passive: false } as AddEventListenerOptions;
    const on = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void) => { window.addEventListener(t, f as EventListener, opts); this.offs.push(() => window.removeEventListener(t, f as EventListener, opts)); };
    on('pointerdown', e => this.pointer(e, 'down'));
    on('pointermove', e => this.pointer(e, 'move'));
    on('pointerup', e => this.pointer(e, 'up'));
    on('pointercancel', e => { if (this.machine.active && e.pointerType !== 'mouse') this.run(this.machine.cancel()); });
    // no browser gestures, compatibility mouse events, text selection or callouts on the game surfaces
    const block = (e: TouchEvent) => { if (this.owns(e.target)) e.preventDefault(); };
    on('touchstart', block); on('touchmove', block); on('touchend', block);
    on('blur', () => { if (this.machine.active) this.run(this.machine.cancel()); });
  }

  /** A shell element whose touches are mapped back onto the interface (magnifier). */
  setRemap(el: Element, f: Remap) { this.remaps.set(el, f); }

  private owns(t: EventTarget | null): boolean {
    if (!(t instanceof Element)) return false;
    if (t.closest('input,textarea,select,button,[data-plugin-ui]')) return false;
    if (this.remapOf(t)) return true;
    return this.o.stage.contains(t);
  }
  private remapOf(t: Element): Remap | undefined { for (let e: Element | null = t; e; e = e.parentElement) { const r = this.remaps.get(e); if (r) return r; } return undefined; }

  private pointer(e: PointerEvent, kind: 'down' | 'move' | 'up') {
    if (e.pointerType === 'mouse') return;
    if (kind === 'down') {
      if (!this.owns(e.target)) return;
      if (this.machine.has(e.pointerId)) this.run(this.machine.cancel()); // its up never arrived: never stay stuck in an old gesture
      if (!this.machine.active) {
        const r = e.target instanceof Element ? this.remapOf(e.target) : undefined;
        this.remap = r ? r() : null;
        if (r && !this.remap) return; // a magnifier that has just been hidden: ignore the touch
        clearTimeout(this.leaveTimer); this.scrollAcc = 0; this.scrollHovered = false;
      }
    } else if (!this.machine.active) return;
    e.preventDefault();
    this.finger = { x: e.clientX, y: e.clientY };
    const p = this.map(e.clientX, e.clientY);
    const t = performance.now(), id = e.pointerId;
    const s = this.o.surface();
    if (kind === 'down') { const ctx = s ? s.classify(p.x, p.y) : 'ui'; this.log.push(`down:${ctx}`); this.run(this.machine.down(id, p.x, p.y, t, ctx)); }
    else if (kind === 'move') this.run(this.machine.move(id, p.x, p.y, t));
    else this.run(this.machine.up(id, p.x, p.y, t));
    this.arm();
    if (kind === 'down' && this.o.feedback) { const ms = this.machine.longPressIn(performance.now()); if (ms >= 0) this.o.feedback.press(e.clientX, e.clientY, ms); }
  }
  private map(x: number, y: number) { return this.remap ? this.remap(x, y) : { x, y }; }
  private arm() {
    clearTimeout(this.timer);
    const ms = this.machine.longPressIn(performance.now());
    if (ms >= 0) this.timer = window.setTimeout(() => { this.run(this.machine.tick(performance.now())); this.arm(); }, ms + 1);
  }

  /** Executes gesture actions as synthetic desktop input. */
  run(actions: Action[]) {
    const s = this.o.surface(), fx = this.o.feedback;
    for (const a of actions) {
      this.log.push(a.type);
      if (fx) { if (a.type === 'click' || (a.type === 'select' && s?.menuOpen() && !s.outsideOpenMenu(a.x, a.y))) fx.tap(this.finger.x, this.finger.y); else if (a.type === 'menu') fx.menu(this.finger.x, this.finger.y); else if (a.type !== 'hover') fx.cancel(); } if (this.log.length > 200) this.log.splice(0, 100);
      switch (a.type) {
        case 'hover': this.mouse('mousemove', a.x, a.y, 0, 0); break;
        case 'click':
          if (s?.outsideOpenMenu(a.x, a.y)) { this.o.press?.(a.x, a.y, 'menu'); this.mouse('mousemove', a.x, a.y, 0, 0); break; } // dismiss only, no world click
          { const q = this.o.press?.(a.x, a.y, 'click') ?? s?.snap?.(a.x, a.y); this.tapAt(q?.x ?? a.x, q?.y ?? a.y, false); } break;
        case 'select':
          this.mouse('mousemove', a.x, a.y, 0, 0); // far off the menu this already closes it
          // the menu owns a click while it is open (row, or dismiss); once it is gone there is nothing to click
          if (s?.menuOpen()) { this.o.press?.(a.x, a.y, 'menu'); this.tapAt(a.x, a.y, false); }
          break;
        case 'menu':
          this.o.press?.(a.x, a.y, 'menu');
          this.mouse('mousemove', a.x, a.y, 0, 0); this.mouse('mousedown', a.x, a.y, 2, 2); this.mouse('contextmenu', a.x, a.y, 2, 0); this.mouse('mouseup', a.x, a.y, 2, 0);
          try { navigator.vibrate?.(12); } catch { /* no haptics */ }
          break;
        case 'dragStart': this.mouse('mousemove', a.x, a.y, 0, 0); this.mouse('mousedown', a.x, a.y, 0, 1); break;
        case 'dragMove': this.mouse('mousemove', a.x, a.y, 0, 1); break;
        case 'dragEnd': this.mouse('mouseup', a.x, a.y, 0, 0); break;
        case 'camera': {
          const v = s?.viewSize() ?? { w: innerWidth, h: innerHeight }, inv = this.o.invert?.() ?? { x: false, y: false };
          // half a turn (1024 plugin units) per view width; the pitch range (256) over ~2/3 of the view height
          this.o.camera(a.dx * 1024 / Math.max(1, v.w) * (inv.x ? -1 : 1), a.dy * 384 / Math.max(1, v.h) * (inv.y ? -1 : 1), 1);
          break;
        }
        case 'zoom': this.o.camera(0, 0, a.factor); break;
        case 'scroll': {
          if (!this.scrollHovered) { this.scrollHovered = true; this.mouse('mousemove', a.x, a.y, 0, 0); }
          this.scrollAcc += a.dy;
          while (Math.abs(this.scrollAcc) >= WHEEL_STEP) { const up = this.scrollAcc > 0; this.scrollAcc += up ? -WHEEL_STEP : WHEEL_STEP; this.wheel(a.x, a.y, up ? -100 : 100); }
          break;
        }
        case 'end':
          if (this.scrollHovered) { this.scrollHovered = false; clearTimeout(this.leaveTimer); this.leaveTimer = window.setTimeout(() => { if (!this.machine.active && !this.o.surface()?.menuOpen()) this.o.stage.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false, clientX: -1, clientY: -1 })); }, 120); } // park the hover again
          break;
      }
    }
  }

  /** One left click at a client point (also used by the stone buttons), then the hover is parked as the finger is gone. */
  tapAt(x: number, y: number, viaShell = true) {
    clearTimeout(this.leaveTimer);
    this.mouse('mousemove', x, y, 0, 0); this.mouse('mousedown', x, y, 0, 1); this.mouse('mouseup', x, y, 0, 0);
    if (viaShell) this.log.push('tap');
    this.leaveTimer = window.setTimeout(() => { if (!this.machine.active && !this.o.surface()?.menuOpen()) this.o.stage.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false, clientX: -1, clientY: -1 })); }, 120);
  }

  /** Topmost game element at a client point, skipping shell elements (magnifiers, rails). */
  private targetAt(x: number, y: number): Element {
    for (const el of document.elementsFromPoint(x, y)) { if (el.closest(`[${SHELL_ATTR}]`)) continue; if (this.o.stage.contains(el)) return el; break; }
    return this.o.stage;
  }
  private mouse(type: string, x: number, y: number, button: number, buttons: number) {
    const ev = new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y, button, buttons, detail: type === 'mousedown' || type === 'mouseup' ? 1 : 0 });
    this.targetAt(x, y).dispatchEvent(ev);
  }
  private wheel(x: number, y: number, deltaY: number) {
    this.targetAt(x, y).dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, deltaY, deltaMode: 0 }));
  }
  dispose() { clearTimeout(this.timer); clearTimeout(this.leaveTimer); for (const f of this.offs) f(); }
}
