import type { Session } from './game/session.ts';
import type { SceneRenderer } from './render/index.ts';
import type { Placement } from './scene/defs.ts';
import type { SceneCache } from './scene/region.ts';
import { MenuDefs } from './menu/defs.ts';
import type { SceneHit } from './menu/scene.ts';

/**
 * Decides which entities are under the pointer in the 3D view. This is the ONLY place that knows how a pointer
 * position maps to entities (M3 replaces `pick` with the client's model-accurate test); the menu builders in
 * src/menu/scene.ts consume its hit list. Hits come back in insertion order: back to front, nearest last
 * (so the nearest actor's entries end up on top, as in the client's depth-sorted hit list).
 */
export class EntityPicker {
  readonly defs: MenuDefs;
  private readonly placements = new Map<number, Placement[]>();

  constructor(cache: SceneCache, private readonly scene: () => SceneRenderer | undefined, private readonly session: Session, varp: (id: number) => number = id => this.session.world.varps.get(id) ?? 0) {
    this.defs = new MenuDefs(cache as never, () => this.scene()?.data, varp, () => this.session.world.members);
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

  /** `px,py`: pointer in scene-canvas CSS pixels. `tile`: ground tile under it. */
  pick(px: number, py: number, tile: { x: number; y: number } | undefined): SceneHit[] {
    const scene = this.scene(); if (!scene) return [];
    const w = this.session.world, hits: SceneHit[] = [];
    // ---- locs and ground items on the tile under the pointer (lowest rows) ----
    if (tile) {
      for (const list of this.placements.values()) {
        for (const p of list) {
          if (p.plane !== w.plane) continue;
          const t = this.defs.loc(p.id); if (!t) continue;
          const swap = p.rotation & 1, sx = swap ? t.sizeY : t.sizeX, sy = swap ? t.sizeX : t.sizeY;
          if (tile.x < p.x || tile.y < p.y || tile.x >= p.x + sx || tile.y >= p.y + sy) continue;
          if (!interactive(t)) continue;
          hits.push({ kind: 'loc', id: p.id, x: p.x, y: p.y, plane: p.plane });
        }
      }
      if (w.groundItems.some(g => g.x === tile.x && g.y === tile.y && g.plane === w.plane)) hits.push({ kind: 'ground', x: tile.x, y: tile.y, plane: w.plane });
    }
    // ---- actors: bodies inside a screen-space radius, farthest first ----
    const body = (x: number, y: number, size: number) => {
      const cx = x + size / 2, cy = y + size / 2;
      const feet = scene.tileToScreen(cx, cy, 0), a = scene.tileToScreen(cx + 1, cy, 0), c = scene.tileToScreen(cx, cy, 90 * Math.max(1, size));
      if (!feet || !a || !c) return undefined;
      const tw = Math.hypot(a.x - feet.x, a.y - feet.y), mx = (feet.x + c.x) / 2, my = (feet.y + c.y) / 2;
      const half = Math.max(10, Math.hypot(c.x - feet.x, c.y - feet.y) / 2, tw * 0.5 * size);
      const d = Math.hypot(px - mx, py - my);
      return d <= half ? d / half : undefined;
    };
    const actors: { d: number; hit: SceneHit }[] = [];
    for (const n of w.npcs.values()) {
      const def = this.defs.npc(n.id); if (!def) continue;
      const d = body(n.x, n.y, def.size); if (d !== undefined) actors.push({ d, hit: { kind: 'npc', index: n.index } });
    }
    for (const p of w.players.values()) {
      if (p.index === w.index) continue;
      const d = body(p.x, p.y, 1); if (d !== undefined) actors.push({ d, hit: { kind: 'player', index: p.index } });
    }
    if (w.x) { const d = body(w.x, w.y, 1); if (d !== undefined) actors.push({ d, hit: { kind: 'self' } }); }
    actors.sort((a, b) => b.d - a.d);
    for (const a of actors) hits.push(a.hit);
    return hits;
  }
}

/** fga.a(int): interact type q (explicit opcode 19, else 1 for a single type-10 model or any option) must be non-zero. */
function interactive(t: import('./scene/defs.ts').LocType): boolean {
  if (t.interactType !== -1) return t.interactType !== 0;
  return (t.types?.length === 1 && t.types[0] === 10) || t.actions.some(Boolean);
}
