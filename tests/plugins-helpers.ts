import type { HostServices, WidgetLike, WorldLike } from '../src/plugins/world-api.ts';

export function resetStorage() {
  const m = new Map<string, string>();
  (globalThis as any).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), _m: m };
}
export const key = (code: string, typing = false) => ({ code, key: code, shift: false, ctrl: false, alt: false, repeat: false, typing });

/** Mutable stand-in for ClientWorld (typed loosely so tests can edit its maps). */
export function fakeWorld(p: Partial<WorldLike> = {}): any {
  return {
    index: 1, x: 3200, y: 3200, plane: 0, name: 'Me', combat: 3, runEnergy: 100,
    levels: Array(25).fill(1), xp: Array(25).fill(0),
    players: new Map(), npcs: new Map(), groundItems: [], objects: new Map(), inventories: new Map(), varps: new Map(), varbits: new Map(),
    groundRev: 0, messages: [], ...p,
  } as never;
}
export const fakeDefs = {
  npc: (id: number) => id === 1 ? { name: 'Man', level: 2, options: ['Talk-to', null, 'Pickpocket'] } : id === 2 ? { name: 'Banker', level: 0, options: ['Talk-to', 'Bank'] } : undefined,
  item: (id: number) => id === 995 ? { name: 'Coins' } : id === 1511 ? { name: 'Logs' } : undefined,
  loc: (id: number) => id === 10 ? { name: 'Oak' } : undefined,
};
let nextId = 1;
export function widget(p: Partial<WidgetLike> & { id: number }): WidgetLike {
  return { childIndex: -1, parent: -1, type: 4, contentType: 0, name: null, text: '', sprite: -1, itemId: -1, itemCount: 0, hidden: false, options: [], children: [], alive: true, revision: nextId++ * 0, layout: { x: 0, y: 0, width: 10, height: 10 }, ...p };
}
export function services(world: WorldLike, widgets: WidgetLike[] = []): HostServices {
  return { world, defs: fakeDefs, widgets: { all: () => widgets, visible: w => !w.hidden } };
}
