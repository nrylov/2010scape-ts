/**
 * The corner tiles of a run step. The server sends a run as one offset of up to two tiles, without the tile between; the original client finds
 * that tile again by routing over its own collision map (rda.a -> dga.a -> pe.a with gr.a / it.a / rea.a for actors of 1 / 2 / more tiles),
 * so a runner goes round a door frame instead of through it. NPC steps arrive one tile at a time and need none of this (kfa.a).
 *
 * The flags are the client's route-finding set (ga, bits 22-30): as the walking set, less the locs with opcode 74.
 */
import { CollisionGrid, type LocCollision } from './collision.ts';
import type { Placement, Terrain } from './defs.ts';
import { locClass, type SceneData } from './region.ts';

export interface Tile { x: number; y: number }
export type TileFlags = (x: number, y: number) => number;

/** Search order of the client: west, east, south, north, then the diagonals. */
const DIRS: readonly (readonly [number, number])[] = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
const W = 0x1280108, E = 0x1280180, S = 0x1280102, N = 0x1280120;
const SW = 0x128010e, SE = 0x1280183, NW = 0x1280138, NE = 0x12801e0;
/** Middle tiles of the leading edge of a larger actor. */
const EDGE_W = 0x128013e, EDGE_E = 0x12801e3, EDGE_S = 0x128018f, EDGE_N = 0x12801f8;

function canStep(f: TileFlags, x: number, y: number, dx: number, dy: number, size: number): boolean {
  const cx = dx < 0 ? x - 1 : x + size, cy = dy < 0 ? y - 1 : y + size; // leading column / row
  const column = dx < 0 ? W : E, row = dy < 0 ? S : N, edgeX = dx < 0 ? EDGE_W : EDGE_E, edgeY = dy < 0 ? EDGE_S : EDGE_N;
  if (dx && dy) {
    if (f(cx, cy) & (dx < 0 ? (dy < 0 ? SW : NW) : dy < 0 ? SE : NE)) return false;
    if (size === 1) return !(f(cx, y) & column) && !(f(x, cy) & row);
    for (let i = 1; i < size; i++) if ((f(cx, dy < 0 ? y - 1 + i : y + i) & edgeX) || (f(dx < 0 ? x - 1 + i : x + i, cy) & edgeY)) return false;
    return true;
  }
  if (size === 1) return dx ? !(f(cx, y) & column) : !(f(x, cy) & row);
  if (dx) {
    if ((f(cx, y) & (dx < 0 ? SW : SE)) || (f(cx, y + size - 1) & (dx < 0 ? NW : NE))) return false;
    for (let i = 1; i < size - 1; i++) if (f(cx, y + i) & edgeX) return false;
  } else {
    if ((f(x, cy) & (dy < 0 ? SW : NW)) || (f(x + size - 1, cy) & (dy < 0 ? SE : NE))) return false;
    for (let i = 1; i < size - 1; i++) if (f(x + i, cy) & edgeY) return false;
  }
  return true;
}

/** Search radius. The client searches 64 tiles; a run step only needs a few (routes of more than three straight parts are dropped anyway). */
const R = 16, DIM = 2 * R + 1;
/** dga.a: the turning tiles between `from` and `to`, in walking order. Empty when the way is straight, or bends more than twice. */
export function routeCorners(flags: TileFlags, from: Tile, to: Tile, size = 1): Tile[] {
  if (Math.abs(to.x - from.x) > R || Math.abs(to.y - from.y) > R) return [];
  const bx = from.x - R, by = from.y - R, at = (x: number, y: number) => (x - bx) * DIM + y - by;
  const via = new Int8Array(DIM * DIM).fill(-1), cost = new Int32Array(DIM * DIM).fill(-1), queue = [from];
  cost[at(from.x, from.y)] = 0;
  let end: Tile | undefined;
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i]; if (c.x === to.x && c.y === to.y) { end = c; break; }
    for (let d = 0; d < 8; d++) {
      const x = c.x + DIRS[d][0], y = c.y + DIRS[d][1];
      if (x < bx || y < by || x >= bx + DIM || y >= by + DIM || cost[at(x, y)] !== -1 || !canStep(flags, c.x, c.y, DIRS[d][0], DIRS[d][1], size)) continue;
      via[at(x, y)] = d; cost[at(x, y)] = cost[at(c.x, c.y)] + 1; queue.push({ x, y });
    }
  }
  if (!end) { // unreachable: the nearest tile within 10 (the client passes a target of size 0, so tiles past it count one more)
    let best = Infinity, steps = Infinity;
    for (let x = Math.max(bx, to.x - 10); x <= Math.min(bx + DIM - 1, to.x + 10); x++) for (let y = Math.max(by, to.y - 10); y <= Math.min(by + DIM - 1, to.y + 10); y++) {
      const c = cost[at(x, y)]; if (c < 0 || c >= 100) continue;
      const dx = x < to.x ? to.x - x : x - to.x + 1, dy = y < to.y ? to.y - y : y - to.y + 1, d = dx * dx + dy * dy;
      if (d < best || (d === best && c < steps)) { best = d; steps = c; end = { x, y }; }
    }
    if (!end) return [];
  }
  const out: Tile[] = [];
  for (let { x, y } = end, last = via[at(x, y)]; x !== from.x || y !== from.y;) {
    const d = via[at(x, y)]; if (d !== last) { out.push({ x, y }); last = d; }
    x -= DIRS[d][0]; y -= DIRS[d][1];
  }
  return out.length > 2 ? [] : out.reverse();
}

interface Square { terrain?: Terrain; base: readonly Placement[]; types: Map<number, LocCollision | undefined>; live: string; grid?: CollisionGrid }
type Source = Pick<SceneData, 'terrain' | 'placements' | 'locType' | 'liveSignature' | 'liveEntries'>;

/** Route-finding flags of the squares around the players, following the live loc changes (an opened door counts at once). */
export class WalkRoutes {
  private readonly squares = new Map<number, Square>();
  private readonly loading = new Set<number>();
  constructor(private readonly data: Source) {}

  /** Loads the squares around a tile; also picks up squares whose contents were replaced (instances). */
  prepare(x: number, y: number) {
    for (let sx = (x - R) >> 6; sx <= (x + R) >> 6; sx++) for (let sy = (y - R) >> 6; sy <= (y + R) >> 6; sy++) void this.load(sx, sy);
  }
  async load(sx: number, sy: number) {
    const key = (sx << 8) | sy; if (sx < 0 || sy < 0 || this.loading.has(key)) return;
    this.loading.add(key);
    try {
      const [terrain, base] = await Promise.all([this.data.terrain(sx, sy), this.data.placements(sx, sy)]);
      const old = this.squares.get(key); if (old && old.terrain === terrain && old.base === base) return;
      const types: Square['types'] = new Map();
      await Promise.all([...new Set(base.map(p => p.id))].map(async id => { types.set(id, await this.data.locType(id)); }));
      this.squares.delete(key); this.squares.set(key, { terrain, base, types, live: '' });
      if (this.squares.size > 24) this.squares.delete(this.squares.keys().next().value!);
    } catch { /* tried again with the next step */ } finally { this.loading.delete(key); }
  }

  private grid(key: number): CollisionGrid | undefined {
    const q = this.squares.get(key); if (!q) return undefined;
    const sx = key >> 8, sy = key & 255, live = this.data.liveSignature(sx, sy);
    if (q.grid && q.live === live) return q.grid;
    const changes = live ? this.data.liveEntries(sx, sy) : [], hidden = new Set(changes.map(c => c[0]));
    const placements = hidden.size ? q.base.filter(p => !hidden.has(`${p.plane}:${p.x}:${p.y}:${locClass(p.shape)}`)) : [...q.base];
    for (const [, o] of changes) if (!o.removed && o.id >= 0) {
      placements.push(o);
      if (!q.types.has(o.id)) { q.types.set(o.id, undefined); void this.data.locType(o.id).then(t => { q.types.set(o.id, t); q.grid = undefined; }, () => { q.types.delete(o.id); }); }
    }
    q.live = live; q.grid = new CollisionGrid({ routes: true });
    q.grid.build({ sx, sy, terrain: q.terrain, placements }, id => q.types.get(id), true);
    return q.grid;
  }

  /** Corner tiles of a run step; undefined while the map is still loading. */
  corners(from: Tile, to: Tile, plane: number, size = 1): Tile[] | undefined {
    if (!this.squares.has(((from.x >> 6) << 8) | (from.y >> 6)) || !this.squares.has(((to.x >> 6) << 8) | (to.y >> 6))) return undefined;
    // a loc on the edge of a square also blocks tiles of the next one
    const grids: CollisionGrid[] = [];
    for (let sx = (from.x - R - 1) >> 6; sx <= (from.x + R + 1) >> 6; sx++) for (let sy = (from.y - R - 1) >> 6; sy <= (from.y + R + 1) >> 6; sy++) { const g = this.grid((sx << 8) | sy); if (g) grids.push(g); }
    return routeCorners((x, y) => { let f = 0; for (const g of grids) f |= g.get(x, y, plane); return f; }, from, to, size);
  }
}
