/**
 * Roof removal, from the original 623 client (623-clean-cfr mn.a per frame + hw.a flood fill; kca.M = terrain flag byte).
 *
 * The planes above the player are always drawn, except inside a "roof removal" region: when the tile under the player (or, with a low
 * camera (pitch < 2560 client units = 320/2048 turn, jaa.n), the first flagged tile on the line from the camera tile to the player tile)
 * has terrain flag 4 on the player's plane, every tile connected to it through flag-4 tiles is hidden on all planes above the player's
 * (tiles with flag 8 are drawn at ground level and never hidden), together with the one-tile fringe around the region where the roof
 * overhangs the walls. The player on plane 3 never hides anything.
 */
export const ROOF_FLAG = 4;
/** camera pitch (radians above the horizon) below which the camera-to-player line also triggers roof removal (2560 / 8 / 2048 turn) */
export const ROOF_PITCH_LIMIT = (2560 / 8 / 2048) * Math.PI * 2;
const MAX_REGION = 20000;
/** Options 'Remove roofs' (cs2 setter 6003 -> fp.eb, getter 6103): 1 Selectively runs the region logic below (fp.d == 2, mn.a); 0 Always makes mn.a return before marking anything, so no roof is hidden. Default (never stored) is Selectively. */
export const roofRemovalFromPref = (v: number | undefined) => v !== 0;

export interface RoofQuery {
  plane: number;
  /** terrain flag byte of an absolute tile on a plane */
  flags(plane: number, x: number, y: number): number;
  /** the square holding the tile is loaded */
  loaded(x: number, y: number): boolean;
  player: { x: number; y: number };
  camera?: { x: number; y: number };
  /** radians above the horizon */
  pitch: number;
}
export const tileKey = (x: number, y: number) => (x << 14) | y;

/** Tiles hidden on the planes above `plane`, or undefined when roof removal does nothing. */
export function hiddenRoofTiles(q: RoofQuery): Set<number> | undefined {
  if (q.plane >= 3) return undefined;
  const flagged = (x: number, y: number) => q.loaded(x, y) && (q.flags(q.plane, x, y) & ROOF_FLAG) !== 0;
  const starts: [number, number][] = [];
  if (flagged(q.player.x, q.player.y)) starts.push([q.player.x, q.player.y]);
  if (q.camera && q.pitch < ROOF_PITCH_LIMIT) {
    const hit = firstFlaggedOnLine(q.camera.x, q.camera.y, q.player.x, q.player.y, flagged);
    if (hit) starts.push(hit);
  }
  if (!starts.length) return undefined;
  const region = new Set<number>(), queue: number[] = [];
  for (const [x, y] of starts) { const k = tileKey(x, y); if (!region.has(k)) { region.add(k); queue.push(k); } }
  for (let i = 0; i < queue.length && region.size < MAX_REGION; i++) {
    const x = queue[i] >> 14, y = queue[i] & 0x3fff;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nx = x + dx, ny = y + dy, k = tileKey(nx, ny);
      if (!region.has(k) && flagged(nx, ny)) { region.add(k); queue.push(k); }
    }
  }
  const hidden = new Set<number>(region);
  for (const k of region) { const x = k >> 14, y = k & 0x3fff; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) hidden.add(tileKey(x + dx, y + dy)); }
  return hidden;
}

/** mn.a: DDA from the camera tile towards the player tile (dominant axis steps every tile), first tile with the roof flag wins. */
function firstFlaggedOnLine(cx: number, cy: number, px: number, py: number, flagged: (x: number, y: number) => boolean): [number, number] | undefined {
  const dx = Math.abs(px - cx), dy = Math.abs(py - cy);
  if (dx === 0 && dy === 0) return flagged(cx, cy) ? [cx, cy] : undefined;
  let x = cx, y = cy, acc = 0x8000;
  if (dx >= dy) {
    const step = Math.floor(dy * 65536 / dx);
    while (x !== px) {
      x += px > x ? 1 : -1;
      if (flagged(x, y)) return [x, y];
      acc += step;
      if (acc >= 65536) { y += py > y ? 1 : py < y ? -1 : 0; acc -= 65536; if (flagged(x, y)) return [x, y]; }
    }
  } else {
    const step = Math.floor(dx * 65536 / dy);
    while (y !== py) {
      y += py > y ? 1 : -1;
      if (flagged(x, y)) return [x, y];
      acc += step;
      if (acc >= 65536) { x += px > x ? 1 : px < x ? -1 : 0; acc -= 65536; if (flagged(x, y)) return [x, y]; }
    }
  }
  return undefined;
}

/** Host visibility of a loc-attached particle emitter: hidden with its host tile when it lies on a plane above the viewer's inside a removed roof region. */
export function hostHidden(hostLevel: number, plane: number, tile: number | undefined, hidden: ReadonlySet<number> | undefined): boolean {
  return !!hidden && hostLevel > plane && tile !== undefined && hidden.has(tile);
}

/** The tiles of a map square (origin in absolute tiles) in `tiles` as a 64x64 bitmap (x | y << 6), undefined when there are none. */
export function squareTiles(tiles: ReadonlySet<number>, originX: number, originY: number): Uint8Array | undefined {
  let bits: Uint8Array | undefined;
  for (const k of tiles) { const x = (k >> 14) - originX, y = (k & 0x3fff) - originY; if (x >= 0 && x < 64 && y >= 0 && y < 64) (bits ??= new Uint8Array(4096))[x | (y << 6)] = 1; }
  return bits;
}

/**
 * The tiles of a square hidden by roof removal on one level: those in `tiles`, plus the whole footprint of any multi-tile object there that
 * touches one of them (hw.a marks every tile of a loc spanning a visited tile, so a roof whose origin lies outside the region goes with it).
 * `footprints`: x0, y0, x1, y1 per object, square-local (mesh.ts).
 */
export function roofBitmap(tiles: ReadonlySet<number>, originX: number, originY: number, footprints?: Uint8Array): Uint8Array | undefined {
  let bits = squareTiles(tiles, originX, originY);
  if (!footprints) return bits;
  for (let i = 0; i < footprints.length; i += 4) {
    const x0 = footprints[i], y0 = footprints[i + 1], x1 = footprints[i + 2], y1 = footprints[i + 3];
    let touched = false;
    for (let x = x0; x <= x1 && !touched; x++) for (let y = y0; y <= y1; y++) if (tiles.has(tileKey(originX + x, originY + y))) { touched = true; break; }
    if (!touched) continue;
    bits ??= new Uint8Array(4096);
    for (let x = x0; x <= Math.min(x1, 63); x++) for (let y = y0; y <= Math.min(y1, 63); y++) bits[x | (y << 6)] = 1;
  }
  return bits;
}

/** Cheap equality of two hidden sets (size and membership). */
export function sameTiles(a: Set<number> | undefined, b: Set<number> | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const k of a) if (!b.has(k)) return false;
  return true;
}
