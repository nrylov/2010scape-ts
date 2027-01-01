import { expect, test } from 'bun:test';
import { decodeTerrain, generatedHeight, tileIndex } from '../src/scene/defs.ts';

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

/** A square with the given opcodes on tile (0, 0) of each plane, every other tile empty, and no environment records. */
function terrain(planes: number[][]) {
  const bytes: number[] = [];
  for (let p = 0; p < 4; p++) for (let n = 0; n < 4096; n++) bytes.push(...(n === 0 ? planes[p] : []), ...(n === 0 && planes[p][0] === 1 ? [] : [0]));
  return decodeTerrain(Uint8Array.from(bytes));
}
const at = (t: ReturnType<typeof decodeTerrain>, p: number) => [t.heights[tileIndex(p, 0, 0)], t.explicit[tileIndex(p, 0, 0)]];

test('an explicit upper plane over an implicit one is measured from the plane below it', () => {
  // Sophanem dungeon maze (3318,9273): plane 0 set, plane 1 implicit, plane 2 set
  expect(at(terrain([[1, 138], [], [1, 50], []]), 2)).toEqual([-138 * 8 - 240 - 400, 1]);
});

test('with no explicit plane below, the height stays relative to the generated ground', () => {
  expect(at(terrain([[], [], [1, 50], []]), 2)).toEqual([-240 - 400, 2]);
});
