import { test, expect } from 'bun:test';
import { computeLayout, initialMode, topLevelFor } from '../src/layout/display.ts';
import { ClientPrefs } from '../src/ui/prefs.ts';

test('fixed mode: whole device-pixel scale, centred, crisp', () => {
  const a = computeLayout(1, 1024, 768, 1);
  expect([a.logicalWidth, a.logicalHeight, a.scale, a.crisp]).toEqual([765, 503, 1, true]);
  expect([a.left, a.top]).toEqual([129, 132]);
  const b = computeLayout(1, 1280, 720, 2); // 1280x720 css at dpr 2: 2.86 -> 2 device px per logical px = 1 css
  expect(b.scale).toBe(1); expect(b.crisp).toBe(true);
  const c = computeLayout(1, 600, 400, 1); // smaller than the frame: shrinks smoothly
  expect(c.scale).toBeLessThan(1); expect(c.crisp).toBe(false);
});

test('resizable mode: interface space is the window, min 765x503', () => {
  const a = computeLayout(2, 1440, 900, 1);
  expect([a.logicalWidth, a.logicalHeight, a.scale, a.left, a.top]).toEqual([1440, 900, 1, 0, 0]);
  const b = computeLayout(2, 1280, 720, 2); expect([b.scale, b.crisp]).toEqual([1, true]);
  const c = computeLayout(2, 600, 400, 1); expect([c.logicalWidth, c.logicalHeight]).toEqual([765, 503]); expect(c.scale).toBeLessThan(1);
  expect(computeLayout(3, 1920, 1080, 1).logicalWidth).toBe(1920);
});

test('mode selection and top-level interface', () => {
  expect(topLevelFor(1)).toBe(548); expect(topLevelFor(2)).toBe(746); expect(topLevelFor(3)).toBe(746);
  expect(initialMode(2, '')).toBe(2); expect(initialMode(undefined, '')).toBe(1); expect(initialMode(2, '?mode=fixed')).toBe(1); expect(initialMode(1, '?mode=resizable')).toBe(2);
});

test('prefs persist per key and survive corrupt storage', () => {
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  const p = new ClientPrefs(storage, 'k'); p.set(6101, 2); p.set(6118, 40); p.setQuality('safe');
  const q = new ClientPrefs(storage, 'k');
  expect(q.get(6101)).toBe(2); expect(q.get(6118)).toBe(40); expect(q.quality).toBe('safe'); expect(q.all()).toEqual({ 6101: 2, 6118: 40 });
  mem.set('k', '{not json'); expect(new ClientPrefs(storage, 'k').all()).toEqual({});
});
