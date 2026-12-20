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
