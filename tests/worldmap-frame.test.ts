import { expect, test } from 'bun:test';
import { Frame } from '../src/worldmap/map';

test('a world map tile wholly outside the frame paints nothing', () => {
  const f = new Frame(8, 4);
  f.fill(-5, 0, 2, 1, 0xff112233);
  f.fill(10, 0, 2, 1, 0xff112233);
  f.fill(0, -5, 2, 2, 0xff112233);
  expect(f.data.every(c => c === 0)).toBe(true);
  f.fill(-1, 0, 2, 1, 0xff112233);
  expect([...f.data].filter(c => c !== 0)).toHaveLength(1);
});
