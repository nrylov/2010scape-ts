import { expect, test } from 'bun:test';
import { ClientWorld } from '../src/game/world.ts';
import { ServerOp } from '../src/game/shared/protocol.ts';
import { ActorSystem } from '../src/render/actors/index.ts';

class Bits { private bits: number[] = []; w(n: number, v: number) { for (let i = n - 1; i >= 0; i--) this.bits.push((v >> i) & 1); return this; }
  bytes() { const o = new Uint8Array(Math.ceil(this.bits.length / 8)); this.bits.forEach((b, i) => { if (b) o[i >> 3] |= 0x80 >> (i & 7); }); return o; } }
const add = (b: Bits, index: number, id: number, dx = 1, dy = 0) => b.w(15, index).w(1, 0).w(2, 0).w(5, dy & 31).w(3, 0).w(5, dx & 31).w(1, 0).w(14, id);
const end = (b: Bits) => b.w(15, 32767);

function world() { const w = new ClientWorld(); w.x = 3200; w.y = 3200; return w; }
const actorInputs = (w: ClientWorld) => [...w.npcs.values()].map(n => ({ id: `n${n.index}`, kind: 'npc' as const, x: n.x, y: n.y, plane: n.plane, npcId: n.id }));

test('npc info: one record per npc index across add / keep / remove / re-add', () => {
  const w = world();
  w.apply(ServerOp.NpcInfo, end(add(add(new Bits().w(8, 0), 7, 1), 9, 47)).bytes());
  expect([...w.npcs.keys()].sort()).toEqual([7, 9]);
  w.apply(ServerOp.NpcInfo, end(new Bits().w(8, 2).w(1, 0).w(1, 0)).bytes()); // both unchanged
  expect(w.npcs.size).toBe(2); expect(w.npcOrder).toEqual([7, 9]);
  w.apply(ServerOp.NpcInfo, end(new Bits().w(8, 2).w(1, 1).w(2, 3).w(1, 0)).bytes()); // 7 removed
  expect([...w.npcs.keys()]).toEqual([9]); expect(w.npcOrder).toEqual([9]);
  w.apply(ServerOp.NpcInfo, end(add(new Bits().w(8, 1).w(1, 0), 7, 2)).bytes()); // 7 re-added with a new id
  expect([...w.npcs.values()].map(n => `${n.index}:${n.id}`).sort()).toEqual(['7:2', '9:47']);
  expect(new Set(w.npcOrder).size).toBe(w.npcOrder.length);
  // the server re-adds an index it never removed: still one record, one list slot
  w.apply(ServerOp.NpcInfo, end(add(new Bits().w(8, 2).w(1, 0).w(1, 0), 7, 3)).bytes());
  expect(w.npcs.size).toBe(2); expect(new Set(w.npcOrder).size).toBe(w.npcOrder.length);
});

console.warn = () => {};
test('actor system: exactly one drawn instance per npc index, across transforms and removals', () => {
  const w = world();
  w.apply(ServerOp.NpcInfo, end(add(add(new Bits().w(8, 0), 7, 1), 9, 47)).bytes());
  const gl = new Proxy({}, { get: () => () => ({}) }) as unknown as WebGL2RenderingContext;
  const sys = new ActorSystem(gl, {} as never, { varbitValue: () => 0, varpValue: () => 0 } as never, {} as never);
  const entries = () => (sys as unknown as { entries: Map<string, unknown> }).entries;
  sys.setActors(actorInputs(w), 0); sys.setActors(actorInputs(w), 16); sys.setActors(actorInputs(w), 32);
  expect([...entries().keys()].sort()).toEqual(['n7', 'n9']);
  w.npcs.get(7)!.id = 2; sys.setActors(actorInputs(w), 48); sys.setActors(actorInputs(w), 64); // transform: replaces, never adds
  expect([...entries().keys()].sort()).toEqual(['n7', 'n9']);
  w.npcs.delete(9); sys.setActors(actorInputs(w), 80);
  expect([...entries().keys()]).toEqual(['n7']);
});

test('stacked actors: one actor per tile is added to the scene (client.a/j/h priority rule)', () => {
  const gl = new Proxy({}, { get: () => () => ({}) }) as unknown as WebGL2RenderingContext;
  const sys = new ActorSystem(gl, {} as never, { varbitValue: () => 0, varpValue: () => 0 } as never, {} as never);
  const ents = () => (sys as unknown as { entries: Map<string, { failed: boolean; hidden?: boolean; x: number; toX: number }> }).entries;
  const npc = (i: number, x: number, y: number, extra = {}) => ({ id: `n${i}`, kind: 'npc' as const, x, y, plane: 0, npcId: 1, ...extra });
  const run = (list: ReturnType<typeof npc>[] | any[], now: number) => { sys.setActors(list, now); for (const e of ents().values()) e.failed = false; sys.update(now); return [...ents()].filter(([, e]) => !e.hidden).map(([k]) => k).sort(); };
  // three Men on one tile: exactly one is drawn (ties go to the last in list order), others on their own tiles are untouched
  expect(run([npc(1, 3223, 3218), npc(2, 3223, 3218), npc(3, 3223, 3218), npc(4, 3224, 3218)], 0)).toEqual(['n3', 'n4']);
  // a recently hit NPC outranks the others (Hc > cycle adds 2)
  expect(run([npc(1, 3223, 3218), npc(2, 3223, 3218, { hitAt: 100 }), npc(3, 3223, 3218)], 200)).toEqual(['n2']);
  // the local player always wins the tile; a stacked remote player and an NPC are hidden
  const self = { id: 'self', kind: 'player' as const, x: 3223, y: 3218, plane: 0, local: true };
  expect(run([self, { id: 'p5', kind: 'player', x: 3223, y: 3218, plane: 0 }, npc(1, 3223, 3218)], 300)).toEqual(['self']);
  // a different plane does not stack
  expect(run([npc(1, 3223, 3218), { ...npc(2, 3223, 3218), plane: 1 }], 400)).toEqual(['n1', 'n2']);
  // a moving actor is never hidden: n2 steps onto n1's tile and stays visible until it arrives
  run([npc(1, 3223, 3218), npc(2, 3224, 3218)], 500);
  expect(run([npc(1, 3223, 3218), npc(2, 3223, 3218)], 600)).toEqual(['n1', 'n2']);
  expect(run([npc(1, 3223, 3218), npc(2, 3223, 3218)], 1300)).toHaveLength(1);
});
