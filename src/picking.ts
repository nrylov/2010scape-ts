import type { Session } from './game/session.ts';
import type { SceneRenderer } from './render/index.ts';
import type { Placement } from './scene/defs.ts';
import type { SceneCache } from './scene/region.ts';
import { MenuDefs } from './menu/defs.ts';
import type { SceneHit } from './menu/scene.ts';
import { LocBodies, groundBody, pickCandidates, type Candidate } from './pick/index.ts';

/**
 * Decides which entities are under the pointer in the 3D view. This is the ONLY place that knows how a pointer
 * position maps to entities (M3 replaces `pick` with the client's model-accurate test); the menu builders in
 * src/menu/scene.ts consume its hit list. Hits come back in insertion order: back to front, nearest last
 * (so the nearest actor's entries end up on top, as in the client's depth-sorted hit list).
 */
export class EntityPicker {
  readonly defs: MenuDefs;
  private readonly placements = new Map<number, Placement[]>();
  private readonly locBodies: LocBodies;

  constructor(cache: SceneCache, private readonly scene: () => SceneRenderer | undefined, private readonly session: Session, varp: (id: number) => number = id => this.session.world.varps.get(id) ?? 0) {
    this.defs = new MenuDefs(cache as never, () => this.scene()?.data, varp, () => this.session.world.members, id => this.session.world.varbits?.get(id));
    this.locBodies = new LocBodies(() => this.scene()?.data.pickLocs ?? new Map(), (x, z) => this.scene()?.data.groundHeight(x, z) ?? 0, id => { const t = this.defs.loc(id); return !!t && interactive(t); });
  }

  /** Load placements and loc types for a map square so loc menus are available synchronously. */
  async prepareSquare(sx: number, sy: number) {
    const scene = this.scene(); if (!scene) return;
    const key = (sx << 8) | sy;
    if (this.placements.has(key)) return;
    const list = await scene.data.placements(sx, sy);
    this.placements.set(key, list);
    for (const id of new Set(list.map(p => p.id))) this.defs.loc(id); // starts the loads
  }

  /**
   * `px,py`: pointer in scene-canvas CSS pixels. Model-accurate (src/pick/model.ts): locs, ground piles and actors whose
   * drawn model passes the client's capsule + projected-bounding-box tests, farthest first. `tile` is unused (kept for the
   * menu pipeline; walk-here still comes from the terrain ray).
   */
  pick(px: number, py: number, _tile: { x: number; y: number } | undefined): SceneHit[] {
    const scene = this.scene(); if (!scene) return [];
    const view = scene.pickView(); if (!view.viewProj[15] && !view.viewProj[11]) return [];
    return pickCandidates(view, this.candidates(scene, view.plane), px, py).map(h => h.hit);
  }

  /** Same as `pick` but with depths (diagnostics / tests). */
  pickDetailed(px: number, py: number) {
    const scene = this.scene(); if (!scene) return [];
    const view = scene.pickView();
    return pickCandidates(view, this.candidates(scene, view.plane), px, py);
  }

  private candidates(scene: SceneRenderer, plane: number): Candidate[] {
    const w = this.session.world, out: Candidate[] = this.locBodies.candidates(plane);
    // ground item piles (one candidate per tile)
    const tiles = new Set<number>();
    for (const g of w.groundItems) {
      if (g.plane !== plane) continue;
      const k = (g.x << 16) ^ g.y; if (tiles.has(k)) continue; tiles.add(k);
      out.push({ hit: { kind: 'ground', x: g.x, y: g.y, plane: g.plane }, body: groundBody(g.x, g.y, -scene.data.groundHeight((g.x + 0.5) * 128, (g.y + 0.5) * 128)), level: plane });
    }
    const body = { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0, pc: 0, yaw: 0, ox: 0, oy: 0, oz: 0, plane: 0 };
    const add = (id: string, hit: SceneHit) => { if (scene.actors.pickBody(id, body) && body.plane === plane) out.push({ hit, body: { ...body }, level: plane }); };
    for (const n of w.npcs.values()) add(`n${n.index}`, { kind: 'npc', index: n.index });
    for (const p of w.players.values()) if (p.index !== w.index) add(`p${p.index}`, { kind: 'player', index: p.index });
    if (w.x) add('self', { kind: 'self' });
    return out;
  }
}

/** fga.a(int): interact type q (explicit opcode 19, else 1 for a single type-10 model or any option) must be non-zero. */
function interactive(t: import('./scene/defs.ts').LocType): boolean {
  if (t.interactType !== -1) return t.interactType !== 0;
  return (t.types?.length === 1 && t.types[0] === 10) || t.actions.some(Boolean);
}
