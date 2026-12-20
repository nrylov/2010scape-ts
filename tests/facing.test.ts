import { afterAll, describe, expect, test } from 'bun:test';
import { ActorSystem, type ActorInput } from '../src/render/actors/index';
import { openCache } from './audio-cache';
import { ClientWorld } from '../src/game/world';
import { Reader } from '../src/game/shared/binary';
import { faceDirection14To2048, facingYaw, heading14, faceTileYaw, faceEntityYaw } from '../src/game/facing';

describe('player face-direction mask (client rda.md)', () => {
  test('14-bit heading becomes a 2048-unit actor heading', () => {
    expect(faceDirection14To2048(0)).toBe(0);
    expect(faceDirection14To2048(4096)).toBe(512);   // west
    expect(faceDirection14To2048(8192)).toBe(1024);  // north
    expect(faceDirection14To2048(12288)).toBe(1536); // east
    expect(faceDirection14To2048(16384 + 4096)).toBe(512);
  });
  test('server Player.faceTile maths round-trips to the right yaw (cooking: fire north / east / west / south)', () => {
    const at = (tx: number, ty: number) => { const y = facingYaw(faceDirection14To2048(heading14(3200, 3200, tx, ty))); return Math.atan2(Math.sin(y), Math.cos(y)); };
    expect(at(3200, 3199)).toBeCloseTo(0);              // south (y - 1)
    expect(at(3199, 3200)).toBeCloseTo(-Math.PI / 2);   // west
    expect(Math.abs(at(3200, 3201))).toBeCloseTo(Math.PI); // north
    expect(at(3201, 3200)).toBeCloseTo(Math.PI / 2);    // east
  });
});

describe('face tile / entity targets', () => {
  test('face-tile mask uses 2 * tile + size half tiles against the actor footprint centre', () => {
    // 1x1 actor at (10,10) aiming at tile (10,12): mask 2*12+1 = 25 -> point (10.5, 12.5)... x mask 2*10+1
    expect(faceTileYaw(21, 25, 10, 10, 1)).toBeCloseTo(Math.PI); // due north
    expect(faceTileYaw(21, 21, 10, 10, 1)).toBeUndefined();      // already on it
    // 3x3 actor at (10,10): centre 11.5; mask 2*14+3 = 31 -> 15.5 east of centre by 4
    expect(faceTileYaw(31, 23, 10, 10, 3)).toBeCloseTo(Math.PI / 2);
  });
  test('face entity aims at footprint centres (multi-tile targets)', () => {
    expect(faceEntityYaw(10, 10, 1, 10, 10, 1)).toBeUndefined();
    expect(faceEntityYaw(10, 10, 1, 12, 10, 1)).toBeCloseTo(Math.PI / 2);
    // 1x1 at (10,10) vs 3x3 at (9,12): centre (10.5,13.5) -> straight north
    expect(Math.abs(faceEntityYaw(10, 10, 1, 9, 12, 3)!)).toBeCloseTo(Math.PI);
  });
});

describe('player update decode', () => {
  test('mask 0x10 sets a one-shot heading even when the value repeats', () => {
    const w = new ClientWorld(); w.index = 5;
    const run = (v: number) => (w as any).playerMasks(5, new Reader(Uint8Array.from([0x10, v & 255, v >> 8])));
    run(4096);
    expect(w.faceDirection).toBe(512); expect(w.faceDirectionV).toBe(1);
    run(4096);
    expect(w.faceDirection).toBe(512); expect(w.faceDirectionV).toBe(2);
  });
});

const cache = await openCache();
const cached = cache ? test : test.skip;
afterAll(() => cache?.close());
const gl = new Proxy({}, { get: (_, k) => (typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? 0 : () => ({})) }) as unknown as WebGL2RenderingContext;
const scene = { groundHeight: () => 0, varbitValue: () => 0, varpValue: () => 0 } as any;
const textures = { prepare: async () => {}, remap: () => {} } as any;

cached('actor applies the player face-direction mask once standing, and again when the same value repeats', () => {
  const s = new ActorSystem(gl, cache as any, scene, textures);
  let now = 1000;
  const base: ActorInput = { id: 'self', kind: 'player', x: 3200, y: 3200, plane: 0, local: true, appearance: undefined as any };
  const entry = () => (s as any).entries.get('self');
  const tick = (ms: number, extra: Partial<ActorInput> = {}) => { for (let t = 0; t < ms; t += 20) { now += 20; s.setActors([{ ...base, ...extra }], now); s.update(now); } };
  const norm = (y: number) => Math.atan2(Math.sin(y), Math.cos(y));
  tick(20, { faceDirection: 512, faceDirectionV: 1 }); tick(3000, { faceDirection: 512, faceDirectionV: 1 });
  expect(norm(entry().yaw)).toBeCloseTo(-Math.PI / 2, 1);
  tick(40, { x: 3200, y: 3201 }); tick(3000, { x: 3200, y: 3201, faceDirection: 512, faceDirectionV: 1 }); // walked north, same heading, no new mask
  expect(Math.abs(norm(entry().yaw))).toBeGreaterThan(2.5);
  tick(3000, { x: 3200, y: 3201, faceDirection: 512, faceDirectionV: 2 }); // same value again: new mask
  expect(norm(entry().yaw)).toBeCloseTo(-Math.PI / 2, 1);
});
