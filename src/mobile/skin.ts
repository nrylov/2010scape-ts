/**
 * The OSRS Mobile left edge (logout, chat, keyboard, the framed hotkey rail, Hotkeys, popout), composed in the original's own sprite
 * pixels from the overlay pack (tools/extract-osrs-sprites.ts --mobile) and scaled as one picture. Sizes are sprite pixels;
 * src/layout/mobile.ts places the boxes. Without a pack the same shapes are drawn in code.
 */
import { overlaySprites } from '../cache/overlaySprites.ts';
import { OSM } from '../layout/mobile.ts';
import { drawGlyph, type Glyph, STONE_EDGE, PARCH } from './icons.ts';

export type Part = 'top' | 'slot' | 'toggle' | 'popout' | 'rail';
export interface Face {
  part: Part;
  /** top: light = active toggle; red = lit. slot: red = lit. */
  tone?: 'dark' | 'light' | 'red';
  icon?: HTMLCanvasElement;
  /** code-drawn icon when the pack has none */
  glyph?: Glyph;
}
type Ctx = CanvasRenderingContext2D;
const FLAT = { dark: '#4f4639', light: '#6c6355', red: '#76302a' };

function stone(x: Ctx, name: string, l: number, t: number, w: number, h: number, tone: keyof typeof FLAT) {
  const s = overlaySprites.canvas(name);
  if (s) { x.drawImage(s, l, t, w, h); return; }
  x.fillStyle = STONE_EDGE; x.beginPath(); x.roundRect(l + 1, t + 1, w - 2, h - 2, 5); x.fill();
  x.fillStyle = FLAT[tone]; x.beginPath(); x.roundRect(l + 2, t + 2, w - 4, h - 4, 4); x.fill();
}
/** The dark frame behind the rail and the popout button: nine 3 px pieces. */
function frame(x: Ctx, l: number, t: number, w: number, h: number) {
  const n = ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'].map(p => overlaySprites.canvas(`hotkey-frame-${p}`));
  if (n.some(p => !p)) { x.fillStyle = STONE_EDGE; x.fillRect(l, t, w, h); x.fillStyle = '#2b241a'; x.fillRect(l + 2, t + 2, w - 4, h - 4); return; }
  const c = n[0]!.width, xs = [l, l + c, l + w - c], ys = [t, t + c, t + h - c], ws = [c, w - 2 * c, c], hs = [c, h - 2 * c, c];
  n.forEach((p, i) => x.drawImage(p!, xs[i % 3], ys[Math.floor(i / 3)], ws[i % 3], hs[Math.floor(i / 3)]));
}
const centred = (x: Ctx, i: HTMLCanvasElement, w: number, h: number) => x.drawImage(i, Math.round((w - i.width) / 2), Math.round((h - i.height) / 2));

function compose(x: Ctx, f: Face, w: number, h: number) {
  const tone = f.tone ?? 'dark';
  if (f.part === 'rail') {
    frame(x, OSM.frameInset, OSM.cap - 2, w - 2 * OSM.frameInset, h - OSM.cap + 2);
    const cap = overlaySprites.canvas('hotkey-cap');
    if (cap) x.drawImage(cap, 0, 0); else stone(x, '', 0, 0, w, OSM.cap, 'dark');
    return;
  }
  if (f.part === 'popout') { frame(x, 0, 0, w, h); stone(x, 'hotkey-bg-popout', 3, 3, w - 6, h - 6, tone); }
  else if (f.part === 'toggle') stone(x, 'hotkey-bg-toggle', 0, 0, w, h, tone);
  else if (f.part === 'slot') stone(x, tone === 'red' ? 'hotkey-bg-slot-red' : 'hotkey-bg-slot', 0, 0, w, h, tone);
  else stone(x, tone === 'dark' ? 'hotkey-bg-top' : `hotkey-bg-top-${tone}`, 0, 0, w, h, tone);
  if (f.part === 'toggle') {
    if (f.icon) x.drawImage(f.icon, Math.round((w - f.icon.width) / 2), 4);
    const label = overlaySprites.canvas('hotkey-label');
    if (label) x.drawImage(label, Math.round((w - label.width) / 2), 19);
  } else if (f.icon) centred(x, f.icon, w, h);
}

const scratch: HTMLCanvasElement[] = [];
function sized(i: number, w: number, h: number): Ctx {
  const c = scratch[i] ??= document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d')!; x.imageSmoothingEnabled = false; return x;
}
/** Paints `f` into `c` at `cssW` x `cssH`: nearest-neighbour up to a whole multiple, then smoothed down, like the original's scaling. */
export function paintFace(c: HTMLCanvasElement, f: Face, cssW: number, cssH: number, dpr: number) {
  const { w, h } = OSM[f.part], W = Math.max(1, Math.round(cssW * dpr)), H = Math.max(1, Math.round(cssH * dpr)), n = Math.max(1, Math.ceil(W / w));
  const small = sized(0, w, h); compose(small, f, w, h);
  const big = sized(1, w * n, h * n); big.drawImage(small.canvas, 0, 0, w * n, h * n);
  c.width = W; c.height = H; c.style.width = `${cssW}px`; c.style.height = `${cssH}px`;
  const x = c.getContext('2d')!; x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(big.canvas, 0, 0, W, H);
  // whatever the pack lacks is drawn at full resolution
  const k = W / w, glyph = (g: Glyph, size: number, cx: number, cy: number) => {
    const s = sized(2, Math.round(size * k), Math.round(size * k)); drawGlyph(s, g, s.canvas.width, f.tone === 'red');
    x.drawImage(s.canvas, Math.round(cx * k - s.canvas.width / 2), Math.round(cy * k - s.canvas.height / 2));
  };
  if (!f.icon && f.glyph) glyph(f.glyph, f.part === 'toggle' ? 16 : 28, w / 2, f.part === 'toggle' ? 10 : h / 2);
  if (f.part === 'toggle' && !overlaySprites.canvas('hotkey-label')) { x.font = `${Math.round(11 * k)}px Verdana,Arial,sans-serif`; x.textAlign = 'center'; x.fillStyle = PARCH; x.fillText('Hotkeys', W / 2, 29 * k); }
}
