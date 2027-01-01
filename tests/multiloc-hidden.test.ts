import { expect, test } from 'bun:test';
import { SceneData } from '../src/scene/region.ts';

test('a multiloc that shows nothing when the scene is built appears once its varbit changes', async () => {
  const vars = new Map<number, number>();
  const data = new SceneData({} as any, { varbit: id => vars.get(id) ?? 0 }) as any;
  data.locType = async (id: number) => id === 1 ? { id, transforms: [-1, 2, -1], transformVarbit: 9, transformVarp: -1 } : { id };
  const deps: any[] = [];
  expect(await data.resolveLocs([{ id: 1, x: 5, y: 6, plane: 0, shape: 22, rotation: 0 }], deps)).toEqual([]);
  data.locDeps.set(77, deps);
  expect(await data.varChanged('varbit', 9)).toEqual([]);
  vars.set(9, 1);
  expect(await data.varChanged('varbit', 9)).toEqual([77]);
});
