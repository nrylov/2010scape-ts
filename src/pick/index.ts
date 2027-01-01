import { bodyFromVertices, hitBody, type Body, type PickView } from './model.ts';
import type { PickLocRaw } from './types.ts';
import { contourVertices } from '../scene/contour.ts';
import type { LocMesh } from '../scene/region.ts';
import type { SceneHit } from '../menu/scene.ts';

export { hitBody, bodyFromVertices, capsuleHit, type Body, type PickView } from './model.ts';

/** A candidate entity: its hit record plus its placed bounding box. */
export interface Candidate { hit: SceneHit; body: Body; key?: string; /** level the entity is drawn on (differs from the placement plane for bridge decks) */ level?: number }
export interface Picked { hit: SceneHit; depth: number }

/** Runs the client's two-stage test on every candidate and returns the hits farthest first (nearest last = top menu row). */
export function pickCandidates(view: PickView, cands: Iterable<Candidate>, mx: number, my: number): Picked[] {
  const out: Picked[] = [], seen = new Set<string>();
  for (const c of cands) {
    const d = hitBody(view, c.body, mx, my);
    if (d === undefined) continue;
    if (c.key !== undefined) { if (seen.has(c.key)) continue; seen.add(c.key); }
    out.push({ hit: c.hit, depth: d });
  }
  out.sort((a, b) => b.depth - a.depth);
  return out;
}

const meshBounds = new WeakMap<LocMesh, ReturnType<typeof bodyFromVertices>>();
function boundsOf(m: LocMesh) {
  let b = meshBounds.get(m);
  if (!b) { b = bodyFromVertices(m.x, m.y, m.z, m.faces * 3); meshBounds.set(m, b); }
  return b;
}

/**
 * Loc candidates of the built squares, derived lazily from `SceneData.pickLocs` (the meshes `buildSquare` drew). Bodies are
 * cached per square until its entry array is replaced by a rebuild. One candidate per drawn mesh; parts of one placement
 * (two-part corner walls) share a `key` so the loc is reported once.
 */
export class LocBodies {
  private cache = new Map<number, { src: PickLocRaw[]; list: Candidate[] }>();
  constructor(private readonly raw: () => ReadonlyMap<number, PickLocRaw[]>, _groundAt: ((x: number, z: number) => number) | undefined, private readonly accept: (id: number) => boolean,
    /** the level a placement can be clicked from: its plane, one lower over a bridge deck. The drawn level differs (flag 8 draws at 0). */
    private readonly levelFor?: (p: PickLocRaw['p']) => number) {}

  candidates(plane: number): Candidate[] {
    const all: Candidate[] = [];
    for (const [k, src] of this.raw()) {
      let e = this.cache.get(k);
      if (!e || e.src !== src) { e = { src, list: this.derive(src) }; this.cache.set(k, e); }
      for (const c of e.list) if (c.level === plane && this.accept((c.hit as { id: number }).id)) all.push(c);
    }
    return all;
  }
  /** Drops derived bodies (call when the interactive filter's definitions changed). */
  invalidate() { this.cache.clear(); this.derived = new WeakMap(); }

  /** per entry: a changed loc replaces only the entries of its tile, the rest of the square keeps its bodies */
  private derived = new WeakMap<PickLocRaw, Candidate>();
  private derive(src: PickLocRaw[]): Candidate[] {
    const out: Candidate[] = [];
    for (const r of src) {
      const had = this.derived.get(r); if (had) { out.push(had); continue; }
      // contoured locs: the same vertex mover as the baked mesh (scene/contour.ts), on the loc's own plane
      const moved = r.contour ? contourVertices(r.contour, r.mesh.x, r.mesh.y, r.mesh.z, r.mesh.faces * 3) : null;
      const b = moved ? bodyFromVertices(moved.x, moved.y, moved.z) : boundsOf(r.mesh);
      const body: Body = { minX: b.minX, maxX: b.maxX, minY: b.minY, maxY: b.maxY, minZ: b.minZ, maxZ: b.maxZ, pc: b.pc, yaw: 0, ox: r.px, oy: -r.py, oz: -r.pz };
      const c: Candidate = { hit: { kind: 'loc', id: r.p.id, x: r.p.x, y: r.p.y, plane: r.p.plane }, body, level: this.levelFor?.(r.p) ?? r.level, key: `${r.p.x},${r.p.y},${r.p.plane},${r.p.id},${r.p.shape},${r.p.rotation}` };
      this.derived.set(r, c); out.push(c);
    }
    return out;
  }
}

/** Ground-item pile bounds: the piles are small models on the tile centre (the client draws the item models; we do not render them). */
export function groundBody(tileX: number, tileY: number, groundY: number): Body {
  return { minX: -24, maxX: 24, minY: 0, maxY: 32, minZ: -24, maxZ: 24, pc: 34 + 0.99, yaw: 0, ox: (tileX + 0.5) * 128, oy: groundY, oz: -(tileY + 0.5) * 128 };
}
