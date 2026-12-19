import { expect, test } from 'bun:test';
import { Reader, Writer } from '../src/game/shared/binary.ts';
import { readNpcHit, readPlayerHit, readSecondHit } from '../src/game/hits.ts';

// Bytes follow the server encoders (player-info.ts: smart,u8,neg8 / npc.ts: smart,neg8,add8 / second splat: smart,add8).
const h = { damage: 0, type: 0, ratio: 0 };
test('player first hit: smart damage, u8 type, neg8 ratio', () => {
  const b = new Writer().smart(12).u8(1).neg8(200).finish();
  expect(Array.from(b)).toEqual([12, 1, 56]);
  expect({ ...readPlayerHit(new Reader(b), h) }).toEqual({ damage: 12, type: 1, ratio: 200 });
});
test('two-byte smart damage and block splat (0)', () => {
  const b = new Writer().smart(300).u8(0).neg8(255).finish();
  expect(b.length).toBe(4);
  expect({ ...readPlayerHit(new Reader(b), h) }).toEqual({ damage: 300, type: 0, ratio: 255 });
  const z = new Writer().smart(0).u8(0).neg8(0).finish();
  expect({ ...readPlayerHit(new Reader(z), h) }).toEqual({ damage: 0, type: 0, ratio: 0 });
});
test('npc hit: smart, neg8 type, add8 ratio', () => {
  const b = new Writer().smart(5).neg8(1).add8(128).finish();
  expect(Array.from(b)).toEqual([5, 255, 0]);
  expect({ ...readNpcHit(new Reader(b), h) }).toEqual({ damage: 5, type: 1, ratio: 128 });
});
test('second hit: smart, add8 type, no bar update', () => {
  const b = new Writer().smart(3).add8(2).finish();
  expect(Array.from(b)).toEqual([3, 130]);
  expect({ ...readSecondHit(new Reader(b), h) }).toEqual({ damage: 3, type: 2, ratio: -1 });
});
