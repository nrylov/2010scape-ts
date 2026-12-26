/**
 * Client-side collision flags and a shortest-path search over them, for plugins (the shortest-path plugin). The flag layout and the
 * object / wall / floor rules are those of the server's collision map (~/Repositories/2010scape packages/engine/src/game/collision.ts, the
 * classic RS2 route-finder bits the 623 client's own `pea.a` uses): terrain settings bit 1 blocks a tile (a plane-1 bit-2 bridge lowers its
 * column by one plane), wall shapes 0-3 block tile edges, scenery shapes 9-11 block their footprint, all only for solid loc types (op 17
 * clears it). Pure: callers feed the placements, loc types and terrain of each 64x64 map square.
 */
import { tileIndex, type LocType, type Placement, type Terrain } from './defs.ts';

export const Flag = {
  WallNW: 0x1, WallN: 0x2, WallNE: 0x4, WallE: 0x8, WallSE: 0x10, WallS: 0x20, WallSW: 0x40, WallW: 0x80,
  Object: 0x100, Floor: 0x200000,
} as const;
const BLOCK_W = 0x1280108, BLOCK_E = 0x1280180, BLOCK_S = 0x1280102, BLOCK_N = 0x1280120;
const BLOCK_SW = 0x128010e, BLOCK_SE = 0x1280183, BLOCK_NW = 0x1280138, BLOCK_NE = 0x12801e0;

/** What a loc type contributes: `solid` (not op 17) and the footprint; `door` marks walls a player can open (an "Open" action). */
export type LocCollision = Pick<LocType, 'solid' | 'sizeX' | 'sizeY' | 'actions'> & Partial<Pick<LocType, 'lowClip' | 'breaksRoutes'>>;

export interface SquareInput {
  sx: number; sy: number;
  terrain?: Terrain;
  placements: readonly Placement[];
}

/** Collision of a multi-state loc: footprint and clipping of the placed type (js.a never looks at the shown state), options of the shown one. */
export const placedCollision = <T extends LocCollision>(placed: T, shown: LocCollision | undefined): T => shown ? { ...placed, actions: shown.actions } : placed;

/** Collision flags per 64x64 map square (4 planes), built square by square. */
export class CollisionGrid {
  private readonly squares = new Map<number, Int32Array>();
  /** Squares whose locs were known when they were built (false: terrain only, walls and objects are missing). */
  readonly exact = new Map<number, boolean>();
  /** Treat walls/scenery that offer "Open" (doors, gates) as passable: the player opens them on the way. */
  /** `routes`: the flags the client's own route search reads (js.a / ga: no opcode-74 locs, shapes 12-21 and blocking floor decorations count). */
  constructor(private readonly opts: { doorsPassable?: boolean; routes?: boolean } = {}) {}

  has(sx: number, sy: number) { return this.squares.has((sx << 8) | sy); }
  clear() { this.squares.clear(); this.exact.clear(); }
  delete(sx: number, sy: number) { this.squares.delete((sx << 8) | sy); this.exact.delete((sx << 8) | sy); }

  private sq(x: number, y: number, create: boolean) {
    const k = ((x >> 6) << 8) | (y >> 6);
    let a = this.squares.get(k);
    if (!a && create) { a = new Int32Array(4 * 64 * 64); this.squares.set(k, a); }
    return a;
  }
  /** Flags of a tile; unknown squares are open (undefined lets callers tell them apart). */
  get(x: number, y: number, plane: number): number { const a = this.sq(x, y, false); return a ? a[tileIndex(plane, x & 63, y & 63)] : 0; }
  known(x: number, y: number) { return !!this.sq(x, y, false); }
  add(x: number, y: number, plane: number, flag: number) {
    if (plane < 0 || plane > 3 || x < 0 || y < 0) return;
    const a = this.sq(x, y, true)!; a[tileIndex(plane, x & 63, y & 63)] |= flag;
  }

  /** Builds one square. Edge flags spilling into a neighbour create it (its own build ORs its flags in). */
  build(s: SquareInput, type: (id: number) => LocCollision | undefined, exact: boolean) {
    const key = (s.sx << 8) | s.sy;
    if (!this.squares.has(key)) this.squares.set(key, new Int32Array(4 * 64 * 64));
    this.exact.set(key, exact);
    const baseX = s.sx << 6, baseY = s.sy << 6, t = s.terrain;
    const bridge = (lx: number, ly: number) => !!t && (t.settings[tileIndex(1, lx, ly)] & 2) !== 0;
    if (t) for (let plane = 0; plane < 4; plane++) for (let lx = 0; lx < 64; lx++) for (let ly = 0; ly < 64; ly++) {
      if (t.settings[tileIndex(plane, lx, ly)] & 1) this.add(baseX + lx, baseY + ly, bridge(lx, ly) ? plane - 1 : plane, Flag.Floor);
    }
    for (const p of s.placements) {
      const plane = bridge(p.x & 63, p.y & 63) ? p.plane - 1 : p.plane;
      if (plane < 0) continue;
      const lt = type(p.id); if (!lt) continue;
      this.addObject(lt, p.x, p.y, plane, p.shape, p.rotation);
    }
  }

  private addObject(t: LocCollision, x: number, y: number, plane: number, shape: number, rotation: number) {
    if (!t.solid) return;
    if (this.opts.routes) {
      if (shape === 22) { if (t.lowClip) this.add(x, y, plane, Flag.Floor); return; } // the client's 0x40000, always tested together with the floor flag
      if (t.breaksRoutes) return;
    }
    if (this.opts.doorsPassable && t.actions.some(a => a?.toLowerCase() === 'open')) return;
    if (shape >= 0 && shape <= 3) this.addWall(x, y, plane, shape, rotation);
    else if (shape === 9 || shape === 10 || shape === 11 || (this.opts.routes && shape >= 12 && shape <= 21)) {
      const w = rotation & 1 ? t.sizeY : t.sizeX, h = rotation & 1 ? t.sizeX : t.sizeY;
      for (let dx = 0; dx < w; dx++) for (let dy = 0; dy < h; dy++) this.add(x + dx, y + dy, plane, Flag.Object);
    }
  }
  private addWall(x: number, y: number, plane: number, shape: number, rotation: number) {
    const add = (dx: number, dy: number, f: number) => this.add(x + dx, y + dy, plane, f);
    const F = Flag;
    if (shape === 0) {
      if (rotation === 0) { add(0, 0, F.WallW); add(-1, 0, F.WallE); }
      else if (rotation === 1) { add(0, 0, F.WallN); add(0, 1, F.WallS); }
      else if (rotation === 2) { add(0, 0, F.WallE); add(1, 0, F.WallW); }
      else { add(0, 0, F.WallS); add(0, -1, F.WallN); }
    } else if (shape === 1 || shape === 3) {
      if (rotation === 0) { add(0, 0, F.WallNW); add(-1, 1, F.WallSE); }
      else if (rotation === 1) { add(0, 0, F.WallNE); add(1, 1, F.WallSW); }
      else if (rotation === 2) { add(0, 0, F.WallSE); add(1, -1, F.WallNW); }
      else { add(0, 0, F.WallSW); add(-1, -1, F.WallNE); }
    } else if (shape === 2) {
      if (rotation === 0) { add(0, 0, F.WallW | F.WallN); add(-1, 0, F.WallE); add(0, 1, F.WallS); }
      else if (rotation === 1) { add(0, 0, F.WallN | F.WallE); add(0, 1, F.WallS); add(1, 0, F.WallW); }
      else if (rotation === 2) { add(0, 0, F.WallE | F.WallS); add(1, 0, F.WallW); add(0, -1, F.WallN); }
      else { add(0, 0, F.WallS | F.WallW); add(0, -1, F.WallN); add(-1, 0, F.WallE); }
    }
  }

  /** One step of a 1x1 walker (server canMove: diagonals also need both orthogonal steps open). */
  canMove(x: number, y: number, plane: number, dx: number, dy: number): boolean {
    const f = (ox: number, oy: number) => this.get(x + ox, y + oy, plane);
    if (dx === -1 && dy === 0) return (f(-1, 0) & BLOCK_W) === 0;
    if (dx === 1 && dy === 0) return (f(1, 0) & BLOCK_E) === 0;
    if (dx === 0 && dy === -1) return (f(0, -1) & BLOCK_S) === 0;
    if (dx === 0 && dy === 1) return (f(0, 1) & BLOCK_N) === 0;
    if (dx === -1 && dy === -1) return (f(-1, -1) & BLOCK_SW) === 0 && (f(-1, 0) & BLOCK_W) === 0 && (f(0, -1) & BLOCK_S) === 0;
    if (dx === 1 && dy === -1) return (f(1, -1) & BLOCK_SE) === 0 && (f(1, 0) & BLOCK_E) === 0 && (f(0, -1) & BLOCK_S) === 0;
    if (dx === -1 && dy === 1) return (f(-1, 1) & BLOCK_NW) === 0 && (f(-1, 0) & BLOCK_W) === 0 && (f(0, 1) & BLOCK_N) === 0;
    if (dx === 1 && dy === 1) return (f(1, 1) & BLOCK_NE) === 0 && (f(1, 0) & BLOCK_E) === 0 && (f(0, 1) & BLOCK_N) === 0;
    return true;
  }
}

const DIRS: readonly [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];

/** Binary min-heap of node indices keyed by a float array. */
class Heap {
  private a: number[] = [];
  constructor(private readonly key: Float64Array) {}
  get size() { return this.a.length; }
  push(n: number) { const a = this.a, k = this.key; a.push(n); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (k[a[p]] <= k[n]) break; a[i] = a[p]; i = p; } a[i] = n; }
  pop(): number {
    const a = this.a, k = this.key, top = a[0], last = a.pop()!;
    if (a.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i, mk = k[last];
        if (l < a.length && k[a[l]] < mk) { m = l; mk = k[a[l]]; }
        if (r < a.length && k[a[r]] < mk) m = r;
        if (m === i) break;
        a[i] = a[m]; i = m;
      }
      a[i] = last;
    }
    return top;
  }
}

export interface PathResult {
  /** Tiles from the first step to the end (the destination, or the reachable tile closest to it). */
  tiles: { x: number; y: number }[];
  /** False when the destination itself was not reached (`tiles` ends at the closest reachable tile). */
  complete: boolean;
  /** Nodes expanded (diagnostics). */
  expanded: number;
}

/**
 * A* over the 8-neighbour walk graph (each step costs 1, as one game tick of walking, so the heuristic is the Chebyshev distance), bounded to
 * a rectangle (`bounds`, inclusive) and `maxNodes` expansions. When the destination cannot be reached the route ends at the explored tile
 * closest to it. Same plane only.
 */
export function findPath(grid: CollisionGrid, from: { x: number; y: number }, to: { x: number; y: number }, plane: number,
  bounds: { x0: number; y0: number; x1: number; y1: number }, maxNodes = 400_000): PathResult {
  const w = bounds.x1 - bounds.x0 + 1, h = bounds.y1 - bounds.y0 + 1;
  if (w <= 0 || h <= 0 || from.x < bounds.x0 || from.y < bounds.y0 || from.x > bounds.x1 || from.y > bounds.y1) return { tiles: [], complete: false, expanded: 0 };
  const n = w * h, g = new Int32Array(n).fill(-1), via = new Int32Array(n).fill(-1), f = new Float64Array(n), closed = new Uint8Array(n);
  const idx = (x: number, y: number) => (y - bounds.y0) * w + (x - bounds.x0);
  const hx = (x: number, y: number) => Math.max(Math.abs(x - to.x), Math.abs(y - to.y));
  // tie-break towards the straight line so equal-cost routes look natural
  const tie = (x: number, y: number) => (Math.abs(x - to.x) + Math.abs(y - to.y)) * 1e-3;
  const heap = new Heap(f), start = idx(from.x, from.y);
  g[start] = 0; f[start] = hx(from.x, from.y); heap.push(start);
  let best = start, bestH = hx(from.x, from.y), expanded = 0, found = -1;
  while (heap.size && expanded < maxNodes) {
    const cur = heap.pop(); if (closed[cur]) continue; closed[cur] = 1; expanded++;
    const cx = (cur % w) + bounds.x0, cy = Math.floor(cur / w) + bounds.y0;
    if (cx === to.x && cy === to.y) { found = cur; break; }
    const hh = hx(cx, cy); if (hh < bestH || (hh === bestH && g[cur] < g[best])) { bestH = hh; best = cur; }
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < bounds.x0 || ny < bounds.y0 || nx > bounds.x1 || ny > bounds.y1) continue;
      const ni = idx(nx, ny); if (closed[ni]) continue;
      if (!grid.canMove(cx, cy, plane, dx, dy)) continue;
      const ng = g[cur] + 1;
      if (g[ni] !== -1 && g[ni] <= ng) continue;
      g[ni] = ng; via[ni] = cur; f[ni] = ng + hx(nx, ny) + tie(nx, ny); heap.push(ni);
    }
  }
  const end = found >= 0 ? found : best;
  const tiles: { x: number; y: number }[] = [];
  for (let t = end; t !== start && t !== -1; t = via[t]) tiles.push({ x: (t % w) + bounds.x0, y: Math.floor(t / w) + bounds.y0 });
  tiles.reverse();
  return { tiles, complete: found >= 0, expanded };
}
