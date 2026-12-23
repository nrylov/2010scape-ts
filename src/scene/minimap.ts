/**
 * Top-down minimap image from the loaded terrain: classic client look (blended underlay / overlay colours at fixed light 96
 * with the minimap palette brightness, tile-shape overlays, wall lines). North is up. Scene icons (map-scene sprites) and
 * dynamic dots are not drawn here.
 */
import { adjustOverlayLight, adjustUnderlayLight, hslPalette, packHsl } from './color.ts';
import { tileShapeTriangles, type SceneData } from './region.ts';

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
    if (t.overlay) { const o = overlays.get(t.overlay - 1); if (o && !o.hidden) overRgb = rgbOf(adjustOverlayLight(o.secondaryRgb !== -1 ? rgbToHslLocal(o.secondaryRgb) : o.hsl, 96)); }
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
  // walls
  const sqs = new Set<number>();
  for (let tx = x0; tx < x0 + tiles; tx += 32) for (let ty = y0; ty < y0 + tiles; ty += 32) { sqs.add((tx >> 6) << 8 | (ty >> 6)); }
  for (const [tx, ty] of [[x0, y0], [x0 + tiles, y0], [x0, y0 + tiles], [x0 + tiles, y0 + tiles]]) sqs.add((tx >> 6) << 8 | (ty >> 6));
  const put = (X: number, Y: number, rgb: number) => { if (X >= 0 && Y >= 0 && X < sizePx && Y < sizePx) px[Y * sizePx + X] = abgr(rgb); };
  for (const key of sqs) {
    // squares outside the server's window (no key sent) are not loaded: their encrypted loc files cannot be read (they only produced
    // 'Invalid decompressed container length' diagnostics for the minimap's corner squares)
    // instanced regions are composed destination squares: the server's keys belong to the template squares, so no key test there
    if (!data.dynamicMode && data.options.keys?.size && !data.options.keys.has(key)) continue;
    for (const p of await data.placements(key >> 8, key & 255)) {
      if (p.plane !== plane || p.x < x0 || p.y < y0 || p.x >= x0 + tiles || p.y >= y0 + tiles || (p.shape > 3 && p.shape !== 9)) continue;
      const lt = await data.resolveLoc(p.id); if (!lt) continue;
      // gw.java: no lines for a loc with a map-scene sprite (drawn as an icon instead) nor for one without models (invisible barriers
      // such as loc 85 are never in the client's wall slots); red when the loc has an option (fga.q > 0), else white.
      if (lt.mapScene >= 0 || !hasModels(lt)) continue;
      const rgb = hasOptions(lt) ? DOOR : WALL, X = cx(p.x), Y = cy(p.y), n = pxPerTile;
      const edge = (r: number) => { for (let k = 0; k < n; k++) { if (r === 0) put(X, Y + k, rgb); else if (r === 1) put(X + k, Y, rgb); else if (r === 2) put(X + n - 1, Y + k, rgb); else put(X + k, Y + n - 1, rgb); } };
      if (p.shape === 0) edge(p.rotation); else if (p.shape === 2) { edge(p.rotation); edge((p.rotation + 1) & 3); }
      else if (p.shape === 3) put(p.rotation === 0 || p.rotation === 3 ? X : X + n - 1, p.rotation < 2 ? Y : Y + n - 1, rgb);
      else if (p.shape === 9) for (let k = 0; k < n; k++) put(p.rotation & 1 ? X + n - 1 - k : X + k, Y + k, rgb);
    }
  }
  g.putImageData(img, 0, 0);
  return canvas;
}

const hasModels = (lt: { models: number[][] }) => lt.models.some(m => m.length > 0);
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

export interface MinimapIcon { x: number; y: number; spriteId: number; /** map-scene sprite: south-west tile position, drawn rotating with the map texture */ scene?: { rot: number; tilesW: number; tilesH: number; colour: number; scaled: boolean } }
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

/** Map-function icons of one square on `plane` (loc placements whose type, or first transform with one, has a map function): tile-centre coordinates + sprite group. */
export async function squareMapIcons(data: SceneData, sx: number, sy: number, plane: number): Promise<MinimapIcon[]> {
  const sprites = await data.mapFunctions(), scenes = await mapScenes(data), out: MinimapIcon[] = [];
  for (const p of await data.placements(sx, sy)) {
    if (p.plane !== plane) continue;
    const lt = await data.resolveLoc(p.id); if (!lt) continue;
    if (lt.mapScene >= 0 && hasModels(lt) && (p.shape <= 3 || p.shape === 9 || p.shape === 10 || p.shape === 11)) {
      // g.java: map-scene sprite (rn config 34) drawn with the minimap texture; rotated only for locs with opcode 97
      const def = scenes.get(lt.mapScene); if (!def || def.sprite < 0) continue;
      const rot = lt.mapSceneRotates ? (p.rotation + lt.mapSceneRotation) & 3 : 0, h = rot & 1 ? lt.sizeX : lt.sizeY, w = rot & 1 ? lt.sizeY : lt.sizeX;
      out.push({ x: p.x, y: p.y, spriteId: def.sprite, scene: { rot, tilesW: w, tilesH: h, colour: def.colour, scaled: def.scaled } });
      continue;
    }
    let mf = lt.mapFunction;
    if (mf < 0 && lt.transforms) for (const t of lt.transforms) if (t >= 0) { const o = await data.locType(t); if (o && o.mapFunction >= 0) { mf = o.mapFunction; break; } }
    const sprite = mf >= 0 ? sprites.get(mf) : undefined; if (sprite === undefined) continue;
    const swap = p.rotation & 1, w = swap ? lt.sizeY : lt.sizeX, h = swap ? lt.sizeX : lt.sizeY;
    out.push({ x: p.x + w / 2, y: p.y + h / 2, spriteId: sprite });
  }
  return out;
}
