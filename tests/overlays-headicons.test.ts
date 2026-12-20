import { expect, test } from 'bun:test';
import { appearanceHeadIcons, stackIcons, type IconPlacement } from '../src/overlays/headicons.ts';

const w = (_s: string, i: number) => (i < 30 ? 13 : -1);
test('appearance bytes: skull idx 2, prayer idx 3, signed', () => {
  expect(appearanceHeadIcons(new Uint8Array([0, 0, 1, 2, 0]))).toEqual({ skull: 1, prayer: 2 });
  expect(appearanceHeadIcons(new Uint8Array([0, 0, 255, 255, 0]))).toEqual({ skull: -1, prayer: -1 });
  expect(appearanceHeadIcons(undefined)).toEqual({ skull: -1, prayer: -1 });
});
test('player stack: skull below prayer, left edge at x-12, 27px pitch above the bar slot', () => {
  const out: IconPlacement[] = [];
  expect(stackIcons(false, 100, 200, 13, 0, 3, w, out)).toBe(2);
  expect(out[0]).toEqual({ sheet: 'pk', index: 0, x: 88, y: 200 - 15 - 25 });
  expect(out[1]).toEqual({ sheet: 'prayer', index: 3, x: 88, y: 200 - 15 - 27 - 25 });
});
test('npc stack: centred prayer sprite, out of range ignored', () => {
  const out: IconPlacement[] = [];
  expect(stackIcons(true, 100, 200, 13, -1, 4, w, out)).toBe(1);
  expect(out[0].x).toBe(94);
  expect(stackIcons(true, 100, 200, 13, -1, 40, w, out)).toBe(0);
});
