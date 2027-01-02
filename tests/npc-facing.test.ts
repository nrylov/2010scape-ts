/**
 * NPC orientation as the original 623 client does it: the add block's 3-bit direction is the initial heading (uh.a:
 * ((dir + 4) & 7) << 11 of 16384; dir 0 = north), the face-tile mask is 2 * tile + size in half tiles, and an NPC whose
 * definition turn speed (opcode 103, default 32) is 0 never turns to a face entity / tile (eu.a returns when ec.Bb == 0).
 * Renderer cases use the real cache from the scratch server's JS5 port and skip when it is unreachable.
 */
import { afterAll, expect, test } from 'bun:test';
import { ClientWorld } from '../src/game/world.ts';
import { ServerOp } from '../src/game/shared/protocol.ts';
import { ActorSystem, type ActorInput } from '../src/render/actors/index.ts';
import { openCache } from './audio-cache.ts';

class Bits { private bits: number[] = []; w(n: number, v: number) { for (let i = n - 1; i >= 0; i--) this.bits.push((v >> i) & 1); return this; }
  bytes() { const o = new Uint8Array(Math.ceil(this.bits.length / 8)); this.bits.forEach((b, i) => { if (b) o[i >> 3] |= 0x80 >> (i & 7); }); return o; } }
const addDir = (b: Bits, index: number, id: number, dir: number, flagged = 0) => b.w(15, index).w(1, flagged).w(2, 0).w(5, 0).w(3, dir).w(5, 1).w(1, 1).w(14, id);

test('add block direction -> initial orientation (0 = south, 512 = west, 1024 = north)', () => {
  const w = new ClientWorld(); w.x = 3200; w.y = 3200;
  const b = new Bits().w(8, 0);
  for (let d = 0; d < 8; d++) addDir(b, 10 + d, 1, d);
  w.apply(ServerOp.NpcInfo, b.w(15, 32767).bytes());
  // dir 0 north, 2 east, 4 south, 6 west
  expect([0, 1, 2, 3, 4, 5, 6, 7].map(d => w.npcs.get(10 + d)!.faceDirection)).toEqual([1024, 1280, 1536, 1792, 0, 256, 512, 768]);
});

test('face-entity and face-tile masks are recorded; face tile carries an arrival counter', () => {
  const w = new ClientWorld(); w.x = 3200; w.y = 3200;
  const add16 = (v: number) => [v >> 8, (v + 128) & 255];
  const packet = (entity: number, x: number, y: number) => {
    const bits = addDir(new Bits().w(8, 0), 10, 1, 0, 1).w(15, 32767).bytes();
    return Uint8Array.from([...bits, 0x88, ...add16(entity), ...add16(x), y & 255, y >> 8]);
  };
  w.apply(ServerOp.NpcInfo, packet(32768 + 5, 6477, 6441));
  expect(w.npcs.get(10)!.faceEntity).toBe(32773);
  expect(w.npcs.get(10)!.faceTile).toEqual({ x: 6477, y: 6441, v: 1 });
  w.apply(ServerOp.NpcInfo, packet(0xffff, 6477, 6441)); // re-added index replaces the record; counter restarts
  expect(w.npcs.get(10)!.faceEntity).toBe(null);
});

test('captured scratch-server packet (Lumbridge login): Doomsayer is added facing north with a south-west face tile (spawn data SOUTH_WEST since server e9573d27)', async () => {
  const [pkt] = JSON.parse(await Bun.file(new URL('./fixtures/npc-info-lumbridge.json', import.meta.url).pathname).text());
  const w = new ClientWorld(); w.x = pkt.x; w.y = pkt.y;
  w.apply(ServerOp.NpcInfo, Uint8Array.from(Buffer.from(pkt.hex, 'hex')));
  const d = [...w.npcs.values()].find(n => n.id === 3777)!;
  expect([d.x, d.y, d.faceDirection]).toEqual([3237, 3227, 1024]); // the add-block direction is always 0 (north); the compass facing travels in the face-tile mask
  expect(d.faceTile).toMatchObject({ x: 2 * 3236 + 1, y: 2 * 3226 + 1 }); // spawn data SOUTH_WEST -> tile 3236,3226 in half tiles (was EAST on the older server copy)
});

const cache = await openCache();
const cached = cache ? test : test.skip;
afterAll(() => cache?.close());
const gl = new Proxy({}, { get: (_, k) => (typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? 0 : () => ({})) }) as unknown as WebGL2RenderingContext;
const scene = { groundHeight: () => 0, varbitValue: () => 0, varpValue: () => 0 } as any;
const textures = { prepare: async () => {}, remap: () => {} } as any;
const until = async (f: () => boolean, ms = 60_000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await Bun.sleep(20); } };

function npc(npcId: number, over: Partial<ActorInput>) {
  const s = new ActorSystem(gl, cache as any, scene, textures);
  let now = 1000;
  const base: ActorInput = { id: 'n1', kind: 'npc', x: 3238, y: 3219, plane: 0, npcId, faceDirection: 512, ...over };
  const other: ActorInput = { id: 'self', kind: 'player', x: 3238, y: 3225, plane: 0, appearance: undefined as any };
  const entry = () => (s as any).entries.get('n1');
  const tick = (ms: number, extra: Partial<ActorInput> = {}) => { for (let t = 0; t < ms; t += 20) { now += 20; s.setActors([{ ...base, ...extra }], now); s.update(now); } };
  void other;
  return { s, entry, tick };
}

cached('turn speed 0 (Lumbridge Sage 2244): initial heading kept, face tile and face entity ignored', async () => {
  const t = npc(2244, {}); t.tick(20);
  await until(() => t.entry().ready); t.tick(40);
  const yaw0 = t.entry().yaw; expect(yaw0).toBeCloseTo(-Math.PI / 2, 5); // west
  t.tick(200, { faceTile: { x: 2 * 3238 + 1, y: 2 * 3225 + 1, v: 1 } }); // one-shot toward the south tile... ignored
  t.tick(600, { faceTile: { x: 2 * 3238 + 1, y: 2 * 3225 + 1, v: 1 }, faceTarget: 'n1' });
  expect(t.entry().yaw).toBeCloseTo(yaw0, 5);
}, 120_000);

cached('turn speed 32 (Man 1): face tile in half-tile units turns towards it, once', async () => {
  const t = npc(1, { x: 3238, y: 3219 }); t.tick(20);
  await until(() => t.entry().ready); t.tick(40);
  expect(t.entry().yaw).toBeCloseTo(-Math.PI / 2, 5);
  t.tick(1000, { faceTile: { x: 2 * 3238 + 1, y: 2 * 3220 + 1, v: 1 } }); // tile directly north -> yaw atan2(0, 1) = 0 means south; north = +-PI
  expect(Math.abs(Math.abs(t.entry().yaw) - Math.PI)).toBeLessThan(0.01);
}, 120_000);

test('forced chat text is consumed with no overhead-chat listener installed', () => {
  const w = new ClientWorld(); w.x = 3200; w.y = 3200;
  const b = new Bits().w(8, 0);
  for (const index of [10, 11]) addDir(b, index, 1, 0, 1);
  b.w(15, 32767);
  const say = [0x20, 72, 105, 0];
  expect(() => w.apply(ServerOp.NpcInfo, Uint8Array.from([...b.bytes(), ...say, ...say]))).not.toThrow();
});
