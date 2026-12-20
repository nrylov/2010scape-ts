import { expect, test } from 'bun:test';
import { FOG_DEFAULTS, fogRange, fogShape, parseFogColor } from '../src/render/fog.ts';

const F = 29 * 128, band = 256;
test('fogShape: every curve maps 0 to 0 and 1 to 1, is monotonic and clamps', () => {
  for (const c of ['linear', 'smoothstep', 'exponential'] as const) {
    expect(fogShape(c, 0)).toBeCloseTo(0, 9); expect(fogShape(c, 1)).toBeCloseTo(1, 9);
    expect(fogShape(c, -3)).toBe(0); expect(fogShape(c, 5)).toBeCloseTo(1, 9);
    let prev = -1; for (let i = 0; i <= 100; i++) { const v = fogShape(c, i / 100); expect(v).toBeGreaterThanOrEqual(prev); prev = v; }
  }
  expect(fogShape('linear', 0.3)).toBe(0.3);
  expect(fogShape('smoothstep', 0.5)).toBeCloseTo(0.5, 9); expect(fogShape('smoothstep', 0.25)).toBeCloseTo(0.15625, 9);
  expect(fogShape('exponential', 0.5)).toBeGreaterThan(0.5); // builds up faster than linear
  expect(fogShape(1, 0.25)).toBe(fogShape('smoothstep', 0.25)); // numeric ids = the shader's u_fogCurve
});
test('original mode with default options reproduces the 623 ramp exactly', () => {
  const r = fogRange(FOG_DEFAULTS, F, F, band, 1, true);
  expect(r).toEqual({ near: F - band, far: F, curve: 0, smooth: 0, enabled: true });
  expect(fogRange(FOG_DEFAULTS, 100 * 128, F, band, 1, true)).toMatchObject({ near: 100 * 128 - band, far: 100 * 128 }); // follows the draw distance
  expect(fogRange(FOG_DEFAULTS, F, F, band, 2, true)).toMatchObject({ near: 2 * F - 2 * band, far: 2 * F }); // legacy multiplier
  expect(fogRange(FOG_DEFAULTS, F, F, band, 1, false).enabled).toBe(false);
});
test('smooth mode: wide ramp from start % to the end, never beyond the far plane', () => {
  const o = { ...FOG_DEFAULTS, mode: 'smooth' as const, startPct: 50 };
  expect(fogRange(o, 6400, F, band, 1, true)).toMatchObject({ near: 3200, far: 6400, smooth: 1, enabled: true });
  expect(fogRange({ ...o, endTiles: 20 }, 6400, F, band, 1, true)).toMatchObject({ near: 1280, far: 2560 });
  expect(fogRange({ ...o, endTiles: 90 }, 6400, F, band, 1, true).far).toBe(6400);
  expect(fogRange({ ...o, extend: false }, 6400, F, band, 1, true).far).toBe(F); // stays at the preset distance
  expect(fogRange(o, 6400, F, band, 1, false).enabled).toBe(false);
});
test('edge mode: fades only the last edgePct of the draw distance and works with fog off', () => {
  const r = fogRange({ ...FOG_DEFAULTS, mode: 'edge', edgePct: 25 }, 8000, F, band, 1, false);
  expect(r).toMatchObject({ near: 6000, far: 8000, enabled: true, smooth: 1, curve: 1 }); // default shape smoothstep
  expect(fogRange({ ...FOG_DEFAULTS, mode: 'edge', curve: 'exponential' }, 8000, F, band, 1, false).curve).toBe(2);
});
test('parseFogColor', () => {
  expect(parseFogColor('#c8c0a8')).toBe(0xc8c0a8); expect(parseFogColor('FF0000')).toBe(0xff0000);
  expect(parseFogColor('red')).toBe(-1); expect(parseFogColor('#fff')).toBe(-1);
});
