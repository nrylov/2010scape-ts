/*
 * Overhead actor text (public chat and force chat), drawn like the original 623 client's overhead pass (rg.java: the loop over
 * visible actors that queues `qba` entries, then the stacking/colour/effect pass), with the original bitmap font b12_full (cache
 * font 496) and glyph placement of la.java.
 *
 * Facts taken from the decompiled client:
 *  - an entry lives 150 client cycles (20 ms) for players (chat and force chat) and 100 for NPC force chat (jc/ii/ks), `nda.a` counts down;
 *  - the anchor is the actor's head: ground height minus `ec.g` (model top, default 200) projected to the screen; the baseline of the text is that y;
 *  - entries overlap-avoid: an entry is moved up by one line (font ascent + descent + 2) while it intersects an earlier one;
 *  - colours 0..5 are the table 0xFFFF00 0xFF0000 0x00FF00 0x00FFFF 0xFF00FF 0xFFFFFF, 6..8 flash every 10 of 20 frames, 9..11 glow over the lifetime;
 *  - effects 0 none, 1 wave, 2 wave2, 3 shake (decaying vertical wave), 4 scroll (clipped 100px window), 5 slide (clipped vertical slide in/out).
 * A black 1px drop shadow is always drawn. The canvas is native viewport pixels; CSS scales it with the 3D view.
 */
import type { InterfaceAssets, NativeFont } from '../ui/assets';
import { fontTokens, measureText } from '../ui/font';
import type { SceneRenderer } from '../render/index.ts';

const FONT = 496;            // b12_full
const CYCLE_MS = 20;         // original client cycle
const COLOURS = [0xFFFF00, 0xFF0000, 0x00FF00, 0x00FFFF, 0xFF00FF, 0xFFFFFF];
const MAX = 96;

interface Msg { key: string; npc: boolean; text: string; colour: number; effect: number; start: number; life: number }

export class OverheadText {
  readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private font?: NativeFont;
  private readonly msgs = new Map<string, Msg>();
  private scale = 1;
  private readonly glyphs = new Map<number, HTMLCanvasElement>();
  private readonly head = { x: 0, y: 0, top: 0 };
  // stacking scratch (no per-frame allocation)
  private readonly qx = new Int32Array(MAX); private readonly qy = new Int32Array(MAX); private readonly qh = new Int32Array(MAX);
  private readonly qm: (Msg | null)[] = new Array(MAX).fill(null);
  private xo = new Int32Array(0); private yo = new Int32Array(0);

  constructor(stage: HTMLElement, assets: InterfaceAssets, private readonly scene: () => SceneRenderer | undefined) {
    Object.assign(this.canvas.style, { position: 'absolute', display: 'none', zIndex: '1', pointerEvents: 'none', imageRendering: 'pixelated' });
    stage.appendChild(this.canvas);
    void assets.font(FONT).then(f => { this.font = f; }).catch(e => console.warn('overhead text font unavailable', e));
  }

  /** Matches the scene canvas: CSS box in the stage, native (unscaled) viewport size. */
  layout(left: number, top: number, cssWidth: number, cssHeight: number, nativeWidth: number, nativeHeight: number) {
    const s = this.canvas.style;
    s.left = `${left}px`; s.top = `${top}px`; s.width = `${cssWidth}px`; s.height = `${cssHeight}px`;
    if (this.canvas.width !== nativeWidth) this.canvas.width = nativeWidth;
    if (this.canvas.height !== nativeHeight) this.canvas.height = nativeHeight;
    this.scale = cssWidth / nativeWidth;
    s.display = '';
  }

  /** actor key: 'self', `p${index}` or `n${index}`. `effects` is the PublicChat u16 (colour << 8 | effect, bit 15 = auto chat). */
  say(key: string, text: string, effects = 0, lifeCycles = 150) {
    text = text.trim();
    if (!text) return;
    this.msgs.set(key, { key, npc: key.charCodeAt(0) === 110, text, colour: (effects & 0x7fff) >> 8, effect: effects & 255, start: performance.now(), life: lifeCycles });
  }
  /** Force chat (update mask): colour/effect 0; a leading '~' is stripped (jc.a). */
  force(key: string, text: string, npc: boolean) {
    if (text.charCodeAt(0) === 126) text = text.substring(1);
    this.say(key, text, 0, npc ? 100 : 150);
  }
  clear() { this.msgs.clear(); }

  private glyph(ch: number, rgb: number): HTMLCanvasElement | undefined {
    const font = this.font!, frame = font.glyphs.frames[ch];
    if (!frame || !frame.width || !frame.height) return undefined;
    const key = ch + rgb * 256;
    let c = this.glyphs.get(key);
    if (!c) {
      c = document.createElement('canvas'); c.width = frame.width; c.height = frame.height;
      const cx = c.getContext('2d')!, img = cx.createImageData(c.width, c.height), d = new Uint32Array(img.data.buffer);
      const abgr = (0xff << 24) | ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >>> 16) & 0xff);
      for (let i = 0; i < frame.pixels.length; i++) if (frame.pixels[i] >>> 24) d[i] = abgr >>> 0;
      cx.putImageData(img, 0, 0);
      if (this.glyphs.size > 6000) this.glyphs.clear();
      this.glyphs.set(key, c);
    }
    return c;
  }

  /** la.K: glyphs with the pen at x and the baseline at y; optional per-glyph x/y offsets (indexed by drawn glyph); black shadow at +1,+1. */
  private draw(text: string, x: number, baseline: number, colour: number, xo: Int32Array | null, yo: Int32Array | null) {
    const font = this.font!, m = font.metrics, ctx = this.ctx, top = baseline - m.baseline;
    let pen = x, prev = -1, n = 0;
    for (const t of fontTokens(text)) {
      if (!('character' in t)) continue;
      const ch = t.character;
      if (prev !== -1 && m.kerning) pen += m.kerning[(prev << 8) | ch] ?? 0;
      const frame = font.glyphs.frames[ch];
      if (frame && frame.width && frame.height) {
        const ox = xo ? xo[n] : 0, oy = yo ? yo[n] : 0;
        const sh = this.glyph(ch, 0), g = this.glyph(ch, colour);
        if (sh) ctx.drawImage(sh, pen + ox + frame.offsetX + 1, top + oy + frame.offsetY + 1);
        if (g) ctx.drawImage(g, pen + ox + frame.offsetX, top + oy + frame.offsetY);
      }
      n++; pen += m.advances[ch]; prev = ch;
    }
  }

  private colourOf(c: number, g: number, F: number): number {
    const t = 150 - g;
    let v = 0xFFFF00;
    if (c < 6) v = COLOURS[c];
    if (c === 6) v = F % 20 < 10 ? 0xFF0000 : 0xFFFF00;
    else if (c === 7) v = F % 20 < 10 ? 255 : 65535;
    else if (c === 8) v = F % 20 < 10 ? 0x80FF80 : 45056;
    else if (c === 9) { if (t < 50) v = 1280 * t + 0xFF0000; else if (t < 100) v = 33160960 - t * 327680; else if (t < 150) v = 5 * (t - 100) + 65280; }
    else if (c === 10) { if (t < 50) v = 5 * t + 0xFF0000; else if (t < 100) v = 0xFF00FF - 327680 * (t - 50); else if (t < 150) v = -(t * 5) + 500 + (255 + 327680 * t) - 32768000; }
    else if (c === 11) { if (t < 50) v = 0xFFFFFF - 327685 * t; else if (t < 100) v = 327685 * (t - 50) + 65280; else if (t < 150) v = 0xFFFFFF - (t - 100) * 327680; }
    return v & 0xFFFFFF;
  }

  /** Call once per frame (after the scene frame setup). Projects the heads, stacks, and draws. */
  frame(now: number) {
    const scene = this.scene(), font = this.font;
    const ctx = this.ctx, cw = this.canvas.width, ch = this.canvas.height;
    ctx.clearRect(0, 0, cw, ch);
    if (!scene || !font || !this.msgs.size) return;
    const F = Math.floor(now / CYCLE_MS), m = font.metrics, lineH = m.ascent + m.descent + 2;
    ctx.imageSmoothingEnabled = false;
    const cssW = this.canvas.clientWidth || cw, s = cssW / cw || 1;
    let count = 0;
    // original order: local player, other players, NPCs (earlier entries win the stacking)
    for (let pass = 0; pass < 3; pass++) for (const msg of this.msgs.values()) {
      const rank = msg.key === 'self' ? 0 : msg.npc ? 2 : 1;
      if (rank !== pass) continue;
      const g = msg.life - Math.floor((now - msg.start) / CYCLE_MS);
      if (g <= 0) { this.msgs.delete(msg.key); continue; }
      if (count >= MAX || !scene.actors.headOf(msg.key, this.head)) continue;
      const p = scene.tileToScreen(this.head.x, this.head.y, this.head.top);
      if (!p) continue;
      const x = Math.round(p.x / s), y = Math.round(p.y / s);
      if (x < -200 || x > cw + 200 || y < -50 || y > ch + 50) continue;
      this.qx[count] = x; this.qy[count] = y; this.qh[count] = g; this.qm[count] = msg; count++;
    }
    for (let i = 0; i < count; i++) {
      const msg = this.qm[i]!, text = msg.text, g = this.qh[i], x = this.qx[i];
      const width = measureText(m, text), half = Math.trunc(width / 2);
      let y = this.qy[i], moved = true;
      while (moved) {
        moved = false;
        for (let j = 0; j < i; j++) {
          const jh = Math.trunc(measureText(m, this.qm[j]!.text) / 2);
          if (y + 2 > this.qy[j] - lineH && this.qy[j] + 2 > y - lineH && x - half < this.qx[j] + jh && x + half > this.qx[j] - jh && this.qy[j] - lineH < y) { y = this.qy[j] - lineH; moved = true; }
        }
      }
      this.qy[i] = y;
      const colour = this.colourOf(msg.colour, g, F), elapsed = 150 - g, len = text.length;
      if (this.xo.length < len) { this.xo = new Int32Array(len + 32); this.yo = new Int32Array(len + 32); }
      const xo = this.xo, yo = this.yo;
      switch (msg.effect) {
        case 0: this.draw(text, x - half, y, colour, null, null); break;
        case 1: for (let k = 0; k < len; k++) yo[k] = Math.trunc(5 * Math.sin(F / 5 + k / 2)); this.draw(text, x - half, y, colour, null, yo); break;
        case 2: for (let k = 0; k < len; k++) { xo[k] = Math.trunc(5 * Math.sin(k / 5 + F / 5)); yo[k] = Math.trunc(5 * Math.sin(k / 3 + F / 5)); } this.draw(text, x - half, y, colour, xo, yo); break;
        case 3: { let a = 7 - elapsed / 8; if (a < 0) a = 0; for (let k = 0; k < len; k++) yo[k] = Math.trunc(Math.sin(F + k / 1.5) * a); this.draw(text, x - half, y, colour, null, yo); break; }
        case 4: {
          const off = Math.trunc(elapsed * (width + 100) / 150);
          ctx.save(); ctx.beginPath(); ctx.rect(x - 50, 0, 100, ch); ctx.clip();
          this.draw(text, x + 50 - off, y, colour, null, null); ctx.restore(); break;
        }
        case 5: {
          let o = 0; if (elapsed < 25) o = elapsed - 25; else if (elapsed > 125) o = elapsed - 125;
          const t0 = y - (m.ascent + m.descent) - 1;
          ctx.save(); ctx.beginPath(); ctx.rect(0, t0, cw, y + 5 - t0); ctx.clip();
          this.draw(text, x - half, y + o, colour, null, null); ctx.restore(); break;
        }
      }
    }
    for (let i = 0; i < count; i++) this.qm[i] = null;
  }

  dispose() { this.canvas.remove(); this.msgs.clear(); this.glyphs.clear(); }
}
