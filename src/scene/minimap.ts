/**
 * Top-down minimap image from the loaded terrain: classic client look (blended underlay / overlay colours at fixed light 96
 * with the minimap palette brightness, tile-shape overlays, wall lines). North is up. Scene icons (map-scene sprites) and
 * dynamic dots are not drawn here.
 */
import { adjustOverlayLight, adjustUnderlayLight, hslPalette, packHsl } from './color.ts';
import { tileShapeTriangles, UNLIT_BRIGHTNESS, type SceneData } from './region.ts';
import type { Placement } from './defs.ts';
import { decodeElement, type MapElement } from '../worldmap/format.ts';

const WALL = 0xeeeeee, DOOR = 0xee0000;

export async function renderMinimap(data: SceneData, centerX: number, centerY: number, sizePx: number, pxPerTile = 4, plane = 0, base?: HTMLCanvasElement): Promise<HTMLCanvasElement> {
  const [underlays, overlays] = await data.floors();
  const tiles = base ? Math.floor(sizePx / pxPerTile) : Math.ceil(sizePx / pxPerTile) + 1, half = Math.floor(tiles / 2);
  const x0 = Math.floor(centerX) - half, y0 = Math.floor(centerY) - half;
  const pal = hslPalette(0.95);
  const canvas = document.createElement('canvas'); canvas.width = sizePx; canvas.height = sizePx;
  const g = canvas.getContext('2d')!;
  const img = g.createImageData(sizePx, sizePx), px = new Uint32Array(img.data.buffer);
  if (base) { g.drawImage(base, 0, 0); img.data.set(g.getImageData(0, 0, sizePx, sizePx).data); } else px.fill(0xff000000);
  const rgbOf = (hsl: number) => (hsl < 0 ? 0 : pal[hsl & 0xffff]);
  const abgr = (rgb: number) => 0xff000000 | ((rgb & 255) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 255);
  // blended underlay colours over the window (+5 radius), classic 10-wide window
  const R = 5, W = tiles + 2 * R + 2, bx0 = x0 - R - 1, by0 = y0 - R - 1;
  const uid = new Uint8Array(W * W);
  for (let i = 0; i < W; i++) for (let j = 0; j < W; j++) uid[i * W + j] = data.tileInfo(plane, bx0 + i, by0 + j).underlay;
  const blended = (x: number, y: number): number => {
    const i = x - bx0, j = y - by0;
    if (!uid[i * W + j]) return -1;
    let h = 0, s = 0, l = 0, m = 0, n = 0;
    for (let a = i - 4; a <= i + 5; a++) for (let b = j - 4; b <= j + 5; b++) { if (a < 0 || b < 0 || a >= W || b >= W) continue; const u = uid[a * W + b]; if (!u) continue; const d = underlays.get(u - 1); if (!d) continue; h += d.hue; s += d.saturation; l += d.lightness; m += d.hueMultiplier; n++; }
    return n ? packHsl(((h * 256) / m) | 0, (s / n) | 0, (l / n) | 0) : -1;
  };
  const originPx = base ? 0 : (sizePx - tiles * pxPerTile) >> 1; // centre the tile grid
  const cx = (tx: number) => originPx + (tx - x0) * pxPerTile, cy = (ty: number) => originPx + (tiles - 1 - (ty - y0)) * pxPerTile; // y flipped: north up
  if (!base) for (let tx = x0; tx < x0 + tiles; tx++) for (let ty = y0; ty < y0 + tiles; ty++) {
    const t = data.tileInfo(plane, tx, ty);
    const ub = t.underlay ? blended(tx, ty) : -1;
    const underRgb = ub === -1 ? 0 : rgbOf(adjustUnderlayLight(ub, 96));
    let overRgb = -1;
    if (t.overlay) { const o = overlays.get(t.overlay - 1); if (o && (!o.hidden || o.secondaryRgb !== -1)) overRgb = rgbOf(adjustOverlayLight(o.secondaryRgb !== -1 ? rgbToHslLocal(o.secondaryRgb) : o.hsl, 96)); }
    if (!t.underlay && !t.overlay) continue;
    const tris = t.overlay ? tileShapeTriangles(t.shape + 1, t.rotation) : null;
    for (let i = 0; i < pxPerTile; i++) for (let j = 0; j < pxPerTile; j++) {
      const sx = (i + 0.5) / pxPerTile, sy = (j + 0.5) / pxPerTile;
      let useOverlay = false;
      if (tris) for (const f of tris) if (f.overlay && inside(sx, sy, f.pts)) { useOverlay = true; break; }
      const rgb = useOverlay ? overRgb : underRgb;
      if (rgb < 0 || (useOverlay && overRgb === -1)) { if (ub === -1) continue; }
      const X = cx(tx) + i, Y = cy(ty) + (pxPerTile - 1 - j);
      if (X >= 0 && Y >= 0 && X < sizePx && Y < sizePx) px[Y * sizePx + X] = abgr(useOverlay ? overRgb : underRgb);
    }
  }
  // flat overlay colours, then walls
  const ps = await minimapPlacements(data, x0, y0, tiles, plane), put = (X: number, Y: number, rgb: number) => { if (X >= 0 && Y >= 0 && X < sizePx && Y < sizePx) px[Y * sizePx + X] = abgr(rgb); };
  if (base) for (let tx = x0; tx < x0 + tiles; tx++) for (let ty = y0; ty < y0 + tiles; ty++) {
    // vi.a: nothing of a tile whose level is excluded is on the map
    const levels = [0, 1, 2, 3].filter(l => l >= plane && minimapVisible(data, plane, l, tx, ty));
    if (!levels.length) { for (let i = 0; i < pxPerTile * pxPerTile; i++) put(cx(tx) + i % pxPerTile, cy(ty) + ((i / pxPerTile) | 0), 0); continue; }
    // qm.q (overlay opcode 7): the minimap draws the ground in this colour instead of its texture (ks: nArray3), also where the overlay is
    // invisible in the scene (magenta: bridge decks and floors made of locs). The top-down render has neither.
    const floors = levels.map(l => { const t = data.tileInfo(l, tx, ty), o = t.overlay ? overlays.get(t.overlay - 1) : undefined; return { t, flat: o ? o.secondaryRgb : -1, scene: t.underlay > 0 || (!!o && !o.hidden) }; });
    floors.forEach(({ t, flat }, n) => {
      if (flat === -1 || floors.slice(n + 1).some(f => f.flat === -1 && f.scene)) return; // a higher textured floor covers it
      const rgb = flatColour(flat), tris = tileShapeTriangles(t.shape + 1, t.rotation).filter(f => f.overlay);
      for (let i = 0; i < pxPerTile; i++) for (let j = 0; j < pxPerTile; j++) if (tris.some(f => inside((i + 0.5) / pxPerTile, (j + 0.5) / pxPerTile, f.pts))) put(cx(tx) + i, cy(ty) + (pxPerTile - 1 - j), rgb);
    });
  }
  for (const p of ps) {
    if (p.shape > 3 && p.shape !== 9) continue;
    // gw.a looks the definition up by the placed id: a multi-state loc counts as its base type, whatever form it shows now
    const lt = await data.locType(p.id); if (!lt || lt.mapScene >= 0) continue; // a map-scene id replaces the lines, also one without a sprite (invisible barriers)
    const rgb = hasOptions(lt) ? DOOR : WALL;
    for (const [i, j] of wallPixels(p.shape, p.rotation, pxPerTile)) put(cx(p.x) + i, cy(p.y) + j, rgb);
  }
  g.putImageData(img, 0, 0);
  return canvas;
}

/** Pixels (x right, y down, inside the tile's box of `n` pixels) of a wall (gw.a): shape 0 and 2 edges, 3 corner posts, 9 diagonals; shape 1 has none. */
export function wallPixels(shape: number, rotation: number, n = 4): [number, number][] {
  const out: [number, number][] = [], e = n - 1;
  const edge = (r: number) => { for (let k = 0; k < n; k++) out.push(r === 0 ? [0, k] : r === 1 ? [k, 0] : r === 2 ? [e, k] : [k, e]); };
  if (shape === 0) edge(rotation);
  else if (shape === 2) { edge(rotation); edge((rotation + 1) & 3); }
  else if (shape === 3) out.push([rotation === 0 || rotation === 3 ? 0 : e, rotation < 2 ? 0 : e]);
  else if (shape === 9) for (let k = 0; k < n; k++) out.push([k, rotation & 1 ? k : e - k]); // 0 / 2 rise to the north-east, 1 / 3 fall to the south-east
  return out;
}

interface TileFlags { tileFlags(plane: number, x: number, y: number): number; levelOf(plane: number, x: number, y: number): number }
/** vi.a: is map plane `level` of a tile drawn on the minimap of a player on `plane`? Plane-0 flag 2 shows every level, flag 0x10 hides its own. */
export function minimapVisible(d: TileFlags, plane: number, level: number, x: number, y: number): boolean {
  if (d.tileFlags(0, x, y) & 2) return true;
  if (d.tileFlags(level, x, y) & 0x10) return false;
  return d.levelOf(level, x, y) === plane;
}
/** The plane a loc is stored on: one lower over a bridge (lt.a); -1 = below the deck, not on the map. */
const storedPlane = (d: TileFlags, p: Placement) => p.plane - (d.tileFlags(1, p.x, p.y) & 2 ? 1 : 0);

/** Locs (live changes included) in the window that the minimap of `plane` shows, lower planes first. */
async function minimapPlacements(data: SceneData, x0: number, y0: number, tiles: number, plane: number): Promise<Placement[]> {
  const out: Placement[] = [];
  for (let sx = x0 >> 6; sx <= (x0 + tiles - 1) >> 6; sx++) for (let sy = y0 >> 6; sy <= (y0 + tiles - 1) >> 6; sy++) {
    // squares outside the server's window (no key sent) are not loaded: their encrypted loc files cannot be read
    // instanced regions are composed destination squares: the server's keys belong to the template squares, so no key test there
    if (!data.dynamicMode && data.options.keys?.size && !data.options.keys.has((sx << 8) | sy)) continue;
    for (const p of await data.effectivePlacements(sx, sy)) if (p.x >= x0 && p.y >= y0 && p.x < x0 + tiles && p.y < y0 + tiles && p.plane >= plane && storedPlane(data, p) >= 0 && minimapVisible(data, plane, p.plane, p.x, p.y)) out.push(p);
  }
  return out.sort((a, b) => a.plane - b.plane);
}

/** Lit colour of flat, untextured ground. One light value for every tile: the original's varies with relief and nearby walls (its bridge
 *  decks come out near 98, the floor of the Lumbridge windmill between 96 and 118). */
const flatColour = (rgb: number) => hslPalette(UNLIT_BRIGHTNESS)[adjustOverlayLight(rgbToHslLocal(rgb), FLAT_LIGHT)] & 0xffffff;
const FLAT_LIGHT = 104;

/** fga.q (opcode 19 value, else derived in fga.a: single type-10 model list or any visible option). */
function hasOptions(lt: { interactType: number; types: number[] | null; actions: (string | null)[] }): boolean {
  if (lt.interactType >= 0) return lt.interactType > 0;
  return (lt.types?.length === 1 && lt.types[0] === 10) || lt.actions.some(a => a !== null);
}

function inside(x: number, y: number, p: [number, number][]): boolean {
  const [a, b, c] = p, d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (!d) return false;
  const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d, v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
  return u >= 0 && v >= 0 && u + v <= 1;
}
import { rgbToHsl as rgbToHslLocal } from './color.ts';

export interface MinimapIcon { x: number; y: number; spriteId: number; /** map-scene sprite: south-west tile position, drawn rotating with the map texture */ scene?: { rot: number; tilesW: number; tilesH: number; colour: number; scaled: boolean; flipped?: boolean } }
interface MapSceneDef { sprite: number; colour: number; scaled: boolean }
const mapSceneCache = new WeakMap<SceneData, Promise<Map<number, MapSceneDef>>>();
/** Config group 34 (rn.java): op 1 sprite, 2 colour, 3 scale to the loc footprint, 4 no sprite. */
function mapScenes(data: SceneData): Promise<Map<number, MapSceneDef>> {
  let p = mapSceneCache.get(data);
  if (!p) mapSceneCache.set(data, p = (async () => {
    const m = new Map<number, MapSceneDef>();
    for (const [id, b] of await data.cache.files(2, 34)) {
      const d: MapSceneDef = { sprite: -1, colour: 0, scaled: false };
      for (let i = 0; i < b.length;) { const op = b[i++]; if (op === 0) break; if (op === 1) { d.sprite = (b[i] << 8) | b[i + 1]; i += 2; } else if (op === 2) { d.colour = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2]; i += 3; } else if (op === 3) d.scaled = true; else if (op === 4) d.sprite = -1; }
      m.set(id, d);
    }
    return m;
  })());
  return p;
}

const elementCache = new WeakMap<SceneData, Promise<Map<number, MapElement>>>();
/** Map elements (config group 36, vc) with a sprite that belong on the minimap (flag D). */
function elements(data: SceneData): Promise<Map<number, MapElement>> {
  let p = elementCache.get(data);
  if (!p) {
    elementCache.set(data, p = (async () => {
      const m = new Map<number, MapElement>();
      for (const [id, b] of await data.cache.files(2, 36)) { try { const e = decodeElement(id, b); if (e.minimap && e.sprite >= 0) m.set(id, e); } catch { /* unreadable element: no icon */ } }
      return m;
    })());
    p.catch(() => elementCache.delete(data));
  }
  return p;
}
/** vc.a(ri): the element's variable ranges hold (varp first, else varbit). */
async function inRange(data: SceneData, e: MapElement): Promise<boolean> {
  for (const r of [e.range1, e.range2]) {
    if (!r || (r.varp === -1 && r.varbit === -1)) continue;
    const v = r.varp !== -1 ? data.varpValue(r.varp) : await data.varbitValue(r.varbit);
    if (v < r.min || v > r.max) return false;
  }
  return true;
}
/** eu.a: the one loc of a tile whose map function counts: ground decoration, then object, wall, wall decoration. */
const functionRank = (shape: number) => (shape === 22 ? 0 : shape >= 9 ? 1 : shape <= 3 ? 2 : 3);

/** Map-scene sprites and map-function icons of one square for a player on `plane`; `variable` = some icon depends on a client variable. */
export async function squareMapIcons(data: SceneData, sx: number, sy: number, plane: number): Promise<{ icons: MinimapIcon[]; variable: boolean }> {
  const defs = await elements(data), scenes = await mapScenes(data), icons: MinimapIcon[] = []; let variable = false;
  for (const p of await minimapPlacements(data, sx * 64, sy * 64, 64, plane)) {
    const lt = await data.locType(p.id); if (!lt || lt.mapScene < 0 || (p.shape >= 4 && p.shape <= 8)) continue;
    // g.a: map-scene sprite (rn config 34) of a wall, object or ground decoration; rotated only for locs with opcode 97
    const def = scenes.get(lt.mapScene); if (!def || def.sprite < 0) continue;
    const rot = lt.mapSceneRotates ? (p.rotation + lt.mapSceneRotation) & 3 : 0, h = rot & 1 ? lt.sizeX : lt.sizeY, w = rot & 1 ? lt.sizeY : lt.sizeX;
    icons.push({ x: p.x, y: p.y, spriteId: def.sprite, scene: { rot, tilesW: w, tilesH: h, colour: def.colour, scaled: def.scaled, flipped: lt.mapSceneFlipped } });
  }
  // icons: the player's plane and the one above; here the plane a loc is stored on is tested, without the bridge step of the lines above
  const first = new Map<string, Placement>();
  for (const p of await data.effectivePlacements(sx, sy)) {
    const s = storedPlane(data, p); if (s < plane || s > plane + 1 || !minimapVisible(data, plane, s, p.x, p.y)) continue;
    const k = `${s}:${p.x}:${p.y}`, o = first.get(k); if (!o || functionRank(p.shape) < functionRank(o.shape)) first.set(k, p);
  }
  for (const p of first.values()) {
    const base = await data.locType(p.id); if (!base) continue;
    let mf = base.mapFunction;
    if (base.transforms) {
      for (const t of base.transforms) if (t >= 0 && mf < 0) mf = (await data.locType(t))?.mapFunction ?? -1;
      if (mf < 0) continue;
      variable = true; mf = (await data.resolveLoc(p.id))?.mapFunction ?? -1; // drawn as the current form's icon, if it has one
    }
    const e = mf >= 0 ? defs.get(mf) : undefined; if (!e) continue;
    if (e.range1 || e.range2) { variable = true; if (!await inRange(data, e)) continue; }
    icons.push({ x: p.x + 0.5, y: p.y + 0.5, spriteId: e.sprite }); // the south-west tile, also for large objects
  }
  return { icons, variable };
}
