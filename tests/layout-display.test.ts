import { test, expect, describe } from 'bun:test';
import { computeLayout, initialMode, topLevelFor } from '../src/layout/display.ts';
import { ClientPrefs, SCREEN_SIZE_KEY } from '../src/ui/prefs.ts';

test('fixed mode: 1:1, horizontally centred, top-aligned (reference client)', () => {
  const a = computeLayout(1, 1024, 768, 1);
  expect([a.logicalWidth, a.logicalHeight, a.scale, a.crisp]).toEqual([765, 503, 1, false]);
  expect([a.left, a.top]).toEqual([129, 0]);
  expect(computeLayout(1, 1400, 900, 1).left).toBe(317); // measured in the original at 1400x900: x 317..1082, y 0..503
  const b = computeLayout(1, 1280, 720, 2); expect(b.scale).toBe(1); expect(b.top).toBe(0);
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
  const p = new ClientPrefs(storage, 'k'); p.set(6102, 0); p.set(6118, 40); p.setQuality('safe');
  const q = new ClientPrefs(storage, 'k');
  expect(q.get(6102)).toBe(0); expect(q.get(6118)).toBe(40); expect(q.quality).toBe('safe'); expect(q.all()).toEqual({ 6102: 0, 6118: 40 });
  mem.set('k', '{not json'); expect(new ClientPrefs(storage, 'k').all()).toEqual({});
});

describe('screen size vs brightness keys', () => {
  const mk = (raw: unknown) => { const m = new Map<string, string>(); if (raw) m.set('k', JSON.stringify(raw)); return new ClientPrefs({ getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }, 'k'); };
  test('legacy 6101 screen size migrates to 5308 and brightness restarts', () => {
    const p = mk({ v: { 6101: 2 } }); expect(p.get(SCREEN_SIZE_KEY)).toBe(2); expect(p.get(6101)).toBeUndefined();
  });
  test('brightness and screen size persist independently', () => {
    const p = mk({ v: { 5308: 2, 6101: 4 } }); expect(p.get(SCREEN_SIZE_KEY)).toBe(2); expect(p.get(6101)).toBe(4);
  });
});
