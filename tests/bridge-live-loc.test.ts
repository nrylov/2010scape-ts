// A server loc change over a bridge-flagged tile applies one map plane up; the loc under the deck stays (Glarial's chalice platform).
import { test, expect } from 'bun:test';
import { SceneData } from '../src/scene/region.ts';

test('loc changes on a bridged tile leave the loc under the deck', async () => {
  const under = { id: 32584, x: 2604, y: 9909, plane: 0, shape: 10, rotation: 3 };
  const data = new SceneData(undefined as never);
  (data as unknown as { placements: () => Promise<unknown> }).placements = async () => [under];
  data.bridged = () => true;
  const sx = 2604 >> 6, sy = 9909 >> 6, growth = { ...under, id: 5248, rotation: 0, removed: false };
  await data.effectivePlacements(sx, sy);

  data.setLive(growth);
  expect((await data.effectivePlacements(sx, sy)).map(p => [p.id, p.plane])).toEqual([[32584, 0], [5248, 1]]);
  data.setLive({ ...growth, removed: true });
  expect(await data.effectivePlacements(sx, sy)).toEqual([under]);
});
