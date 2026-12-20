import { expect, test } from 'bun:test';
import { generatedHeight } from '../src/scene/defs.ts';

// Values read off the Draynor square (m48_50) where explicit heights (-296..-328) border tiles with no height opcode: the procedural
// base height (client sj.a/vr.a/ha.a, three octaves with offsets 45365/91923, 10294/37821 and 0, cosine interpolation) must stay close to them.
test('generated height follows the client perlin, not a single-offset linear one', () => {
  expect(generatedHeight(3103, 3251)).toBe(-216);
  expect(generatedHeight(3103, 3250)).toBe(-264);
  expect(generatedHeight(3101, 3247)).toBe(-280);
  expect(generatedHeight(3105, 3245)).toBe(-256);
});

test('generated height is a multiple of 8 within -480..-80 and deterministic', () => {
  for (let i = 0; i < 2000; i++) {
    const x = (i * 37) % 6400, y = (i * 91) % 12800, h = generatedHeight(x, y);
    expect(Math.abs(h % 8)).toBe(0); expect(h).toBeGreaterThanOrEqual(-480); expect(h).toBeLessThanOrEqual(-80);
    expect(generatedHeight(x, y)).toBe(h);
  }
});
