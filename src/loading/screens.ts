/**
 * Cache-defined revision-623 loading screens (archive 33), drawn the way the original client does.
 *
 * Source of truth is the decompiled client:
 *  - boot stages `cr.a(byte)`: fc.o opens archive 32 (images; 34 when absent) / 33 (screens) / 13 (font metrics),
 *    fc.p builds `go` screens from 33/0 (index) + 33/1/<id> (`sh`, `ne`, `aj.a(wba,int)`).
 *  - slideshow `fp.g(int)` + render thread `raa.run()`: a screen is shown once 100% of its elements are loaded and the
 *    previous screen's duration (`ne.i`) elapsed; the previous screen cross-fades out over its own fade (`ne.f`).
 *  - element placement `pe.a(boolean,int,int)` / `op.a(int,int,int)`: anchors are measured in max(765x503, canvas).
 *  - text blocks `la.a(...)`, progress bars `rs`/`cc`/`oda`/`ms`/`oca`, images `nj`/`th`/`dt`, fill `sn`.
 */
import { decodeSprites, type SpriteSheet } from '../ui/sprite';
import { decodeFontMetrics, fontTokens, measureText, wrapText, type NativeFontMetrics } from '../ui/font';
import { decodeJpeg, jpegToRgba } from './jpeg';
import { decodeIndex, decodeScreen, listScreens, screenAssets, type Element, type ScreenDef } from './format';

export interface LoadingCache { files(archive: number, group: number): Promise<Map<number, Uint8Array>>; }
export interface LoadingStage { text: string; percent: number; /** fc stage index 0..21 */ stage: number; stageStartMs: number; }
export interface LoadingOptions {
  random?: () => number;
  /** Which of the 19 lists in 33/0 to show (`ig.c.Y`, a stored preference; defaults to 0). */
  list?: number;
  /** Canvas factory for sprites and fade layers (defaults to OffscreenCanvas / document.createElement). */
  createCanvas?: (w: number, h: number) => CanvasLike;
}
export interface CanvasLike { width: number; height: number; getContext(type: '2d'): CanvasRenderingContext2D | null; }

/** Client constants: nominal canvas (`tda.u` x `ie.s`) used as the minimum anchoring area. */
const MIN_W = 765, MIN_H = 503;
const FRAME_MS = 20;
/** fc stage table (`fc.k` start %, `fc.a` end %, `fc.h` glides) indexed by stage, used by `raa.c(int)` smoothing. */
const STAGES: ReadonlyArray<readonly [number, number, boolean]> = [
  [0, 1, false], [2, 2, false], [2, 3, false], [3, 3, false], [3, 4, false], [4, 4, false], [4, 4, false], [4, 5, false],
  [5, 98, true], [99, 99, false], [100, 100, false], [0, 92, true], [92, 92, false], [92, 93, false], [94, 95, false],
  [96, 97, false], [97, 97, false], [97, 97, false], [98, 98, false], [100, 100, false], [100, 100, false], [100, 100, false],
];

/** An archive-32 image: a JPEG (`sw.a`; decoded by ./jpeg because browsers mis-handle its 4 components) or a revision sprite sheet whose frame 0 is used (`pga.b`). */
interface Sprite { width: number; height: number; rgba?: Uint8ClampedArray; sheet?: SpriteSheet; canvas?: CanvasLike }
interface Font { id: number; metrics: NativeFontMetrics; glyphs: SpriteSheet }

function defaultCanvas(w: number, h: number): CanvasLike {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h) as unknown as CanvasLike;
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}
const rgbCss = (c: number) => '#' + (c & 0xffffff).toString(16).padStart(6, '0');

export class LoadingScreens {
  /** Decoded screens of the selected list, in slideshow order. */
  readonly screens: ScreenDef[] = [];
  /** `tv` (launcher-jar art) has no cache data; the panel-only screen of the list stands in for it before the first switch. */
  readonly initial: ScreenDef | undefined;
  private readonly sprites = new Map<number, Sprite>();
  private readonly fonts = new Map<number, Font>();
  private readonly glyphs = new Map<string, CanvasLike>();
  private readonly layers = new Map<string, CanvasLike>();
  private pending: Promise<unknown>[] = [];
  private readonly failed = new Set<number>();
  private readonly makeCanvas: (w: number, h: number) => CanvasLike;
  // slideshow state (`lt.n`, `raa.h/A/z`)
  private cursor = -1;
  private current: ScreenDef | null = null;
  private previous: ScreenDef | null = null;
  private switchedAt = 0;
  // percent smoothing state (`rs.k/b`)
  private lastPercent = -1;
  private lastChangeMs = 0;

  private constructor(private readonly cache: LoadingCache, opts: LoadingOptions) {
    this.makeCanvas = opts.createCanvas ?? defaultCanvas;
    this.initial = undefined;
  }

  /** Decodes 33/0 + the selected list's screens, fetches their images/fonts; rejects on missing data. */
  static async load(cache: LoadingCache, opts: LoadingOptions = {}): Promise<LoadingScreens> {
    const self = new LoadingScreens(cache, opts);
    const index = decodeIndex(need(await cache.files(33, 0), 0, '33/0'));
    const ids = listScreens(index, opts.list ?? 0, opts.random);
    if (!ids.length) throw new Error('Loading screen list is empty');
    const group = await cache.files(33, 1);
    for (const id of ids) self.screens.push(decodeScreen(id, need(group, id, `33/1/${id}`)));
    (self as { initial: ScreenDef | undefined }).initial = self.screens.find(s => s.elements.length <= 16 && s.elements.every(e => e.kind === 'image' || e.kind === 'animatedBar' || e.kind === 'frameBar'));
    await self.fetch(self.screens[0]);                       // the first screen gates the boot (`cr.a` fc.s needs it at 100%)
    if (self.initial && self.initial !== self.screens[0]) await self.fetch(self.initial);
    for (const s of self.screens.slice(1)) self.pending.push(self.fetch(s).catch(() => { self.failed.add(s.id); }));
    return self;
  }

  /** Resolves when every later screen has finished (or failed) loading; the slideshow itself never waits for this. */
  async settled(): Promise<void> { await Promise.all(this.pending); }

  /** Percent of the first screen's elements ready (`go.b(14949)`). */
  get ready(): number { return this.percentReady(this.screens[0]); }

  private percentReady(s: ScreenDef): number {
    let n = 0;
    for (const e of s.elements) if (this.elementReady(e)) n++;
    return Math.floor(n * 100 / s.elements.length);
  }
  private elementReady(e: Element): boolean {
    const a = screenAssets({ id: 0, durationMs: 0, fadeMs: 0, elements: [e] });
    for (const id of a.sprites) if (!this.sprites.has(id)) return false;
    for (const id of a.fonts) if (!this.fonts.has(id)) return false;
    return true;
  }

  private async fetch(screen: ScreenDef): Promise<void> {
    const need32 = (id: number) => this.cache.files(32, id).then(f => need(f, 0, `32/${id}`));
    const { sprites, fonts } = screenAssets(screen);
    await Promise.all([
      ...[...sprites].filter(id => !this.sprites.has(id)).map(async id => {
        const bytes = await need32(id);
        if (bytes[0] === 0xff && bytes[1] === 0xd8) { const raw = decodeJpeg(bytes); this.sprites.set(id, { width: raw.width, height: raw.height, rgba: jpegToRgba(raw) }); }
        else { const sheet = decodeSprites(bytes); this.sprites.set(id, { width: sheet.width, height: sheet.height, sheet }); }
      }),
      ...[...fonts].filter(id => !this.fonts.has(id)).map(async id => {
        const [metrics, glyphs] = await Promise.all([this.cache.files(13, id).then(f => need(f, 0, `13/${id}`)), need32(id)]);
        const sheet = decodeSprites(glyphs);
        if (sheet.frames.length !== 256) throw new Error(`Font ${id} has ${sheet.frames.length} glyphs`);
        this.fonts.set(id, { id, metrics: decodeFontMetrics(metrics), glyphs: sheet });
      }),
    ]);
  }

  /**
   * Draws the current slideshow state. `nowMs` is any monotonic clock shared with `stage.stageStartMs`.
   * Each call plays the role of one 20 ms render tick (`raa.run`) plus the switch check of `fp.g`.
   */
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, stage: LoadingStage, nowMs: number): void {
    this.advance(nowMs);
    ctx.save();
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    const cur = this.current ?? this.initial ?? null;
    const prev = this.previous;
    const fade = prev?.fadeMs ?? 0;
    if (this.current && prev && fade > 0 && nowMs < this.switchedAt + fade) {
      // raa.run: previous screen at 255-n, then the new one at n (n = 255*elapsed/fade), each rendered into a layer.
      const n = Math.floor(255 * (nowMs - this.switchedAt) / fade);
      this.layer(ctx, w, h, prev, stage, nowMs, (255 - n) / 255);
      this.layer(ctx, w, h, this.current, stage, nowMs, n / 255);
    } else if (cur) {
      this.previous = null;
      this.paint(ctx, w, h, cur, stage, nowMs);
    }
    ctx.restore();
  }

  /** What the client shows before the first screen is switched in (`tv`): black plus the panel-only stand-in, no slideshow state. */
  drawInitial(ctx: CanvasRenderingContext2D, w: number, h: number, stage: LoadingStage, nowMs: number): void {
    ctx.save(); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    if (this.initial) this.paint(ctx, w, h, this.initial, stage, nowMs);
    ctx.restore();
  }

  /** `fp.g` (switch when the next screen is 100% ready and the shown one ran its duration) + loop quirk of `lt.n`. */
  private advance(nowMs: number): void {
    const next = this.cursor + 1;
    if (next >= this.screens.length) return;
    const s = this.screens[next];
    if (this.failed.has(s.id) || this.percentReady(s) < 100) return;
    if (this.current && this.switchedAt + this.current.durationMs > nowMs) return;
    this.previous = this.current;
    this.current = s; this.switchedAt = nowMs; this.cursor = next;
    if (this.screens.length - 1 <= this.cursor && this.screens.length > 1) this.cursor = -1;
  }

  private layer(ctx: CanvasRenderingContext2D, w: number, h: number, s: ScreenDef, stage: LoadingStage, nowMs: number, alpha: number): void {
    const key = `${w}x${h}`;
    let layer = this.layers.get(key);
    if (!layer) { layer = this.makeCanvas(w, h); this.layers.clear(); this.layers.set(key, layer); }
    const lctx = layer.getContext('2d')!;
    lctx.clearRect(0, 0, w, h);
    this.paint(lctx, w, h, s, stage, nowMs);
    ctx.globalAlpha = alpha;
    ctx.drawImage(layer as unknown as CanvasImageSource, 0, 0);
    ctx.globalAlpha = 1;
  }

  private paint(ctx: CanvasRenderingContext2D, w: number, h: number, s: ScreenDef, stage: LoadingStage, nowMs: number): void {
    const aw = Math.max(MIN_W, w), ah = Math.max(MIN_H, h);
    const frames = Math.floor(nowMs / FRAME_MS);
    const ticks = Math.max(0, Math.floor((nowMs - this.switchedAt) / FRAME_MS));
    for (const e of s.elements) {
      ctx.save();
      try { this.element(ctx, e, w, h, aw, ah, stage, nowMs, frames, ticks); } finally { ctx.restore(); }
    }
  }

  private element(ctx: CanvasRenderingContext2D, e: Element, w: number, h: number, aw: number, ah: number, stage: LoadingStage, nowMs: number, frames: number, ticks: number): void {
    switch (e.kind) {
      case 'fill': ctx.fillStyle = rgbCss(e.colour); ctx.fillRect(0, 0, w, h); return;               // sn: J(0,0,ve.K,ofa.c,colour)
      case 'background': {                                                                            // dt: cover-fit scaling
        const sp = this.sprite(e.sprite); if (!sp) return;
        const sw = sp.width, sh = sp.height;
        let dw = aw, dh = Math.trunc(sh * aw / sw), dy = Math.trunc((ah - dh) / 2), dx = 0;
        if (dh > ah) { dy = 0; dh = ah; dw = Math.trunc(sw * ah / sh); dx = Math.trunc((aw - dw) / 2); }
        ctx.drawImage(this.source(sp), dx, dy, dw, dh); return;
      }
      case 'image': {                                                                                 // nj: plain blit at anchor + offset
        const sp = this.sprite(e.sprite); if (!sp) return;
        ctx.drawImage(this.source(sp), anchor(e.h, aw, sp.width) + e.x, anchor(e.v, ah, sp.height) + e.y); return;
      }
      case 'rotatingImage': {                                                                         // th: rotate about centre, angle += step per tick
        const sp = this.sprite(e.sprite); if (!sp) return;
        const x = anchor(e.h, aw, sp.width) + e.x, y = anchor(e.v, ah, sp.height) + e.y;
        const turn = ((e.step * ticks) & 0xffff) * (2 * Math.PI / 65536);
        ctx.translate(x + sp.width / 2, y + sp.height / 2); ctx.rotate(-turn);
        ctx.drawImage(this.source(sp), -sp.width / 2, -sp.height / 2); return;
      }
      case 'news': return;                                                                            // sv: needs news.ws over HTTP; the client draws nothing when it fails
      case 'text': this.text(ctx, e, aw, ah); return;
      case 'solidBar': case 'spriteBar': case 'frameBar': case 'animatedBar': this.bar(ctx, e, aw, ah, stage, nowMs, frames); return;
    }
  }

  private bar(ctx: CanvasRenderingContext2D, e: Extract<Element, { kind: 'solidBar' | 'spriteBar' | 'frameBar' | 'animatedBar' }>, aw: number, ah: number, stage: LoadingStage, nowMs: number, frames: number): void {
    const x = anchor(e.h, aw, e.width) + e.x, y = anchor(e.v, ah, e.height) + e.y, m = e.width, a = e.height;
    const permille = this.permyriad(stage, nowMs), filled = Math.trunc(permille * m / 10000);
    const clip = (cx: number, cy: number, cw: number, ch: number) => { ctx.beginPath(); ctx.rect(cx, cy, cw, ch); ctx.clip(); };
    if (e.kind === 'solidBar') {                                                                       // cc / rs
      outline(ctx, x - 2, y, m + 4, a + 2, e.borderColour); outline(ctx, x - 1, y + 1, m + 2, a, 0);
      ctx.fillStyle = rgbCss(e.fillColour); ctx.fillRect(x, y + 2, filled, a - 2);
      ctx.fillStyle = '#000'; ctx.fillRect(x + filled, y + 2, m - filled, a - 2);
    } else if (e.kind === 'spriteBar') {                                                               // oda
      outline(ctx, x - 2, y, m + 4, a + 2, e.borderColour); outline(ctx, x - 1, y + 1, m + 2, a, 0);
      const fill = this.sprite(e.fill);
      if (fill) { ctx.save(); clip(x, y + 2, filled, a - 2); this.tile(ctx, fill, x, y + 2, m, a); ctx.restore(); }
    } else {                                                                                           // ms / oca
      const [fill, trough, left, right, top, bottom] = [e.fill, e.trough, e.left, e.right, e.top, e.bottom].map(id => this.sprite(id));
      if (fill && trough && left && right && top && bottom) {
        const lw = left.width, rw = right.width, th = top.height, bh = bottom.height;
        ctx.save(); clip(x, y, m, a);
        this.blit(ctx, left, x, y + Math.trunc((a - left.height) / 2));
        this.blit(ctx, right, x + m - rw, y + Math.trunc((a - right.height) / 2));
        ctx.save(); clip(x, y, m, th); this.tile(ctx, top, x + lw, y, m - rw - lw, a); ctx.restore();
        ctx.save(); clip(x, y + a - bh, m, bh); this.tile(ctx, bottom, x + lw, y + a - bh, m - rw - lw, a); ctx.restore();
        ctx.restore();
        const ix = lw + x, ir = x + m - rw, iy = th + y, ib = y + a - bh, iw = ir - ix, ih = ib - iy;
        const fw = Math.trunc(iw * permille / 10000);
        ctx.save(); clip(ix, iy, fw, ih);
        if (e.kind === 'animatedBar') {                                                                // oca: stripes scroll by speed*frame/10 modulo the sprite width
          const sw = fill.width, scroll = sw ? Math.trunc(e.speed * frames / 10) % sw : 0;
          this.tile(ctx, fill, scroll + ix - sw, iy, iw + sw - scroll, ih);
        } else this.tile(ctx, fill, ix, iy, iw, ih);
        ctx.restore();
        ctx.save(); clip(ix + fw, iy, ir - ix - fw, ih); this.tile(ctx, trough, ix, iy, iw, ih); ctx.restore();
      }
    }
    // rs.a: stage text, centred in the bar; appended with the stage number when the percent stalls for 10 s.
    const font = this.fonts.get(e.font);
    if (font) {
      let text = stage.text;
      if (nowMs - this.lastChangeMs > 10000) text += ` (${stage.stage})`;
      const tw = measureText(font.metrics, text, () => 0);
      this.line(ctx, font, text, x + Math.trunc(m / 2) - Math.trunc(tw / 2), y + e.textY + 4 + Math.trunc(a / 2), e.textColour, 0);
    }
  }

  /** `rs.c(int)`: displayed progress in 1/10000, gliding towards the next target at the speed it has been moving. */
  private permyriad(stage: LoadingStage, nowMs: number): number {
    const p = stage.percent;
    let value = p * 100;
    if (this.lastPercent === p && p !== 0) {
      const info = STAGES[Math.min(Math.max(stage.stage, 0), STAGES.length - 1)];
      const target = info[2] && p < info[1] ? p + 1 : stage.stage < 0 || stage.stage >= STAGES.length - 1 ? 100 : info[0] === p ? info[1] : info[0];
      const since = this.lastChangeMs - stage.stageStartMs;
      if (p < target && since > 0) {
        const total = (target - p) * Math.trunc(since * 10000 / p), done = 10000 * (nowMs - this.lastChangeMs);
        value = done >= total ? target * 100 : Math.trunc(done * ((target - p) * 100) / total + p * 100);
      }
    } else { this.lastPercent = p; this.lastChangeMs = nowMs; }
    return value;
  }

  private text(ctx: CanvasRenderingContext2D, e: Extract<Element, { kind: 'text' }>, aw: number, ah: number): void {
    const font = this.fonts.get(e.font); if (!font) return;
    const x = anchor(e.h, aw, e.width) + e.x, y = anchor(e.v, ah, e.height) + e.y, m = font.metrics;
    const step0 = e.lineHeight || m.baseline;
    const wraps = e.width > 0 && (m.ascent + m.descent + step0 <= e.height || step0 * 2 <= e.height);
    const lines = wrapText(m, e.text, wraps ? e.width : undefined, () => 0), n = lines.length;
    let mode = e.alignY, step = step0, baseline: number;
    if (mode === 3 && n === 1) mode = 1;
    if (mode === 0) baseline = y + m.ascent;
    else if (mode === 1) baseline = y + Math.trunc((e.height - m.ascent - m.descent - (n - 1) * step) / 2) + m.ascent;
    else if (mode === 2) baseline = y + e.height - m.descent - (n - 1) * step;
    else { let gap = Math.trunc((e.height - m.ascent - m.descent - (n - 1) * step) / (n + 1)); if (gap < 0) gap = 0; baseline = y + m.ascent + gap; step += gap; }
    for (let i = 0; i < n; i++) {
      const tw = measureText(m, lines[i], () => 0);
      const lx = e.alignX === 1 ? x + Math.trunc((e.width - tw) / 2) : e.alignX === 2 ? x + e.width - tw : x;
      this.line(ctx, font, lines[i], lx, baseline + i * step, e.colour, e.shadow);
    }
  }

  /** One text line with the pen at x and the baseline at y (`la.a(...)`): `<col=>`/`<shad=>` tags, optional shadow. */
  private line(ctx: CanvasRenderingContext2D, font: Font, text: string, x: number, baseline: number, colour: number, shadow: number): void {
    const m = font.metrics, base = colour;
    let pen = x, prev = -1, c = colour, sh = shadow === -1 ? 0 : shadow;
    const top = baseline - m.baseline;
    for (const t of fontTokens(text)) {
      if ('tag' in t) {
        const tag = t.tag;
        if (tag.startsWith('col=')) { const v = parseInt(tag.slice(4), 16); if (!Number.isNaN(v)) c = v | 0xff000000; }
        else if (tag === '/col') c = base;
        else if (tag.startsWith('shad=')) { const v = parseInt(tag.slice(5), 16); if (!Number.isNaN(v)) sh = v | 0xff000000; }
        else if (tag === '/shad') sh = 0;
        continue;
      }
      const ch = t.character;
      if (prev !== -1 && m.kerning) pen += m.kerning[(prev << 8) | ch] ?? 0;
      const frame = font.glyphs.frames[ch];
      if (frame && frame.width && frame.height) {
        if (sh !== 0) this.glyph(ctx, font, ch, sh, pen + frame.offsetX + 1, top + frame.offsetY + 1);
        this.glyph(ctx, font, ch, c, pen + frame.offsetX, top + frame.offsetY);
      }
      pen += (m.advances[ch] ?? 0); prev = ch;
    }
  }

  private glyph(ctx: CanvasRenderingContext2D, font: Font, ch: number, argb: number, x: number, y: number): void {
    const frame = font.glyphs.frames[ch];
    const rgb = argb & 0xffffff, alpha = (argb >>> 24) || 255;
    const key = `${font.id}:${ch}:${rgb}`;
    let cv = this.glyphs.get(key);
    if (!cv) {
      cv = this.makeCanvas(frame.width, frame.height);
      const g = cv.getContext('2d')!, img = g.createImageData(frame.width, frame.height);
      const d = new Uint32Array(img.data.buffer);
      const abgr = ((0xff << 24) | ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >>> 16) & 0xff)) >>> 0;
      for (let i = 0; i < frame.pixels.length; i++) if (frame.pixels[i] >>> 24) d[i] = abgr;
      g.putImageData(img, 0, 0);
      if (this.glyphs.size > 4000) this.glyphs.clear();
      this.glyphs.set(key, cv);
    }
    if (alpha !== 255) ctx.globalAlpha = alpha / 255;
    ctx.drawImage(cv as unknown as CanvasImageSource, x, y);
    ctx.globalAlpha = 1;
  }

  private sprite(id: number): Sprite | undefined { return this.sprites.get(id); }

  /** The drawable for a sprite: the decoded JPEG (RGBA), or a revision sprite's whole canvas (`f.A()` x `f.ca()`) with frame 0 at its offsets. */
  private source(sp: Sprite): CanvasImageSource {
    if (sp.canvas) return sp.canvas as unknown as CanvasImageSource;
    const { width, height } = sp, cv = this.makeCanvas(width, height), g = cv.getContext('2d')!;
    if (sp.rgba) { const img = g.createImageData(width, height); img.data.set(sp.rgba); g.putImageData(img, 0, 0); sp.canvas = cv; return cv as unknown as CanvasImageSource; }
    const f = sp.sheet!.frames[0];
    if (f.width && f.height) {
      const img = g.createImageData(f.width, f.height), d = new Uint32Array(img.data.buffer);
      for (let i = 0; i < f.pixels.length; i++) {
        const p = f.pixels[i];
        d[i] = (((p >>> 24) << 24) | ((p & 0xff) << 16) | (p & 0xff00) | ((p >>> 16) & 0xff)) >>> 0;
      }
      g.putImageData(img, f.offsetX, f.offsetY);
    }
    sp.canvas = cv; return cv as unknown as CanvasImageSource;
  }
  private blit(ctx: CanvasRenderingContext2D, sp: Sprite, x: number, y: number): void { ctx.drawImage(this.source(sp), x, y); }
  /** `f.a(x,y,w,h)` (`DA`): repeat the sprite over a w x h area anchored at (x,y); the caller's clip bounds the visible part. */
  private tile(ctx: CanvasRenderingContext2D, sp: Sprite, x: number, y: number, w: number, h: number): void {
    const tw = sp.width, th = sp.height; if (!tw || !th || w <= 0 || h <= 0) return;
    const cv = this.source(sp);
    for (let ty = 0; ty < h; ty += th) for (let tx = 0; tx < w; tx += tw) ctx.drawImage(cv, x + tx, y + ty);
  }
}

/** `pe.a` / `op.a`: left/top, centre ((area - size) / 2) and right/bottom anchors within max(nominal, canvas). */
function anchor(mode: number, area: number, size: number): number {
  if (mode === 1) return Math.trunc((area - size) / 2);
  if (mode === 2) return area - size;
  return 0;
}
/** `la.b(x,y,w,h,rgb,0)`: 1 px rectangle outline. */
function outline(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rgb: number): void {
  ctx.fillStyle = rgbCss(rgb);
  ctx.fillRect(x, y, w, 1); ctx.fillRect(x, y + h - 1, w, 1); ctx.fillRect(x, y, 1, h); ctx.fillRect(x + w - 1, y, 1, h);
}
function need(files: Map<number, Uint8Array>, file: number, what: string): Uint8Array {
  const bytes = files.get(file);
  if (!bytes) throw new Error(`Loading screen data ${what} is missing`);
  return bytes;
}
