import { expect, test } from 'bun:test';
import { outlineFrame } from '../src/ui/spriteOutline';

const frame = (w: number, h: number, ox: number, oy: number, opaque: number[]) => { const pixels = new Uint32Array(w * h); for (const i of opaque) pixels[i] = 0xff336699; return { offsetX: ox, offsetY: oy, width: w, height: h, pixels }; };

test('outline 2 pads into the margin and draws a black then a white ring', () => {
  const o = outlineFrame(frame(1, 1, 2, 2, [0]), 5, 5, 2, 0);
  expect([o.width, o.height, o.offsetX, o.offsetY]).toEqual([5, 5, 0, 0]);
  const at = (x: number, y: number) => o.pixels[y * 5 + x] >>> 0;
  expect(at(2, 2)).toBe(0xff336699);
  expect(at(1, 2)).toBe(0xff000001); expect(at(2, 3)).toBe(0xff000001);
  expect(at(0, 2)).toBe(0xffffffff); expect(at(2, 4)).toBe(0xffffffff); expect(at(1, 1)).toBe(0xffffffff); // white ring is 4-neighbour of the black one
  expect(at(0, 0)).toBe(0);
});
test('outline 0 leaves the sprite untouched; padding limited by the full size', () => {
  const f = frame(2, 2, 0, 0, [0, 1, 2, 3]);
  expect(outlineFrame(f, 2, 2, 0, 0).pixels.every((v) => v === 0xff336699)).toBe(true);
  expect(outlineFrame(f, 2, 2, 2, 0).width).toBe(2);
});
test('shadow colours transparent pixels right/below an opaque pixel', () => {
  const o = outlineFrame(frame(1, 1, 0, 0, [0]), 3, 3, 0, 0x101010);
  expect(o.width).toBe(2); expect(o.pixels[3] >>> 0).toBe(0xff101010);
});
