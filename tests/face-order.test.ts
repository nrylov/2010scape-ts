import { expect, test } from 'bun:test';
import { faceOrder } from '../src/render/actors/faceOrder.ts';

const tex = Int16Array.from([-1, 5, -1, -1, -1]), prio = Int8Array.from([11, 0, 10, 3, 0]);
const blended = (f: number) => f >= 2;

test('opaque faces keep material groups whatever their priority; blended faces follow by priority', () => {
  expect(faceOrder([0, 1, 2, 3, 4], blended, tex, prio)).toEqual([0, 1, 4, 3, 2]);
});
test('with flag 0x100 (transparency animation) every face is sorted by priority first', () => {
  expect(faceOrder([0, 1, 2, 3, 4], blended, tex, prio, undefined, true)).toEqual([1, 4, 3, 2, 0]);
});
