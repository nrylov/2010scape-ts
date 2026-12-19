/*
 * Hit splats and health bars, drawn like the original 623 client (rg.a, the per-actor overlay pass; update masks in jc.a / ks.b,
 * storage in ec.a). Every number below is taken from the decompiled client:
 *  - an actor owns 4 splat slots (ec.S expiry, ec.Ic type, ec.pb damage). A new splat takes the first slot whose expiry has passed and
 *    lives 70 client cycles (20 ms); there is NO upward float or fade, the sprite stays put. Position is the actor projected at half
 *    its model height (pq.a(..., g()/2)); slot 1 is 20 px higher, slots 2 and 3 are 10 px higher and shifted by -/+ (frameWidth - 9).
 *  - the splat sprite is frame `type` of the archive-8 group named "hitmarks" (centred on x, top at y - 12); the damage text is drawn
 *    centred at (x - 1, y + 3) in font p11_full, white with a black shadow (type 0 is the blue 'block' splat, still printing its 0).
 *  - the health bar (first hit mask only, ec.Hc = cycle + 300, ec.sb = ratio 0..255) uses group "hitbar_default": frame 0 is drawn whole,
 *    then frame 1 clipped to width * ratio / 255 (at least 2 px while ratio > 0), horizontally centred, bottom edge at
 *    head y - max(b12_full ascent, sprite height), where head is the full-height projection.
 * Canvas is native viewport pixels (CSS scales it with the 3D view), the same convention as the overhead-text overlay.
 */
import type { InterfaceAssets, NativeFont } from '../ui/assets';
import type { SpriteSheet } from '../ui/sprite';
import { fontTokens, measureText } from '../ui/font';
import type { SceneRenderer } from '../render/index.ts';
import { BAR_CYCLES, HIT_CYCLES, type HitRecord } from '../game/hits.ts';

const CYCLE_MS = 20;
const OVERHEAD_FONT = 496; // b12_full (ascent used for the bar offset, as ma.m.d)

class Slots {
  readonly expiry = new Int32Array(4); readonly damage = new Int32Array(4); readonly type = new Int32Array(4);
  barUntil = 0; ratio = 255; npc = false;
}

export class HitSplats {
  readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private font?: NativeFont; private b12?: NativeFont; private marks?: SpriteSheet; private bar?: SpriteSheet;
  private readonly actors = new Map<string, Slots>();
  private readonly frames = new Map<SpriteSheet, (HTMLCanvasElement | undefined)[]>();
  private readonly glyphs = new Map<number, HTMLCanvasElement>();
  private readonly head = { x: 0, y: 0, top: 0 };
  private scale = 1;

  /** `groupByName(name)` resolves an archive-8 group by name hash (the original loads fonts and sprites by name). */
  constructor(stage: HTMLElement, private readonly assets: InterfaceAssets, private readonly scene: () => SceneRenderer | undefined, groupByName: (name: string) => Promise<number | undefined>) {
    Object.assign(this.canvas.style, { position: 'absolute', display: 'none', zIndex: '1', pointerEvents: 'none', imageRendering: 'pixelated' });
    stage.appendChild(this.canvas);
    const load = async (name: string) => { const id = await groupByName(name); if (id === undefined) throw new Error(`cache has no sprite group ${name}`); return id; };
    void (async () => {
      this.marks = await assets.sprite(await load('hitmarks'));
      this.bar = await assets.sprite(await load('hitbar_default'));
      this.font = await assets.font(await load('p11_full'));
      this.b12 = await assets.font(OVERHEAD_FONT);
    })().catch(e => console.warn('hitsplat assets unavailable', e));
  }

  layout(left: number, top: number, cssWidth: number, cssHeight: number, nativeWidth: number, nativeHeight: number) {
    const s = this.canvas.style;
    s.left = `${left}px`; s.top = `${top}px`; s.width = `${cssWidth}px`; s.height = `${cssHeight}px`;
    if (this.canvas.width !== nativeWidth) this.canvas.width = nativeWidth;
    if (this.canvas.height !== nativeHeight) this.canvas.height = nativeHeight;
    this.scale = cssWidth / nativeWidth; s.display = '';
  }

  /** ec.a: store a splat in the first free slot; bar fields only when the mask carries a ratio (ratio >= 0). `now` in ms. */
  add(key: string, npc: boolean, hit: HitRecord, now = performance.now()) {
    let a = this.actors.get(key); if (!a) { a = new Slots(); this.actors.set(key, a); }
    a.npc = npc;
    const t = Math.floor(now / CYCLE_MS);
    for (let i = 0; i < 4; i++) if (a.expiry[i] <= t) { a.damage[i] = hit.damage; a.type[i] = hit.type; a.expiry[i] = t + HIT_CYCLES; break; }
    if (hit.ratio >= 0) { a.ratio = hit.ratio; a.barUntil = t + BAR_CYCLES; }
  }
  clear() { this.actors.clear(); }
  /** Test/diagnostic view. */
  state(key: string) { const a = this.actors.get(key); return a && { expiry: Array.from(a.expiry), damage: Array.from(a.damage), type: Array.from(a.type), barUntil: a.barUntil, ratio: a.ratio }; }

  private sprite(sheet: SpriteSheet, i: number): HTMLCanvasElement | undefined {
    let list = this.frames.get(sheet); if (!list) { list = []; this.frames.set(sheet, list); }
    let c = list[i]; if (c) return c;
    const f = sheet.frames[i]; if (!f || !f.width || !f.height) return undefined;
    c = document.createElement('canvas'); c.width = f.width; c.height = f.height;
    const cx = c.getContext('2d')!, img = cx.createImageData(f.width, f.height), d = new Uint32Array(img.data.buffer);
    for (let k = 0; k < f.pixels.length; k++) { const p = f.pixels[k]; d[k] = p >>> 24 ? ((p & 0xff00ff00) | ((p & 0xff) << 16) | ((p >>> 16) & 0xff)) >>> 0 : 0; }
    cx.putImageData(img, 0, 0); list[i] = c; return c;
  }
  private glyph(ch: number, rgb: number): HTMLCanvasElement | undefined {
    const font = this.font!, f = font.glyphs.frames[ch]; if (!f || !f.width || !f.height) return undefined;
    const key = ch + rgb * 256; let c = this.glyphs.get(key);
    if (!c) {
      c = document.createElement('canvas'); c.width = f.width; c.height = f.height;
      const cx = c.getContext('2d')!, img = cx.createImageData(f.width, f.height), d = new Uint32Array(img.data.buffer);
      const abgr = (0xff << 24) | ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >>> 16) & 0xff);
      for (let k = 0; k < f.pixels.length; k++) if (f.pixels[k] >>> 24) d[k] = abgr >>> 0;
      cx.putImageData(img, 0, 0); this.glyphs.set(key, c);
    }
    return c;
  }
  /** Centred text, baseline y, white with black shadow at +1,+1. */
  private text(text: string, cx: number, baseline: number) {
    const font = this.font!, m = font.metrics, ctx = this.ctx, top = baseline - m.baseline;
    let pen = cx - Math.trunc(measureText(m, text) / 2), prev = -1;
    for (const t of fontTokens(text)) {
      if (!('character' in t)) continue;
      const ch = t.character; if (prev !== -1 && m.kerning) pen += m.kerning[(prev << 8) | ch] ?? 0;
      const f = font.glyphs.frames[ch];
      if (f && f.width && f.height) {
        const sh = this.glyph(ch, 0), g = this.glyph(ch, 0xFFFFFF);
        if (sh) ctx.drawImage(sh, pen + f.offsetX + 1, top + f.offsetY + 1);
        if (g) ctx.drawImage(g, pen + f.offsetX, top + f.offsetY);
      }
      pen += m.advances[ch]; prev = ch;
    }
  }
  private drawSprite(sheet: SpriteSheet, i: number, x: number, y: number, clipW = -1) {
    const c = this.sprite(sheet, i), f = sheet.frames[i]; if (!c) return;
    if (clipW < 0) this.ctx.drawImage(c, x + f.offsetX, y + f.offsetY);
    else { const w = Math.min(clipW - f.offsetX, c.width); if (w > 0) this.ctx.drawImage(c, 0, 0, w, c.height, x + f.offsetX, y + f.offsetY, w, c.height); }
  }

  /** Once per frame. */
  frame(now: number) {
    const scene = this.scene(), ctx = this.ctx, cw = this.canvas.width, ch = this.canvas.height;
    ctx.clearRect(0, 0, cw, ch);
    const { marks, bar, font, b12 } = this;
    if (!scene || !this.actors.size || !marks || !bar || !font || !b12) return;
    ctx.imageSmoothingEnabled = false;
    const t = Math.floor(now / CYCLE_MS), s = (this.canvas.clientWidth || cw) / cw || 1;
    for (const [key, a] of this.actors) {
      const live = a.expiry[0] > t || a.expiry[1] > t || a.expiry[2] > t || a.expiry[3] > t, barLive = a.barUntil > t;
      if (!live && !barLive) { this.actors.delete(key); continue; }
      if (!scene.actors.headOf(key, this.head)) continue;
      // full-height projection (health bar) and half-height projection (splats), as pq.a with g() and g()/2
      const hp = scene.tileToScreen(this.head.x, this.head.y, this.head.top);
      if (!hp) continue;
      const hx = Math.round(hp.x / s), hy = Math.round(hp.y / s);
      if (hx < -200 || hx > cw + 200 || hy < -100 || hy > ch + 200) continue;
      if (barLive) {
        const bg = bar.frames[0];
        if (bg) {
          const n = bar.frames.length > 1 ? 1 : 0, w = bg.width, h = bg.height;
          const y = hy - Math.max(b12.metrics.ascent, h), x = hx - (w >> 1);
          let fill = Math.trunc(w * a.ratio / 255); if (a.ratio > 0 && fill < 2) fill = 2;
          this.drawSprite(bar, 0, x, y); this.drawSprite(bar, n, x, y, fill);
        }
      }
      if (live) {
        const mp = scene.tileToScreen(this.head.x, this.head.y, this.head.top / 2);
        if (!mp) continue;
        const mx = Math.round(mp.x / s), my = Math.round(mp.y / s);
        for (let i = 0; i < 4; i++) {
          if (t >= a.expiry[i]) continue;
          const type = a.type[i], w = marks.frames[type]?.width ?? marks.width;
          let x = mx, y = my;
          if (i === 1) y -= 20; else if (i === 2) { y -= 10; x -= w - 9; } else if (i === 3) { y -= 10; x += w - 9; }
          if (marks.frames[type]) this.drawSprite(marks, type, x - (w >> 1), y - 12);
          this.text(String(a.damage[i]), x - 1, y + 3);
        }
      }
    }
  }
  dispose() { this.canvas.remove(); this.actors.clear(); this.glyphs.clear(); this.frames.clear(); }
}
