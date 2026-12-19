import type { Session } from './game/session.ts';
import type { SceneRenderer } from './render/index.ts';
import type { LocType, Placement } from './scene/defs.ts';
import { ActorModels } from './render/actors/defs.ts';
import { decodeItemType, type ItemType } from './game/definitions.ts';
import type { SceneCache } from './scene/region.ts';
import type { MenuEntry } from './plugins/api.ts';

const col = (hex: string, text: string) => `<col=${hex}>${text}`;

/** Builds the right-click options for what is under the pointer in the 3D view: NPCs, locs (objects), ground items, then Walk here.
 *  Definitions are resolved asynchronously and cached, so the synchronous menu build only reads memory. */
export class EntityPicker {
  private readonly models: ActorModels;
  private readonly npcDefs = new Map<number, { name: string; options: (string | null)[]; size: number } | null>();
  private readonly locs = new Map<number, LocType | null>();
  private readonly placements = new Map<number, Placement[]>();
  private readonly items = new Map<number, ItemType | null>();
  /** Server-provided right-click options on other players (slot 1-8 -> text). */
  playerOptions = new Map<number, string>();

  constructor(private readonly cache: SceneCache, private readonly scene: () => SceneRenderer | undefined, private readonly session: Session) {
    this.models = new ActorModels(cache as never);
  }

  /** Load placements and loc types for a map square so loc menus are available synchronously. */
  async prepareSquare(sx: number, sy: number) {
    const scene = this.scene(); if (!scene) return;
    const key = (sx << 8) | sy;
    if (this.placements.has(key)) return;
    const list = await scene.data.placements(sx, sy);
    this.placements.set(key, list);
    const ids = new Set(list.map(p => p.id));
    await Promise.all([...ids].map(async id => { if (!this.locs.has(id)) this.locs.set(id, (await scene.data.resolveLoc(id)) ?? null); }));
  }

  private npcDef(id: number) {
    if (!this.npcDefs.has(id)) {
      this.npcDefs.set(id, null);
      void this.models.npc(id).then(n => this.npcDefs.set(id, { name: n.name, options: n.options, size: n.size })).catch(() => {});
    }
    return this.npcDefs.get(id) ?? null;
  }
  private itemDef(id: number) {
    if (!this.items.has(id)) {
      this.items.set(id, null);
      void this.cache.files(19, id >>> 8).then(f => { const d = f.get(id & 255); if (d) this.items.set(id, decodeItemType(id, d)); }).catch(() => {});
    }
    return this.items.get(id) ?? null;
  }

  /** `px,py`: pointer in scene-canvas CSS pixels. `tile`: ground tile under it. Entries are in display order (top first). */
  entries(px: number, py: number, tile: { x: number; y: number } | undefined): MenuEntry[] {
    const scene = this.scene(); if (!scene) return [];
    const w = this.session.world, out: MenuEntry[] = [];
    // ---- actors: nearest body inside a screen-space radius ----
    type Hit = { d: number; entries: MenuEntry[] };
    const hits: Hit[] = [];
    const body = (x: number, y: number, size: number) => {
      const cx = x + size / 2, cy = y + size / 2;
      const feet = scene.tileToScreen(cx, cy, 0), a = scene.tileToScreen(cx + 1, cy, 0), c = scene.tileToScreen(cx, cy, 90 * Math.max(1, size));
      if (!feet || !a || !c) return undefined;
      const tw = Math.hypot(a.x - feet.x, a.y - feet.y), mx = (feet.x + c.x) / 2, my = (feet.y + c.y) / 2;
      const half = Math.max(10, Math.hypot(c.x - feet.x, c.y - feet.y) / 2, tw * 0.5 * size);
      const d = Math.hypot(px - mx, py - my);
      return d <= half ? d / half : undefined;
    };
    for (const n of w.npcs.values()) {
      const def = this.npcDef(n.id); if (!def) continue;
      const d = body(n.x, n.y, def.size); if (d === undefined) continue;
      const target = col('ffff00', def.name);
      const entries: MenuEntry[] = [];
      def.options.forEach((o, i) => { if (o) entries.push({ option: o, target, run: () => this.session.npcOption(i, n.index) }); });
      hits.push({ d, entries });
    }
    for (const p of w.players.values()) {
      if (p.index === w.index) continue;
      const d = body(p.x, p.y, 1); if (d === undefined) continue;
      const target = col('ffffff', p.name);
      const entries: MenuEntry[] = [];
      for (let slot = 1; slot <= 8; slot++) { const o = this.playerOptions.get(slot); if (o) entries.push({ option: o, target, run: () => this.session.playerOption(slot, p.index) }); }
      hits.push({ d, entries });
    }
    hits.sort((a, b) => a.d - b.d);
    for (const h of hits) out.push(...h.entries);
    // ---- ground items and locs on the tile under the pointer ----
    if (tile) {
      for (let i = w.groundItems.length - 1; i >= 0; i--) {
        const g = w.groundItems[i]; if (g.x !== tile.x || g.y !== tile.y || g.plane !== w.plane) continue;
        const def = this.itemDef(g.id), name = def?.name ?? 'Item', target = col('ff9040', name + (g.amount > 1 ? ` (${g.amount})` : ''));
        const ops = def?.groundOptions ?? [null, null, 'Take', null, null];
        ops.forEach((o, k) => { if (o) out.push({ option: o, target, run: () => this.session.groundItemOption(k, g.id, g.x, g.y) }); });
      }
      for (const [key, list] of this.placements) {
        void key;
        for (const p of list) {
          if (p.plane !== w.plane) continue;
          const t = this.locs.get(p.id); if (!t) continue;
          const swap = p.rotation & 1, sx = swap ? t.sizeY : t.sizeX, sy = swap ? t.sizeX : t.sizeY;
          if (tile.x < p.x || tile.y < p.y || tile.x >= p.x + sx || tile.y >= p.y + sy) continue;
          const target = col('00ffff', t.name);
          t.actions.forEach((o, k) => { if (o) out.push({ option: o, target, run: () => this.session.objectOption(k, p.id, p.x, p.y) }); });
        }
      }
    }
    return out;
  }
}
