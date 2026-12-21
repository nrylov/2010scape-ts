/*
 * Hit splats and health bars, drawn like the original 623 client (rg.a, the per-actor overlay pass; update masks in jc.a / ks.b,
 * storage in ec.a). Every number below is taken from the decompiled client:
 *  - an actor owns 4 splat slots (ec.S expiry, ec.Ic type, ec.pb damage). A new splat takes the first slot whose expiry has passed and
 *    lives 70 client cycles (20 ms); there is NO upward float or fade, the sprite stays put. Position is the actor projected at half
 *    its model height (pq.a(..., g()/2)); slot 1 is 20 px higher, slots 2 and 3 are 10 px higher and shifted by -/+ (frameWidth - 9).
 *  - the splat sprite is frame `type` of the archive-8 group named "hitmarks" (centred on x, top at y - 12); the damage text is drawn
 *    centred at (x - 1, y + 3) in font p11_full, white with a black shadow (type 0 is the blue 'block' splat, still printing its 0).
 *  - the health bar (first hit mask only, ec.Hc = cycle + 300, ec.sb = ratio 0..255) uses the actor's own sprite group when it has one
 *    (NPC opcode 122, else the render animation's opcode 43; needs >= 2 frames), otherwise "hitbar_default": frame 0 is drawn whole,
 *    then frame 1 (frame 2 for a player with the Yc flag, mask 0x8000, when the group has it) clipped to width * ratio / 255 (at least
 *    2 px while ratio > 0), horizontally centred, bottom edge at head y - max(b12_full ascent, sprite height), where head is the
 *    full-height projection. The slot is reserved (default bar height) even while no bar is live.
 *  - the timer bar (player mask 0x200 / NPC mask 0x100; group NPC opcode 139, else render animation opcode 44, needs exactly 4 frames,
 *    else "timerbar_default") sits above the health bar slot: frames 0/1 (or 2/3 when the mask's alt bit is set) are background/fill,
 *    the fill grows with the stepped elapsed time, see rules.ts timerFill; it takes bg height + 2 of the stack.
 * Numeric rules live in rules.ts (unit tested).
 * Canvas is native viewport pixels (CSS scales it with the 3D view), the same convention as the overhead-text overlay.
 */
import { autoHide } from './autohide.ts';
import type { InterfaceAssets, NativeFont } from '../ui/assets';
import type { SpriteSheet } from '../ui/sprite';
import { fontTokens, measureText } from '../ui/font';
import type { SceneRenderer } from '../render/index.ts';
import type { HitRecord } from '../game/hits.ts';
import { BAR_CYCLES, CYCLE_MS, SPLAT_CYCLES, barFill, barFillFrame, barSlot, splatPosition, timerFill } from './rules.ts';

const OVERHEAD_FONT = 496; // b12_full (ascent used for the bar offset, as ma.m.d)

class Slots {
  readonly expiry = new Int32Array(4); readonly damage = new Int32Array(4); readonly type = new Int32Array(4);
  barUntil = 0; ratio = 255; npc = false;
  /** timer bar: end cycle Cc (Ub + X + received cycle), delay Ub, step Gc, total X, alt sprite pair */
  timerEnd = 0; timerDelay = 0; timerStep = 0; timerTotal = 1; timerAlt = false;
}

export class HitSplats {
  readonly canvas = document.createElement('canvas');
  private readonly ctx = autoHide(this.canvas, this.canvas.getContext('2d')!); // idle layer released (overlays/autohide.ts)
  private font?: NativeFont; private b12?: NativeFont; private marks?: SpriteSheet; private bar?: SpriteSheet; private timerBar?: SpriteSheet;
  /** Player Yc flag (update mask 0x8000) of an actor key; wired by the game view. */
  altBar: (key: string) => boolean = () => false;
  private readonly custom = new Map<number, SpriteSheet | null>();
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
      this.timerBar = await assets.sprite(await load('timerbar_default'));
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
    for (let i = 0; i < 4; i++) if (a.expiry[i] <= t) { a.damage[i] = hit.damage; a.type[i] = hit.type; a.expiry[i] = t + SPLAT_CYCLES; break; }
    if (hit.ratio >= 0) { a.ratio = hit.ratio; a.barUntil = t + BAR_CYCLES; }
  }
  /** Timer bar mask (jc.a 0x200 / ks.b 0x100): Cc = delay + total + current cycle. */
  addTimer(key: string, bar: { total: number; alt: boolean; delay: number; step: number }, npc: boolean, now = performance.now()) {
    let a = this.actors.get(key); if (!a) { a = new Slots(); this.actors.set(key, a); }
    a.npc = npc; a.timerDelay = bar.delay; a.timerStep = bar.step; a.timerTotal = bar.total; a.timerAlt = bar.alt;
    a.timerEnd = bar.delay + bar.total + Math.floor(now / CYCLE_MS);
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

  /** A custom sprite group by id (NPC / render-animation bar override); undefined until it has loaded (the default is used meanwhile). */
  private group(id: number): SpriteSheet | undefined {
    if (id < 0) return undefined;
    const c = this.custom.get(id); if (c !== undefined) return c ?? undefined;
    this.custom.set(id, null);
    void this.assets.sprite(id).then(sheet => { this.custom.set(id, sheet); }).catch(() => { /* group missing: stays on the default */ });
    return undefined;
  }
  /** Health bar sheet and fill frame of an actor (rg.a: custom group needs >= 2 frames, else the default). */
  private barSheet(key: string, npc: boolean): { sheet: SpriteSheet; fill: number } | undefined {
    const bars = this.scene()?.actors.barsOf(key);
    let sheet = this.group(bars?.hp ?? -1);
    if (!sheet || sheet.frames.length < 2) sheet = this.bar;
    if (!sheet) return undefined;
    return { sheet, fill: barFillFrame(sheet.frames.length, !npc && this.altBar(key)) };
  }
  private timerSheet(key: string): SpriteSheet | undefined {
    const sheet = this.group(this.scene()?.actors.barsOf(key)?.timer ?? -1);
    return sheet && sheet.frames.length === 4 ? sheet : this.timerBar;
  }
  /**
   * Vertical stack consumed under the head icons (rg.a): `slot` = max(ascent, health bar background height) (the live bar's own sprite
   * while it shows, the default bar otherwise), then 2; `timer` = timer bar background height + 2 while a timer bar runs, else 0.
   */
  barLayout(key: string, npc: boolean, now = performance.now()): { slot: number; timer: number } {
    const b12 = this.b12, bar = this.bar; if (!b12 || !bar) return { slot: 0, timer: 0 };
    const t = Math.floor(now / CYCLE_MS), a = this.actors.get(key);
    let h = bar.frames[0]?.height ?? 0;
    if (a && a.barUntil > t) { const own = this.barSheet(key, npc); if (own) h = own.sheet.frames[0]?.height ?? h; }
    let timer = 0;
    if (a && t < a.timerEnd) { const ts = this.timerSheet(key); const f = ts?.frames[a.timerAlt ? 2 : 0]; if (f) timer = f.height + 2; }
    return { slot: barSlot(b12.metrics.ascent, h), timer };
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
      const live = a.expiry[0] > t || a.expiry[1] > t || a.expiry[2] > t || a.expiry[3] > t, barLive = a.barUntil > t, timerLive = t < a.timerEnd;
      if (!live && !barLive && !timerLive) { this.actors.delete(key); continue; }
      if (!scene.actors.headOf(key, this.head)) continue;
      // full-height projection (health bar) and half-height projection (splats), as pq.a with g() and g()/2
      const hp = scene.tileToScreen(this.head.x, this.head.y, this.head.top);
      if (!hp) continue;
      const hx = Math.round(hp.x / s), hy = Math.round(hp.y / s);
      if (hx < -200 || hx > cw + 200 || hy < -100 || hy > ch + 200) continue;
      const npc = key.charCodeAt(0) === 110, layout = this.barLayout(key, npc, now);
      if (barLive) {
        const own = this.barSheet(key, npc), bg = own?.sheet.frames[0];
        if (own && bg) {
          const y = hy - layout.slot, x = hx - (bg.width >> 1);
          this.drawSprite(own.sheet, 0, x, y); this.drawSprite(own.sheet, own.fill, x, y, barFill(bg.width, a.ratio));
        }
      }
      if (timerLive) {
        const ts = this.timerSheet(key), bgF = ts?.frames[a.timerAlt ? 2 : 0];
        if (ts && bgF) {
          const w = bgF.width, fill = timerFill(w, a.timerTotal, a.timerStep, a.timerDelay, a.timerEnd - t);
          const y = hy - layout.slot - 2 - bgF.height, x = hx - (w >> 1);
          this.drawSprite(ts, a.timerAlt ? 2 : 0, x, y); this.drawSprite(ts, a.timerAlt ? 3 : 1, x, y, fill);
        }
      }
      if (live) {
        const mp = scene.tileToScreen(this.head.x, this.head.y, this.head.top / 2);
        if (!mp) continue;
        const mx = Math.round(mp.x / s), my = Math.round(mp.y / s);
        for (let i = 0; i < 4; i++) {
          if (t >= a.expiry[i]) continue;
          const type = a.type[i], w = marks.frames[type]?.width ?? marks.width;
          const p = splatPosition(i, mx, my, w);
          if (marks.frames[type]) this.drawSprite(marks, type, p.x - (w >> 1), p.y - 12);
          this.text(String(a.damage[i]), p.x - 1, p.y + 3);
        }
      }
    }
  }
  dispose() { this.canvas.remove(); this.actors.clear(); this.glyphs.clear(); this.frames.clear(); }
}
