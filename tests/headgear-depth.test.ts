/** Chat heads: headgear stays over hair that pokes slightly through it, but not over things well in front of it. */
import { expect, test } from 'bun:test';
import { GlRaster, HEADGEAR_DEPTH, glModel } from '../src/media/glModel.ts';
import type { DecodedModel } from '../src/scene/model.ts';

/** two stacked screen-facing triangles: face 0 (the hat, red) at z 0, face 1 (hair, green) `near` units closer to the viewer */
const stacked = (near: number, headgearFaces: number): DecodedModel => ({
  x: Int32Array.of(-40, 0, 40, -40, 0, 40), y: Int32Array.of(30, -40, 30, 30, -40, 30), z: Int32Array.of(0, 0, 0, -near, -near, -near),
  a: Int32Array.of(0, 3), b: Int32Array.of(2, 5), c: Int32Array.of(1, 4), colors: Uint16Array.of(960, 22400), headgearFaces,
});

function centre(m: DecodedModel) {
  const r = new GlRaster(); r.resize(64, 64);
  r.draw(glModel(m, 64, 768), { xan: 0, yan: 0, zan: 0, xoff: 0, yoff: 0, zoom: 600, cx: 32, cy: 32, sx: 512, sy: 512, flat: false }, new Map());
  const p = r.pixels[32 * 64 + 32];
  if (!p) return 'nothing';
  return ((p >> 16) & 255) > ((p >> 8) & 255) ? 'hat' : 'hair';
}

test('headgear covers hair that is only slightly in front of it', () => {
  expect(centre(stacked(HEADGEAR_DEPTH / 2, 0))).toBe('hair');
  expect(centre(stacked(HEADGEAR_DEPTH / 2, 1))).toBe('hat');
  expect(centre(stacked(HEADGEAR_DEPTH * 3, 1))).toBe('hair');
});
