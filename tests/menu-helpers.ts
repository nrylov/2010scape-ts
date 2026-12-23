import type { NpcDef } from '../src/menu/defs.ts';
import { cancelEntry, finalizeMenu, type MenuEntry } from '../src/menu/model.ts';
import { buildSceneEntries, type DefLookup, type PlayerOption, type SceneGround, type ScenePlayer, type SceneHit, type SceneState, type TargetInfo } from '../src/menu/scene.ts';
import type { ItemType } from '../src/game/definitions.ts';
import type { LocType } from '../src/scene/defs.ts';

export const npcDef = (p: Partial<NpcDef> & { id: number; name: string }): NpcDef => ({ options: [null, null, null, null, null], level: 0, clickable: true, minimapVisible: true, mapFunction: -1, priority: 1, size: 1, varbit: -1, varp: -1, transforms: null, cursors: [-1, -1, -1, -1, -1], attackCursor: -1, ...p });
export const locDef = (p: Partial<LocType> & { id: number; name: string }): LocType => ({ actions: [null, null, null, null, null], ...p } as LocType);
export const itemDef = (p: Partial<ItemType> & { id: number; name: string }): ItemType => ({ value: 1, stackable: false, groundOptions: [null, null, 'Take', null, null], ...p } as ItemType);

export interface Fixture {
  npcs?: NpcDef[]; locs?: LocType[]; items?: ItemType[];
  npcAt?: { index: number; id: number; x?: number; y?: number; plane?: number }[];
  players?: (Partial<ScenePlayer> & { index: number })[];
  ground?: SceneGround[];
  options?: Record<number, PlayerOption>;
  self?: Partial<ScenePlayer>;
  /** Lookup id -> resolved definition id (multi-form transforms are resolved by MenuDefs in the real pipeline). */
  alias?: Record<number, number>;
  target?: TargetInfo; faceHere?: boolean; walkText?: string; walkCursor?: number;
}

export function state(f: Fixture): SceneState {
  const defs: DefLookup = {
    npc: id => f.npcs?.find(d => d.id === (f.alias?.[id] ?? id)) ?? null,
    loc: id => f.locs?.find(d => d.id === (f.alias?.[id] ?? id)) ?? null,
    item: id => f.items?.find(d => d.id === id) ?? null,
  };
  const self: ScenePlayer = { index: 1, x: 10, y: 20, plane: 0, name: 'Me', combat: 3, ...f.self };
  return {
    plane: 0, self, defs,
    npcs: new Map((f.npcAt ?? []).map(n => [n.index, { x: 10, y: 20, plane: 0, ...n }])),
    players: new Map((f.players ?? []).map(p => [p.index, { x: 10, y: 20, plane: 0, name: 'Bob', combat: 3, ...p }])),
    ground: f.ground ?? [],
    playerOptions: new Map(Object.entries(f.options ?? {}).map(([k, v]) => [Number(k), v])),
    target: f.target, faceHere: f.faceHere, walkText: f.walkText, walkCursor: f.walkCursor,
  };
}

/** Rows top -> bottom after the reorder step, as `option | target | action`. */
export function rows(f: Fixture, hits: SceneHit[], tile: { x: number; y: number } | null = { x: 10, y: 20 }): string[] {
  return display(f, hits, tile ?? undefined).map(e => `${e.option} | ${e.target} | ${e.action}`);
}
export function display(f: Fixture, hits: SceneHit[], tile?: { x: number; y: number }): MenuEntry[] {
  return finalizeMenu([cancelEntry(), ...buildSceneEntries(state(f), hits, tile)]).reverse();
}
export const CANCEL = 'Cancel |  | 1003';
