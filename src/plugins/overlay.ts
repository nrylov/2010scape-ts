import type { ActorRef, OverlayGraphics, TextStyle } from './api.ts';
import type { PluginManager } from './manager.ts';

/** The scene functions the overlay needs (SceneRenderer satisfies this). */
export interface OverlayScene {
  tileToScreen(tileX: number, tileY: number, height?: number, tile?: { x: number; y: number }): { x: number; y: number } | undefined;
  actors: { headOf(id: string, out: { x: number; y: number; top: number }): boolean };
}
export const actorId = (a: ActorRef) => a.local ? 'self' : a.kind === 'npc' ? `n${a.index}` : `p${a.index}`;

/** Builds the per-frame graphics object. `toNative` converts the scene's CSS-pixel projection to overlay pixels. */
export function makeGraphics(ctx: CanvasRenderingContext2D, width: number, height: number, scene: OverlayScene, toNative: number): OverlayGraphics {
  const p = (x: number, y: number, h = 0, tile?: { x: number; y: number }) => { const r = scene.tileToScreen(x, y, h, tile); return r && { x: r.x * toNative, y: r.y * toNative }; };
  const head = { x: 0, y: 0, top: 0 };
  const g: OverlayGraphics = {
    ctx, width, height,
    tileToScreen: p,
    tileCenterToScreen: (x, y, h = 0) => p(x + 0.5, y + 0.5, h),
    tilePolygon(x, y) {
      const t = { x: Math.floor(x), y: Math.floor(y) }, pts = [p(x, y, 0, t), p(x + 1, y, 0, t), p(x + 1, y + 1, 0, t), p(x, y + 1, 0, t)];
      return pts.every(Boolean) ? pts as { x: number; y: number }[] : undefined;
    },
    actorToScreen(a, part = 'head') {
      if (!scene.actors.headOf(actorId(a), head)) return undefined;
      return p(head.x, head.y, part === 'head' ? head.top : part === 'center' ? head.top / 2 : 0);
    },
    text(text, x, y, s: TextStyle = {}) {
      ctx.font = s.font ?? '12px Arial, sans-serif'; ctx.textAlign = s.align ?? 'center'; ctx.textBaseline = 'alphabetic';
      if (s.shadow !== false) { ctx.fillStyle = '#000'; ctx.fillText(text, x + 1, y + 1); }
      ctx.fillStyle = s.color ?? '#fff'; ctx.fillText(text, x, y);
    },
    tile(x, y, stroke = '#00ffff', fill) {
      const poly = g.tilePolygon(x, y); if (!poly) return;
      ctx.beginPath(); poly.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.closePath();
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke();
    },
  };
  return g;
}

/** A transparent canvas over the 3D viewport that plugins draw on in native viewport pixels (same geometry as the hitsplat layer). */
export class OverlayLayer {
  readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private last = performance.now();
  private dirty = false;
  constructor(stage: HTMLElement, private readonly plugins: PluginManager, private readonly scene: () => OverlayScene | undefined) {
    Object.assign(this.canvas.style, { position: 'absolute', display: 'none', zIndex: '1', pointerEvents: 'none' });
    stage.appendChild(this.canvas);
  }
  layout(left: number, top: number, cssWidth: number, cssHeight: number, nativeWidth: number, nativeHeight: number) {
    const s = this.canvas.style;
    s.left = `${left}px`; s.top = `${top}px`; s.width = `${cssWidth}px`; s.height = `${cssHeight}px`;
    if (this.canvas.width !== nativeWidth) this.canvas.width = nativeWidth;
    if (this.canvas.height !== nativeHeight) this.canvas.height = nativeHeight;
    s.display = '';
  }
  /** Once per frame. */
  frame(now = performance.now()) {
    const dt = now - this.last; this.last = now;
    const scene = this.scene();
    if (!scene || !this.plugins.hasRenderHooks()) { if (this.dirty) { this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); this.dirty = false; } this.canvas.style.visibility = 'hidden'; return; } // no hooks: release the layer (overlays/autohide.ts)
    this.canvas.style.visibility = '';
    const ctx = this.ctx, w = this.canvas.width, h = this.canvas.height;
    ctx.clearRect(0, 0, w, h); this.dirty = true;
    this.plugins.render(makeGraphics(ctx, w, h, scene, w / (this.canvas.clientWidth || w)), dt);
  }
  dispose() { this.canvas.remove(); }
}
