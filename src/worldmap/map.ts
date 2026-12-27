/**
 * The tile renderer of the 623 world map (rj.java): per-tile floor colours (blurred underlays, overlay colours), overlay tile shapes drawn
 * through the qc.a masks, wall lines and map-scene sprites of locs, the upper-layer tiles. Everything is integer pixel work on a
 * Uint32 frame buffer exactly as the client's software path computes it (view maths of rj.a(r)/rj.b).
 */
import { adjustOverlayLight, adjustUnderlayLight, rgbToHsl } from '../scene/color.ts';
import { clientPalette, paletteIndex } from './palette.ts';
import type { LocType, Overlay, Underlay } from '../scene/defs.ts';
import type { MaterialTable } from '../scene/materials.ts';
import { areaBounds, decodeAreaTiles, type AreaTiles, type LayerTile, type MapArea } from './format.ts';
import { shapeMasks } from './shapeMasks.ts';

/** ARGB int -> ABGR little-endian pixel */
export const abgr = (argb: number) => (((argb & 0xff00ff00) | ((argb >> 16) & 0xff) | ((argb & 0xff) << 16)) >>> 0);
const WHITE = abgr(0xffffffff), WALL = abgr(0xffcccccc), DOOR = abgr(0xffcc0000);

export class Frame {
  readonly data: Uint32Array;
  constructor(readonly w: number, readonly h: number) { this.data = new Uint32Array(w * h); }
  clear(c: number) { this.data.fill(c); }
  /** r2.J */
  fill(x: number, y: number, w: number, h: number, c: number) {
    if (c === 0) return;
    const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(this.w, x + w), y1 = Math.min(this.h, y + h);
    // A rectangle wholly outside must not reach TypedArray.fill: a negative end counts from the end of the array and fills the frame.
    if (x1 <= x0) return;
    for (let j = y0; j < y1; j++) this.data.fill(c, j * this.w + x0, j * this.w + x1);
  }
  /** r2.m: vertical line */
  vline(x: number, y: number, h: number, c: number) { if (x < 0 || x >= this.w) return; const y1 = Math.min(this.h, y + h); for (let j = Math.max(0, y); j < y1; j++) this.data[j * this.w + x] = c; }
  /** r2.XA: horizontal line */
  hline(x: number, y: number, w: number, c: number) { if (y < 0 || y >= this.h) return; const x1 = Math.min(this.w, x + w); for (let i = Math.max(0, x); i < x1; i++) this.data[y * this.w + i] = c; }
  /** r2.IA: tile through a shape mask (overlay colour where the mask is set, else the underlay colour) */
  mask(x: number, y: number, w: number, h: number, under: number, over: number, mask: Int8Array, size: number) {
    const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(this.w, x + w), y1 = Math.min(this.h, y + h);
    for (let j = y0; j < y1; j++) {
      const row = Math.floor(((j - y) * size) / h) * size;
      for (let i = x0; i < x1; i++) { const c = mask[row + Math.floor(((i - x) * size) / w)] ? over : under; if (c !== 0) this.data[j * this.w + i] = c; }
    }
  }
}

export interface MapSceneDef { sprite: number; colour: number; scaled: boolean }
export interface SpriteSource { get(id: number): { sheet: { width: number; height: number; frames: { offsetX: number; offsetY: number; width: number; height: number }[] }; frames: HTMLCanvasElement[] } | undefined }

export interface MapEnv {
  underlays: Map<number, Underlay>;
  overlays: Map<number, Overlay>;
  materials: MaterialTable | undefined;
  /** raw loc definitions of every loc id used by the area */
  locs: Map<number, LocType>;
  mapScenes: Map<number, MapSceneDef>;
}

/** fga.q == 1: the loc has an option (door/gate lines are drawn red). */
function interactive(lt: LocType): boolean {
  if (lt.interactType >= 0) return lt.interactType > 0;
  return (lt.types?.length === 1 && lt.types[0] === 10) || lt.actions.some(a => a !== null);
}

/** Visible tile window and its pixel rectangle (rj.a(int x8): I, u, P, B, w, K, F, M). */
export interface View { I: number; u: number; P: number; B: number; w: number; K: number; F: number; M: number }

export interface Placed { n: number; x: number; y: number; flag: boolean }

export class AreaMap {
  readonly tiles: AreaTiles;
  readonly originX: number; readonly originY: number; readonly width: number; readonly height: number;
  /** blurred base-layer floor colours (ABGR, 0 = none) */
  private floor: Uint32Array;
  /** overlay colour by overlay id + 1 (ABGR) */
  private overlayColour: Uint32Array;
  /** a(sheet, x, y) of loc ids per base tile */
  readonly elements: Placed[] = [];

  constructor(readonly area: MapArea, bytes: Uint8Array, private readonly env: MapEnv, hueShift = 0, lightShift = 0) {
    this.tiles = decodeAreaTiles(area, bytes);
    ({ originX: this.originX, originY: this.originY, width: this.width, height: this.height } = areaBounds(area));
    this.overlayColour = this.computeOverlayColours(hueShift, lightShift);
    this.floor = this.blur(this.tiles.underlay, hueShift, lightShift);
    this.colourLayers(hueShift, lightShift);
  }

  /** Distinct loc ids the area references (to pre-resolve their definitions). */
  locIds(): Set<number> {
    const s = new Set<number>(), t = this.tiles;
    for (let i = 0; i < t.loc.length; i++) { const v = t.loc[i]; if (v && v !== 0xffff) s.add(v - 1); }
    for (const m of t.multi.values()) for (const v of m.locs) s.add(v);
    for (const sq of t.layers) for (const col of sq) for (const list of col) if (list) for (const lt of list) if (lt.locs) for (const v of lt.locs) s.add(v);
    return s;
  }

  /** rj.a(fa, hue, light): overlay colour table. */
  private computeOverlayColours(hue: number, light: number): Uint32Array {
    const pal = clientPalette();
    let max = 0; for (const id of this.env.overlays.keys()) max = Math.max(max, id);
    const out = new Uint32Array(max + 2);
    const shift = (hsl: number) => { let l = (hsl & 0x7f) + light; l = l < 0 ? 0 : l > 127 ? 127 : l; return ((hsl + hue) & 0xfc00) + (hsl & 0x380) + l; };
    for (const [id, o] of this.env.overlays) {
      let tex = o.textureId; const mat = tex >= 0 ? this.env.materials?.get(tex) : undefined;
      if (tex >= 0 && (!mat || !mat.valid)) tex = -1; // ah.m is the cleared 'valid' column: such textures use the plain colour
      const secondary = o.secondaryRgb !== -1 ? rgbToHsl(o.secondaryRgb) : -1;
      let argb = 0;
      if (secondary >= 0) argb = 0xff000000 | pal[paletteIndex(adjustOverlayLight(shift(secondary), 96))];
      else if (tex >= 0 && mat) argb = 0xff000000 | pal[paletteIndex(adjustOverlayLight(mat.averageHsl, 96))];
      else if (o.hidden) argb = 0;
      else argb = 0xff000000 | pal[paletteIndex(adjustOverlayLight(shift(o.hsl), 96))];
      out[id + 1] = abgr(argb);
    }
    return out;
  }

  /** rj.a(byte[], byte[], short[], hue, light): 10x10 box-blurred underlay colours. */
  private blur(ids: Uint8Array, hueShift: number, lightShift: number): Uint32Array {
    const W = this.width, Z = this.height, pal = clientPalette();
    const out = new Uint32Array(W * Z);
    const sh = new Int32Array(Z), ss = new Int32Array(Z), sl = new Int32Array(Z), sm = new Int32Array(Z), sn = new Int32Array(Z);
    const defs: (Underlay | undefined)[] = []; for (const [id, u] of this.env.underlays) defs[id] = u;
    for (let x = -5; x < W; x++) {
      const add = x + 5, rem = x - 5;
      for (let y = 0; y < Z; y++) {
        let v: number;
        if (add < W && (v = ids[add + y * W]) > 0) { const d = defs[v - 1]; if (d) { sh[y] += d.hue; ss[y] += d.saturation; sl[y] += d.lightness; sm[y] += d.hueMultiplier; sn[y]++; } }
        if (rem >= 0 && (v = ids[rem + y * W]) > 0) { const d = defs[v - 1]; if (d) { sh[y] -= d.hue; ss[y] -= d.saturation; sl[y] -= d.lightness; sm[y] -= d.hueMultiplier; sn[y]--; } }
      }
      if (x < 0) continue;
      let h = 0, s = 0, l = 0, m = 0, n = 0;
      for (let y = -5; y < Z; y++) {
        const a = y + 5, r = y - 5;
        if (a < Z) { h += sh[a]; s += ss[a]; l += sl[a]; m += sm[a]; n += sn[a]; }
        if (r >= 0) { h -= sh[r]; s -= ss[r]; l -= sl[r]; m -= sm[r]; n -= sn[r]; }
        if (y >= 0 && n > 0) {
          const idx = x + y * W;
          if (ids[idx] === 0) { out[idx] = 0; continue; }
          out[idx] = this.hslColour(pal, m === 0 ? 0 : packHslSplit(((h * 256) / m) | 0, (s / n) | 0, (l / n) | 0), hueShift, lightShift);
        }
      }
    }
    return out;
  }

  private hslColour(pal: Int32Array, hsl: number, hue: number, light: number): number {
    let l = (hsl & 0x7f) + light; l = l < 0 ? 0 : l > 127 ? 127 : l;
    const v = ((hsl + hue) & 0xfc00) + (hsl & 0x380) + l;
    return abgr(0xff000000 | pal[paletteIndex(adjustUnderlayLight(v, 96))]);
  }

  private colourLayers(hue: number, light: number) {
    const W = this.width, Z = this.height;
    for (const layer of this.tiles.layers) {
      const ids = new Uint8Array(W * Z);
      layer.forEach((col, sx) => col.forEach((list, sy) => { if (list) for (const t of list) ids[sx * 64 + t.x + (sy * 64 + t.y) * W] = t.under; }));
      const colours = this.blur(ids, hue, light);
      layer.forEach((col, sx) => col.forEach((list, sy) => { if (list) for (const t of list) (t as LayerTile & { colour?: number }).colour = colours[sx * 64 + t.x + (sy * 64 + t.y) * W]; }));
    }
  }

  floorAt(x: number, y: number): number { return x >= 0 && y >= 0 && x < this.width && y < this.height ? this.floor[x + y * this.width] : 0; }

  /**
   * rj.b: draws the window `v` of the map into `f`. `zoomP` = rj.p (mask size), `bg` = background ARGB (-1: checkerboard), `check` = checker
   * colour B. Returns nothing; the frame holds the map and the caller overlays sprites via `sceneSprites`.
   */
  render(f: Frame, v: View, zoomP: number, bg: number) {
    const sx = Math.trunc(((v.F - v.w) * 65536) / (v.P - v.I)), sy = Math.trunc(((v.M - v.K) * 65536) / (v.u - v.B));
    const W = this.width, Z = this.height, t = this.tiles;
    let n17 = v.P - v.I, n18 = v.u - v.B;
    if (v.P < W) n17++;
    if (v.u < Z) n18++;
    const checkA = abgr(-11840664);
    const bgColour = (i: number, j: number) => {
      if (bg !== -1) return abgr(0xff000000 | bg);
      return ((i + v.I) & 4) !== ((j + v.u) & 4) ? checkA : abgr(0xff2e5a1e);
    };
    for (let i = 0; i < n17; i++) {
      const px1 = ((sx * (i + 1)) >> 16) + v.w, px0 = ((sx * i) >> 16) + v.w, pw = px1 - px0;
      if (pw <= 0) continue;
      const tx = v.I + i;
      for (let j = 0; j < n18; j++) {
        const py0 = v.M - ((sy * (j + 1)) >> 16), py1 = v.M - ((sy * j) >> 16), ph = py1 - py0;
        if (ph <= 0) continue;
        const ty = j + v.B;
        if (tx < 0 || tx >= W) { f.fill(px0 - v.w, py0 - v.K, pw, ph, bgColour(i, j)); continue; }
        let colour = 0, overlay = 0, loc = 0;
        const idx = tx + ty * W, inside = ty >= 0 && ty < Z;
        if (inside) { colour = this.floor[idx]; overlay = t.overlay[idx]; loc = t.loc[idx]; }
        if (colour === 0 && overlay === 0 && loc === 0) { f.fill(px0 - v.w, py0 - v.K, pw, ph, bgColour(i, j)); continue; }
        this.drawTile(f, px0 - v.w, py0 - v.K, pw, ph, colour, overlay, inside ? t.shape[idx] : 0, true, zoomP);
        if (loc > 0) {
          if (loc === 0xffff) { const m = t.multi.get((tx << 16) | ty); if (m) this.drawWalls(f, px0 - v.w, py0 - v.K, pw, ph, m.locs, m.rots); }
          else this.drawWalls(f, px0 - v.w, py0 - v.K, pw, ph, [loc - 1], [t.locRot[idx]]);
        }
      }
    }
  }

  /** rj.a(r, x, y, w, h, colour, overlay, shape, ..): floor of one tile. */
  private drawTile(f: Frame, x: number, y: number, w: number, h: number, colour: number, overlay: number, shape: number, base: boolean, size: number) {
    if (!(base || colour !== 0 || overlay > 0)) return;
    if (overlay === 0) { f.fill(x, y, w, h, colour); return; }
    const s = shape & 0x3f;
    const over = this.overlayColour[overlay] ?? 0;
    if (s === 0 || w <= 1 || h <= 1) { if (base || over !== 0) f.fill(x, y, w, h, over); return; }
    let sh = s, rot = (shape >> 6) & 3;
    if (sh === 9) { sh = 1; rot = (rot + 1) & 3; }
    else if (sh === 10) { rot = (rot + 3) & 3; sh = 1; }
    else if (sh === 11) { sh = 8; rot = (3 + rot) & 3; }
    f.mask(x, y, w, h, colour, over, shapeMasks(size)[sh - 1][rot], size);
  }

  /** wall / door lines of locs without a map-scene sprite */
  private drawWalls(f: Frame, x: number, y: number, w: number, h: number, locs: ArrayLike<number>, rots: ArrayLike<number>) {
    const right = w === 1 ? x : x + w - 1, bottom = h === 1 ? y : y + h - 1;
    for (let i = 0; i < locs.length; i++) {
      const code = rots[i] & 0x3f;
      if (code !== 0 && code !== 2 && code !== 3 && code !== 9) continue;
      const lt = this.env.locs.get(locs[i]); if (!lt || lt.mapScene !== -1) continue;
      const col = interactive(lt) ? DOOR : WALL, rot = (rots[i] >> 6) & 3;
      if (code === 0) {
        if (rot === 0) f.vline(x, y, h, col); else if (rot === 1) f.hline(x, y, w, col); else if (rot === 2) f.vline(right, y, h, col); else f.hline(x, bottom, w, col);
      } else if (code === 2) {
        if (rot === 0) { f.vline(x, y, h, WHITE); f.hline(x, y, w, col); }
        else if (rot === 1) { f.vline(right, y, h, WHITE); f.hline(x, y, w, col); }
        else if (rot === 2) { f.vline(right, y, h, WHITE); f.hline(x, bottom, w, col); }
        else { f.vline(x, y, h, WHITE); f.hline(x, bottom, w, col); }
      } else if (code === 3) {
        if (rot === 0) f.hline(x, y, 1, col); else if (rot === 1) f.hline(right, y, 1, col); else if (rot === 2) f.hline(right, bottom, 1, col); else f.hline(x, bottom, 1, col);
      } else if (rot === 0 || rot === 2) { for (let k = 0; k < h; k++) f.hline(x + k, bottom - k, 1, col); }
      else for (let k = 0; k < h; k++) f.hline(x + k, y + k, 1, col);
    }
  }

  /** Upper-layer tiles in the window (rj.b second half): invokes `tile(layerIndex, tile, px, py, pw, ph)` for each. */
  forLayerTiles(v: View, fn: (layer: number, t: LayerTile & { colour?: number }, x: number, y: number, w: number, h: number) => void) {
    const sx = Math.trunc(((v.F - v.w) * 65536) / (v.P - v.I)), sy = Math.trunc(((v.M - v.K) * 65536) / (v.u - v.B));
    const L = this.originX, O = this.originY;
    let x0 = v.I >> 6, y0 = v.B >> 6; if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0;
    let x1 = v.P >> 6, y1 = v.u >> 6; const cols = this.tiles.layers[0].length, rows = this.tiles.layers[0][0].length;
    if (x1 >= cols) x1 = cols - 1; if (y1 >= rows) y1 = rows - 1;
    for (let l = 0; l < 3; l++) for (let a = x0; a <= x1; a++) for (let b = y0; b <= y1; b++) {
      const list = this.tiles.layers[l][a][b]; if (!list) continue;
      const bx = (a + (L >> 6)) * 64, by = (b + (O >> 6)) * 64;
      for (const t of list) {
        const rx = bx + t.x - L - v.I, ry = by + t.y - O - v.B;
        const px0 = ((sx * rx) >> 16) + v.w, px1 = ((sx * (rx + 1)) >> 16) + v.w, py1 = v.M - ((sy * ry) >> 16), py0 = v.M - ((sy * (ry + 1)) >> 16);
        fn(l, t as LayerTile & { colour?: number }, px0, py0, px1 - px0, py1 - py0);
      }
    }
  }

  drawLayerTile(f: Frame, t: LayerTile & { colour?: number }, x: number, y: number, w: number, h: number, zoomP: number) {
    this.drawTile(f, x, y, w, h, t.colour ?? 0, t.overlay & 0xff, t.shape, false, zoomP);
    if (t.locs && t.rots) this.drawWalls(f, x, y, w, h, t.locs, t.rots);
  }
}

/** hm.a(sat, light, hue): packed HSL as the client builds it for blended floors (lightness thresholds reduce saturation). */
function packHslSplit(hue: number, sat: number, light: number): number {
  if (light > 243) sat >>= 4; else if (light > 217) sat >>= 3; else if (light > 192) sat >>= 2; else if (light > 179) sat >>= 1;
  return (((hue & 0xff) >> 2) << 10) + ((sat >> 5) << 7) + (light >> 1);
}
