import type { InterfaceApi } from './api.ts';
import type { ActorQuery, DefView, GroundItemView, ItemStack, LocalPlayerState, LocView, NpcView, PlayerView, WidgetApi, WidgetQuery, WidgetView, WorldApi } from './api.ts';

/** The subset of ClientWorld the plugin layer reads (structural, so tests can pass plain objects). */
export interface WorldLike {
  index: number; x: number; y: number; plane: number; name: string; combat: number; runEnergy?: number;
  levels: readonly number[]; xp: readonly number[];
  players: ReadonlyMap<number, { index: number; x: number; y: number; plane: number; name: string; combat: number; animation?: { id: number; version: number } }>;
  npcs: ReadonlyMap<number, { index: number; id: number; x: number; y: number; plane: number; animation?: { id: number; version: number } }>;
  groundItems: readonly { id: number; amount: number; x: number; y: number; plane: number }[];
  objects: ReadonlyMap<string, { id: number; x: number; y: number; plane: number; shape: number; rotation: number; removed: boolean }>;
  inventories: ReadonlyMap<number, readonly ({ id: number; amount: number } | null)[]>;
  varps: ReadonlyMap<number, number>; varbits: ReadonlyMap<number, number>;
  playerAnimation?: { id: number; version: number };
  messages?: readonly { type: number; text: string; from?: string }[];
}
export interface DefsLike {
  npc(id: number): { id?: number; name: string; level: number; options: readonly (string | null)[] } | null | undefined;
  item(id: number): { id?: number; name: string } | null | undefined;
  loc(id: number): { id?: number; name: string } | null | undefined;
}
/** The subset of WidgetInstance the plugin layer reads. */
export interface WidgetLike {
  id: number; childIndex: number; parent: number; type: number; contentType: number; name: string | null; text: string; sprite: number;
  itemId: number; itemCount: number; hidden: boolean; options: readonly string[]; children: readonly (WidgetLike | null)[]; alive: boolean; revision: number;
  layout: { x: number; y: number; width: number; height: number };
}
export interface WidgetSource {
  /** Cache-defined components of all loaded groups. */
  all(): readonly WidgetLike[];
  visible(w: WidgetLike): boolean;
}
export interface HostServices {
  interfaces?: InterfaceApi;
  world?: WorldLike;
  defs?: DefsLike;
  widgets?: WidgetSource;
  /** Static locs of the loaded squares (scene pick data). */
  staticLocs?: () => Iterable<{ id: number; x: number; y: number; plane: number; shape: number; rotation: number }>;
  /** Overlay projection in overlay pixels, and actor anchors (see OverlayLayer). */
  project?: (tileX: number, tileY: number, height: number) => { x: number; y: number } | undefined;
  actorHead?: (id: string) => { x: number; y: number; top: number } | undefined;
  /** Sends a client packet bypassing plugin hooks (used by the unsafe capability only). */
  sendRaw?: (opcode: number, body: Uint8Array) => void;
  pointer?: () => { x: number; y: number; tile?: { x: number; y: number } };
}

export const SKILL_NAMES = ['Attack', 'Defence', 'Strength', 'Hitpoints', 'Ranged', 'Prayer', 'Magic', 'Cooking', 'Woodcutting', 'Fletching', 'Fishing', 'Firemaking', 'Crafting', 'Smithing', 'Mining', 'Herblore', 'Agility', 'Thieving', 'Slayer', 'Farming', 'Runecrafting', 'Hunter', 'Construction', 'Summoning', 'Dungeoneering'] as const;
export const skillName = (i: number): string => SKILL_NAMES[i] ?? `Skill ${i}`;

const cheb = (w: WorldLike, x: number, y: number) => Math.max(Math.abs(x - w.x), Math.abs(y - w.y));
const nameMatches = (q: ActorQuery, name: string) => !q.name || (typeof q.name === 'string' ? name.toLowerCase() === q.name.toLowerCase() : q.name.test(name));
const copy = (i: { id: number; amount: number } | null | undefined): ItemStack | null => i ? { id: i.id, amount: i.amount } : null;

export function npcView(s: HostServices, n: NonNullable<ReturnType<WorldLike['npcs']['get']>>): NpcView {
  const w = s.world!, d = s.defs?.npc(n.id);
  return { index: n.index, id: n.id, name: d?.name ?? '', combatLevel: d?.level ?? 0, options: d?.options ?? [], x: n.x, y: n.y, plane: n.plane, animation: n.animation?.id ?? -1, distance: cheb(w, n.x, n.y) };
}
export function playerView(s: HostServices, p: NonNullable<ReturnType<WorldLike['players']['get']>>): PlayerView {
  const w = s.world!; return { index: p.index, name: p.name, combatLevel: p.combat, x: p.x, y: p.y, plane: p.plane, animation: p.animation?.id ?? -1, local: false, distance: cheb(w, p.x, p.y) };
}
export function groundView(s: HostServices, g: WorldLike['groundItems'][number]): GroundItemView {
  return { id: g.id, name: s.defs?.item(g.id)?.name ?? '', amount: g.amount, x: g.x, y: g.y, plane: g.plane, distance: cheb(s.world!, g.x, g.y) };
}
export function locView(s: HostServices, l: { id: number; x: number; y: number; plane: number; shape: number; rotation: number }): LocView {
  return { id: l.id, name: s.defs?.loc(l.id)?.name ?? '', x: l.x, y: l.y, plane: l.plane, shape: l.shape, rotation: l.rotation, distance: cheb(s.world!, l.x, l.y) };
}
export function localPlayer(s: HostServices): LocalPlayerState {
  const w = s.world;
  if (!w) return { index: 0, name: '', x: 0, y: 0, plane: 0, combatLevel: 0, runEnergy: 0, loggedIn: false, levels: [], xp: [] };
  return { index: w.index, name: w.name, x: w.x, y: w.y, plane: w.plane, combatLevel: w.combat, runEnergy: w.runEnergy ?? 0, loggedIn: w.index !== 0 && w.x !== 0, levels: [...w.levels], xp: [...w.xp] };
}

export function makeWorldApi(s: () => HostServices): WorldApi {
  const keep = (q: ActorQuery | undefined, v: { distance: number; plane: number; name: string; id?: number }) =>
    !(q?.within !== undefined && v.distance > q.within) && !(q?.plane !== undefined && v.plane !== q.plane) && !(q?.id !== undefined && v.id !== q.id) && nameMatches(q ?? {}, v.name);
  const def = (d: { id?: number; name: string; level?: number; options?: readonly (string | null)[]; value?: number; stackable?: boolean; exchangeable?: boolean; noteId?: number; noteTemplate?: number; groundOptions?: readonly (string | null)[] } | null | undefined, id: number): DefView | undefined => d ? { id, name: d.name, level: d.level, options: d.options, ...(d.value !== undefined ? { value: d.value, stackable: d.stackable, exchangeable: d.exchangeable, noteId: d.noteId, noteTemplate: d.noteTemplate, groundOptions: d.groundOptions } : {}) } : undefined;
  return {
    player: () => localPlayer(s()),
    players(q) {
      const h = s(), w = h.world; if (!w) return [];
      const out: PlayerView[] = [];
      for (const p of w.players.values()) { if (p.index === w.index) continue; const v = playerView(h, p); if (keep(q, v)) out.push(v); }
      return out;
    },
    npcs(q) {
      const h = s(), w = h.world; if (!w) return [];
      const out: NpcView[] = [];
      for (const n of w.npcs.values()) { const v = npcView(h, n); if (keep(q, v)) out.push(v); }
      return out;
    },
    groundItems(q) {
      const h = s(), w = h.world; if (!w) return [];
      const out: GroundItemView[] = [];
      for (const g of w.groundItems) { const v = groundView(h, g); if (keep(q, v)) out.push(v); }
      return out;
    },
    locs(q) {
      const h = s(), w = h.world; if (!w) return [];
      const out: LocView[] = [], dyn = new Set<string>();
      for (const [k, o] of w.objects) { dyn.add(`${o.x},${o.y},${o.plane},${o.shape}`); if (!o.removed) { const v = locView(h, o); if (keep(q, v)) out.push(v); } }
      if (h.staticLocs) for (const l of h.staticLocs()) {
        if (q?.within !== undefined && Math.max(Math.abs(l.x - w.x), Math.abs(l.y - w.y)) > q.within) continue; // cheap reject before building a view
        if (dyn.has(`${l.x},${l.y},${l.plane},${l.shape}`)) continue; // replaced or removed by the server
        const v = locView(h, l); if (keep(q, v)) out.push(v);
      }
      return out;
    },
    npcDef: id => def(s().defs?.npc(id), id),
    itemDef: id => def(s().defs?.item(id), id),
    locDef: id => def(s().defs?.loc(id), id),
    inventory: (key = 93) => (s().world?.inventories.get(key) ?? []).map(copy),
    varp: id => s().world?.varps.get(id),
    varbit: id => s().world?.varbits.get(id),
    level: i => s().world?.levels[i] ?? 1,
    xp: i => s().world?.xp[i] ?? 0,
    skillName,
  };
}

// ---- widgets ----
export function widgetView(src: WidgetSource, w: WidgetLike): WidgetView {
  return {
    id: w.id, group: w.id >>> 16, component: w.id & 0xffff, childIndex: w.childIndex, parent: w.parent, type: w.type, contentType: w.contentType, name: w.name,
    text: w.text, sprite: w.sprite, itemId: w.itemId, itemCount: w.itemCount, hidden: w.hidden, visible: src.visible(w),
    x: w.layout.x, y: w.layout.y, width: w.layout.width, height: w.layout.height, options: w.options.filter(o => !!o),
  };
}
/** Walks a widget and its dynamic children depth-first. */
function* walk(w: WidgetLike): Generator<WidgetLike> { yield w; for (const c of w.children) if (c && c.alive) yield* walk(c); }

export function makeWidgetApi(s: () => HostServices): WidgetApi {
  const top = (id: number, src: WidgetSource) => src.all().find(w => w.id === id && w.childIndex < 0);
  return {
    get(group, component) { return this.getById(group << 16 | component); },
    getById(id) { const src = s().widgets; if (!src) return undefined; const w = top(id, src); return w && widgetView(src, w); },
    find(q) {
      const src = s().widgets, out: WidgetView[] = []; if (!src) return out;
      for (const root of src.all()) {
        if (q.group !== undefined && root.id >>> 16 !== q.group) continue;
        for (const w of walk(root)) {
          if (q.component !== undefined && (w.id & 0xffff) !== q.component) continue;
          if (q.contentType !== undefined && w.contentType !== q.contentType) continue;
          if (q.type !== undefined && w.type !== q.type) continue;
          if (q.name !== undefined && w.name !== q.name) continue;
          if (q.text !== undefined && !(typeof q.text === 'string' ? w.text.includes(q.text) : q.text.test(w.text))) continue;
          if (q.visibleOnly && !src.visible(w)) continue;
          out.push(widgetView(src, w));
        }
      }
      return out;
    },
    isOpen(group) { const src = s().widgets; return !!src && src.all().some(w => w.id >>> 16 === group); },
    children(id) { const src = s().widgets; if (!src) return []; const w = top(id, src); return w ? w.children.filter((c): c is WidgetLike => !!c && c.alive).map(c => widgetView(src, c)) : []; },
  };
}
export { walk as walkWidgets };
