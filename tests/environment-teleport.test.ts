import { expect, test } from 'bun:test';
import { SceneRenderer } from '../src/render/index.ts';

// A teleport names the new square before its terrain is loaded: the light and fog record must follow once it is.
test('the environment of a square that is still loading applies when its terrain arrives', () => {
  const dark = { ambient: 0.47, direction: [1, 1, 1] }, day = { ambient: 1.15, direction: [2, 2, 2] };
  let loaded = false;
  const scene = Object.assign(Object.create(SceneRenderer.prototype), {
    env: dark, envGoal: dark,
    data: { hasTerrain: () => loaded, environment: () => day, shadowLight: [0, 0, 0] },
  }) as any;
  scene.setEnvironment(50, 50);
  scene.blendEnvironment(0);
  expect(scene.envTarget).toBeUndefined();
  loaded = true;
  scene.blendEnvironment(0);
  expect(scene.envTarget).toBe(day);
  expect(scene.data.shadowLight).toEqual([2, 2, 2]);
});
