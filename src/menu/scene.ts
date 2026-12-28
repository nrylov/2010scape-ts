/**
 * Scene menu builders (client `uv.a`, `fe.a`, `mga.a`): Walk here, NPCs, players, locs and ground items for the hits
 * under the pointer. Pure functions over a `SceneState` snapshot; entries come out in insertion order (the client's
 * append order, later = higher row) so `finalizeMenu` can apply the reorder step.
 */
import type { LocType } from '../scene/defs.ts';
import type { ItemType } from '../game/definitions.ts';
import { Action, GROUND_ACTIONS, LOC_ACTIONS, NPC_ACTIONS, PLAYER_ACTIONS } from './actions.ts';
import type { NpcDef } from './defs.ts';
import { makeEntry, type MenuEntry } from './model.ts';
import { levelColour, npcName } from './text.ts';

/** What the 3D picker found under the pointer, in insertion order (back to front; the nearest is last). */
export type SceneHit =
  | { kind: 'npc'; index: number }
  | { kind: 'player'; index: number }
  | { kind: 'self' }
  | { kind: 'loc'; id: number; x: number; y: number; plane: number }
  | { kind: 'ground'; x: number; y: number; plane: number };

/** Target mode (selected item or spell) as the builders see it. `name` already carries the trailing white tag (vca.m). */
export interface TargetInfo { verb: string; name: string; mask: number; cursor?: number }
/** A server PlayerOption (packet 11) slot. `priority` false = below Walk here (ia.g). */
export interface PlayerOption { text: string; cursor: number; priority: boolean }

export interface SceneActor { index: number; x: number; y: number; plane: number }
export interface ScenePlayer extends SceneActor {
  name: string; combat: number;
  /** Combat level including summoning (Bd); defaults to `combat`. */
  combatTotal?: number;
  /** Appearance range value (ad), -1 = none. */
  ad?: number;
  /** Team id (client `id`), 0 = none. */
  team?: number;
  /** Skill level or rating shown instead of the combat level (xd): 0 = combat level, -1 = name only. */
  skill?: number;
}
export interface SceneGround { id: number; amount: number; x: number; y: number; plane: number }

export interface DefLookup {
  npc(id: number): NpcDef | null | undefined;
  loc(id: number): LocType | null | undefined;
  item(id: number): ItemType | null | undefined;
}

export interface SceneState {
  plane: number;
  self: ScenePlayer;
  npcs: ReadonlyMap<number, SceneActor & { id: number }>;
  players: ReadonlyMap<number, ScenePlayer>;
  ground: readonly SceneGround[];
  /** PlayerOption slots 1-8. */
  playerOptions: ReadonlyMap<number, PlayerOption>;
  defs: DefLookup;
  target?: TargetInfo;
  /** pca.B != 0: "Face here" is offered below Walk here (R42). */
  faceHere?: boolean;
  /** Server packet 77 text/cursor for Walk here. */
  walkText?: string; walkCursor?: number;
}

const SCENE_CAP = 400;
const isAttack = (o: string) => o.toLowerCase() === 'attack';

/** Builds every entry for the pointer hits, Walk here first (uv.a:88-91) so entity options end up above it. */
export function buildSceneEntries(st: SceneState, hits: readonly SceneHit[], tile: { x: number; y: number } | undefined): MenuEntry[] {
  const out: MenuEntry[] = [];
  const t = st.target;
  if (tile) {
    if (t && (t.mask & 0x40)) out.push(makeEntry({ option: t.verb, target: ' ->', action: Action.UseOnTile, q: tile.x, s: tile.y, cursor: t.cursor ?? -1 }));
    else {
      if (st.faceHere) out.push(makeEntry({ option: 'Face here', action: Action.FaceHere, q: tile.x, s: tile.y }));
      out.push(makeEntry({ option: st.walkText ?? 'Walk here', action: Action.WalkHere, q: tile.x, s: tile.y, cursor: st.walkCursor ?? -1 }));
    }
  }
  const groundDone = new Set<string>(), seen = new Set<string>();
  for (const h of hits) {
    switch (h.kind) {
      case 'npc': if (!seen.has('n' + h.index)) { seen.add('n' + h.index); addNpc(st, out, h.index); } break;
      case 'player': if (!seen.has('p' + h.index)) { seen.add('p' + h.index); addPlayer(st, out, h.index); } break;
      case 'self': if (!seen.has('self')) { seen.add('self'); addSelf(st, out); } break;
      case 'loc': addLoc(st, out, h); break;
      case 'ground': { const k = `${h.plane}:${h.x}:${h.y}`; if (!groundDone.has(k)) { groundDone.add(k); addGround(st, out, h.x, h.y, h.plane); } break; }
    }
  }
  return out;
}

function addNpc(st: SceneState, out: MenuEntry[], index: number) {
  const n = st.npcs.get(index);
  if (!n || n.plane !== st.plane || out.length >= SCENE_CAP) return;
  const def = st.defs.npc(n.id);
  if (!def || !def.clickable) return;
  const name = npcName(def.name, def.level, st.self.combat), target = `<col=ffff00>${name}`, t = st.target;
  if (t && (t.mask & 2)) out.push(makeEntry({ option: t.verb, target: `${t.name} -> ${target}`, action: Action.UseOnNpc, key: index, cursor: t.cursor ?? -1 }));
  const cursor = (i: number) => def.cursors[i] !== -1 ? def.cursors[i] : -1;
  for (let i = 4; i >= 0; i--) {
    const o = def.options[i];
    if (!o || (def.priority !== 0 && isAttack(o))) continue;
    out.push(makeEntry({ option: o, target, action: NPC_ACTIONS[i], key: index, cursor: cursor(i) }));
  }
  if (def.priority === 1) {
    for (let i = 4; i >= 0; i--) {
      const o = def.options[i];
      if (!o || !isAttack(o)) continue;
      out.push(makeEntry({ option: o, target, action: NPC_ACTIONS[i] + (st.self.combat < def.level ? Action.Low : 0), key: index, cursor: def.attackCursor !== -1 ? def.attackCursor : cursor(i) }));
    }
  }
  out.push(makeEntry({ option: 'Examine', target, action: Action.NpcExamine, key: index, aux: def.id }));
}

function addSelf(st: SceneState, out: MenuEntry[]) {
  const t = st.target;
  if (t && (t.mask & 0x10)) out.push(makeEntry({ option: t.verb, target: `${t.name} -> <col=ffffff>Self`, action: Action.UseOnSelf, key: st.self.index, cursor: t.cursor ?? -1 }));
}

/** mga.a:53-73: the player's name with the level / skill suffix. */
export function playerLabel(p: ScenePlayer, own: ScenePlayer): string {
  const xd = p.skill ?? 0;
  if (xd !== 0) return xd === -1 ? p.name : `${p.name} (skill: ${xd})`;
  let colour = levelColour(p.combat, own.combat);
  const oa = own.ad ?? -1, pa = p.ad ?? -1;
  if (oa !== -1 && pa !== -1 && Math.abs(own.combat - p.combat) > Math.max(oa, pa) + Math.floor(10 * Math.min(own.combat, p.combat) / 100) + 5) colour = '<col=ffffff>';
  const total = p.combatTotal ?? p.combat;
  return `${p.name}${colour} (level: ${p.combat < total ? `${p.combat}+${total - p.combat}` : p.combat})`;
}

function addPlayer(st: SceneState, out: MenuEntry[], index: number) {
  const p = st.players.get(index);
  if (!p || p.plane !== st.plane || out.length >= SCENE_CAP) return;
  const own = st.self, label = playerLabel(p, own), target = `<col=ffffff>${label}`, t = st.target;
  if (t && (t.mask & 8)) out.push(makeEntry({ option: t.verb, target: `${t.name} -> ${target}`, action: Action.UseOnPlayer, key: index, cursor: t.cursor ?? -1 }));
  for (let slot = 7; slot >= 0; slot--) {
    const opt = st.playerOptions.get(slot + 1);
    if (!opt) continue;
    let action: number = PLAYER_ACTIONS[slot];
    if (isAttack(opt.text)) {
      const mine = own.team ?? 0, theirs = p.team ?? 0;
      if (mine !== 0 && theirs !== 0) { if (mine === theirs) action += Action.Low; }
      else if (own.combat < p.combat) action += Action.Low;
    } else if (!opt.priority) action += Action.Low;
    out.push(makeEntry({ option: opt.text, target, action, key: index, cursor: opt.cursor }));
  }
  // R56: the first Walk here (the scene's) names the player.
  const walk = out.find(e => e.action === Action.WalkHere);
  if (walk) walk.target = `<col=ffffff>${p.name}`;
}

function addLoc(st: SceneState, out: MenuEntry[], h: { id: number; x: number; y: number; plane: number }) {
  // Only the placement plane can be higher than the viewed one: a bridge-deck loc (tile flag 2) is drawn and clicked one level down (kga: k.w).
  if (h.plane !== st.plane && h.plane !== st.plane + 1) return;
  const def = st.defs.loc(h.id);
  if (!def) return;
  const target = `<col=00ffff>${def.name}`, t = st.target;
  if (t && (t.mask & 4)) out.push(makeEntry({ option: t.verb, target: `${t.name} -> ${target}`, action: Action.UseOnLoc, key: h.id, q: h.x, s: h.y, cursor: t.cursor ?? -1 }));
  for (let i = 4; i >= 0; i--) {
    const o = def.actions[i];
    if (o) out.push(makeEntry({ option: o, target, action: LOC_ACTIONS[i], key: h.id, q: h.x, s: h.y }));
  }
  out.push(makeEntry({ option: 'Examine', target, action: Action.LocExamine, key: def.id, q: h.x, s: h.y }));
}

/** Ground item value used for the tile stack order (nj.a:72-103): cost, times amount+1 when stackable. */
const stackValue = (g: SceneGround, def: ItemType | null | undefined) => (def?.value ?? 0) * (def?.stackable ? g.amount + 1 : 1);

function addGround(st: SceneState, out: MenuEntry[], x: number, y: number, plane: number) {
  if (plane !== st.plane) return;
  // The tile stack is kept sorted by value descending, a new item goes after equal ones; menus walk it tail -> head.
  const stack: { g: SceneGround; v: number }[] = [];
  for (const g of st.ground) {
    if (g.x !== x || g.y !== y || g.plane !== plane) continue;
    const v = stackValue(g, st.defs.item(g.id));
    let at = stack.findIndex(s => s.v < v); if (at < 0) at = stack.length;
    stack.splice(at, 0, { g, v });
  }
  const t = st.target;
  for (let i = stack.length - 1; i >= 0; i--) {
    const g = stack[i].g, def = st.defs.item(g.id);
    if (!def) continue;
    const target = `<col=ff9040>${def.name}`;
    if (t && (t.mask & 1)) out.push(makeEntry({ option: t.verb, target: `${t.name} -> ${target}`, action: Action.UseOnGround, key: g.id, q: x, s: y, cursor: t.cursor ?? -1 }));
    for (let k = 4; k >= 0; k--) {
      const o = def.groundOptions[k];
      if (o) out.push(makeEntry({ option: o, target, action: GROUND_ACTIONS[k], key: g.id, q: x, s: y }));
    }
    out.push(makeEntry({ option: 'Examine', target, action: Action.GroundExamine, key: g.id, q: x, s: y }));
  }
}
