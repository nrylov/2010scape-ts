/**
 * Touch feedback (docs/MOBILE-PLAN.md section 9): the optional overlay-pack sprites `tap-marker` (a brief pulse where a tap lands)
 * and `long-press-ring` (a ring that closes in while a finger is held until the context menu opens). Pure DOM overlays above the game;
 * without the pack nothing is drawn (the original client has no tap feedback), so the touch layer behaves exactly as before.
 */
import { overlaySprites } from '../cache/overlaySprites.ts';
import { SHELL_ATTR } from './touch.ts';

export interface TouchFeedback {
  /** a finger went down at a client point; a long press fires in `holdMs` */
  press(x: number, y: number, holdMs: number): void;
  /** the pending press ended without a menu (moved, lifted, cancelled) */
  cancel(): void;
  /** a tap landed */
  tap(x: number, y: number): void;
  /** the long press fired (menu opens) */
  menu(x: number, y: number): void;
}

/** Sprite scale on screen: the 26 px pack sprites are enlarged to a fingertip-sized target. */
const SCALE = 1.6;

export class PackFeedback implements TouchFeedback {
  private ring?: HTMLCanvasElement; private mark?: HTMLCanvasElement;
  private ringAnim?: Animation; private markAnim?: Animation;
  constructor() { this.warm(); }
  private el(name: string): HTMLCanvasElement | undefined {
    const src = overlaySprites.canvas(name); if (!src) return undefined;
    const c = document.createElement('canvas'); c.width = src.width; c.height = src.height; c.getContext('2d')!.drawImage(src, 0, 0);
    c.setAttribute(SHELL_ATTR, '');
    Object.assign(c.style, { position: 'fixed', zIndex: '60', pointerEvents: 'none', display: 'none', width: `${src.width * SCALE}px`, height: `${src.height * SCALE}px`, imageRendering: 'pixelated' });
    document.body.append(c); return c;
  }
  private place(c: HTMLCanvasElement, x: number, y: number) { c.style.left = `${x - parseFloat(c.style.width) / 2}px`; c.style.top = `${y - parseFloat(c.style.height) / 2}px`; c.style.display = 'block'; }
  press(x: number, y: number, holdMs: number) {
    this.cancel();
    const c = this.ring ??= this.el('long-press-ring'); if (!c) return;
    this.place(c, x, y);
    this.ringAnim = c.animate([{ transform: 'scale(1.9)', opacity: 0 }, { transform: 'scale(1)', opacity: 0.95 }], { duration: Math.max(1, holdMs), easing: 'linear', fill: 'forwards' });
  }
  cancel() { this.ringAnim?.cancel(); this.ringAnim = undefined; if (this.ring) this.ring.style.display = 'none'; }
  tap(x: number, y: number) {
    this.cancel();
    const c = this.mark ??= this.el('tap-marker'); if (!c) return;
    this.markAnim?.cancel(); this.place(c, x, y);
    this.markAnim = c.animate([{ transform: 'scale(.5)', opacity: 0.55 }, { transform: 'scale(1.25)', opacity: 0 }], { duration: 280, easing: 'ease-out', fill: 'forwards' });
    this.markAnim.onfinish = () => { c.style.display = 'none'; };
  }
  menu(x: number, y: number) {
    const c = this.ring; this.ringAnim?.cancel(); this.ringAnim = undefined; if (!c) return;
    this.place(c, x, y);
    const a = c.animate([{ transform: 'scale(1)', opacity: 0.95 }, { transform: 'scale(1.5)', opacity: 0 }], { duration: 220, easing: 'ease-out', fill: 'forwards' });
    a.onfinish = () => { c.style.display = 'none'; };
  }
  /** the pack arrived or changed: rebuild the elements lazily */
  reset() { this.cancel(); this.ring?.remove(); this.mark?.remove(); this.ring = this.mark = undefined; this.warm(); }
  /** canvas() decodes on first use and returns undefined meanwhile: start both decodes up front so the first touch already has its sprites */
  warm() { overlaySprites.canvas('long-press-ring'); overlaySprites.canvas('tap-marker'); }
  dispose() { this.reset(); }
}
