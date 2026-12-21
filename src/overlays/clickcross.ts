/*
 * Click-feedback cross of the original 623 client, drawn on an overlay canvas over the 3D view (native viewport pixels, like hitsplats).
 * From the decompiled client: sprite group "cross" (archive 8, wfa.java -> gb.H, 8 frames: 0-3 yellow, 4-7 red). uba.a (menu action
 * handler) stores the click position in screen space (fw.e/as.x), zeroes the counter ir.n and sets vs.g = 1 for walk (yellow) or 2 for
 * every entity action (red). Each client cycle (20 ms) adds 20 to ir.n and clears the cross at 400, i.e. it lasts 20 cycles = 400 ms;
 * pda.a draws frame ir.n / 100 (+4 when red) at (x - 8, y - 8), so each of the 4 frames lasts 100 ms. The position is fixed on screen
 * (it does not follow the camera) and a new click simply restarts it. Widget-menu actions never set it.
 */
import { autoHide } from './autohide.ts';
import type { InterfaceAssets } from '../ui/assets';
import type { SpriteSheet } from '../ui/sprite';

const CYCLE_MS = 20, LIFE_CYCLES = 20;

export class ClickCross {
  readonly canvas = document.createElement('canvas');
  private readonly ctx = autoHide(this.canvas, this.canvas.getContext('2d')!); // idle layer released (overlays/autohide.ts)
  private sheet?: SpriteSheet;
  private readonly frames: (HTMLCanvasElement | undefined)[] = [];
  private scale = 1;
  private cur?: { x: number; y: number; red: boolean; start: number };

  constructor(stage: HTMLElement, assets: InterfaceAssets, groupByName: (name: string) => Promise<number | undefined>) {
    Object.assign(this.canvas.style, { position: 'absolute', display: 'none', zIndex: '1', pointerEvents: 'none', imageRendering: 'pixelated' });
    stage.appendChild(this.canvas);
    void (async () => {
      const id = await groupByName('cross');
      if (id === undefined) throw new Error('cache has no sprite group cross');
      this.sheet = await assets.sprite(id);
    })().catch(e => console.warn('click cross sprite unavailable', e));
  }

  layout(left: number, top: number, cssWidth: number, cssHeight: number, nativeWidth: number, nativeHeight: number) {
    const s = this.canvas.style;
    s.left = `${left}px`; s.top = `${top}px`; s.width = `${cssWidth}px`; s.height = `${cssHeight}px`;
    if (this.canvas.width !== nativeWidth) this.canvas.width = nativeWidth;
    if (this.canvas.height !== nativeHeight) this.canvas.height = nativeHeight;
    this.scale = cssWidth / nativeWidth; s.display = '';
  }

  /** Start a cross at a point in CSS pixels relative to the 3D view's top-left; red for entity actions, yellow for walking. */
  trigger(cssX: number, cssY: number, red: boolean, now = performance.now()) {
    this.cur = { x: Math.floor(cssX / this.scale), y: Math.floor(cssY / this.scale), red, start: Math.floor(now / CYCLE_MS) };
  }
  clear() { this.cur = undefined; }
  /** Test/diagnostic view of the visible frame index (0-7) or -1. */
  state(now = performance.now()) { const f = this.frameIndex(now); return f < 0 ? undefined : { frame: f, x: this.cur!.x, y: this.cur!.y }; }

  private frameIndex(now: number) {
    if (!this.cur) return -1;
    const age = Math.floor(now / CYCLE_MS) - this.cur.start;
    if (age >= LIFE_CYCLES) return -1;
    return Math.floor((Math.max(0, age) * 20) / 100) + (this.cur.red ? 4 : 0);
  }
  private sprite(i: number): HTMLCanvasElement | undefined {
    let c = this.frames[i]; if (c) return c;
    const f = this.sheet?.frames[i]; if (!f || !f.width || !f.height) return undefined;
    c = document.createElement('canvas'); c.width = f.width; c.height = f.height;
    const cx = c.getContext('2d')!, img = cx.createImageData(f.width, f.height), d = new Uint32Array(img.data.buffer);
    for (let k = 0; k < f.pixels.length; k++) { const p = f.pixels[k]; d[k] = p >>> 24 ? ((p & 0xff00ff00) | ((p & 0xff) << 16) | ((p >>> 16) & 0xff)) >>> 0 : 0; }
    cx.putImageData(img, 0, 0); this.frames[i] = c; return c;
  }

  frame(now: number) {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const i = this.frameIndex(now);
    if (i < 0) { this.cur = undefined; return; }
    const c = this.sprite(i), f = this.sheet?.frames[i];
    if (c && f) this.ctx.drawImage(c, this.cur!.x - 8 + f.offsetX, this.cur!.y - 8 + f.offsetY);
  }
  dispose() { this.canvas.remove(); }
}
