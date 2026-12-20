import { expect, test } from 'bun:test';
import { hostHidden, tileKey } from '../src/scene/roofs.ts';

test('emitter hosts follow roof removal', () => {
  const hidden = new Set([tileKey(3100, 3250)]);
  expect(hostHidden(1, 0, tileKey(3100, 3250), hidden)).toBe(true);   // roof plane above the viewer, tile in region
  expect(hostHidden(1, 0, tileKey(3101, 3250), hidden)).toBe(false);  // other tile
  expect(hostHidden(0, 0, tileKey(3100, 3250), hidden)).toBe(false);  // ground-level host never hidden
  expect(hostHidden(2, 1, tileKey(3100, 3250), undefined)).toBe(false); // roofs back
});
