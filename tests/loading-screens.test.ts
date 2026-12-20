import { afterAll, describe, expect, test } from 'bun:test';
import { openCache } from './audio-cache.ts';
import { decodeIndex, decodeScreen, listScreens, screenAssets, ELEMENT_KINDS } from '../src/loading/format.ts';
import { decodeJpeg, jpegToRgba } from '../src/loading/jpeg.ts';
import { LoadingScreens, type CanvasLike } from '../src/loading/screens.ts';

/** A 2D context that records every call; enough surface for the loading screens. */
function fakeContext() {
  const calls: { name: string; args: unknown[] }[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'createImageData') return (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
      return (...args: unknown[]) => { calls.push({ name: prop, args }); };
    },
    set(target, prop: string, value) { target[prop] = value; return true; },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}
const fakeCanvas = (w: number, h: number): CanvasLike => ({ width: w, height: h, getContext: () => fakeContext().ctx });

describe('loading screen formats (synthetic)', () => {
  test('index: version, type signature and lists decode; unknown lists fall back to the fixed first id', () => {
    const bytes = Uint8Array.from([3, 10, 1, 2, 2, 2, 1, 1, 1, 2, 1, 2, /*entries*/ 2, /*max list*/ 1, 0x01, 0x2c, /*list 0, shuffled, 2 ids*/ 0, 1, 0, 2, 0, 5, 0, 6, /*list 1*/ 1, 0, 0, 1, 0, 9]);
    const index = decodeIndex(bytes);
    expect(index.fixedFirst).toBe(300);
    expect(index.lists).toEqual([[300, 5, 6], [300, 9]]);
    expect(listScreens(index, 0, () => 0)[0]).toBe(300);          // a fixed first id stays first
    expect(listScreens(index, 7)).toEqual([300]);
    expect(() => decodeIndex(Uint8Array.from([3, 10, 9, 2, 2, 2, 1, 1, 1, 2, 1, 2, 0, 0, 0, 0]))).toThrow();
  });
  test('screen: a fill and an image decode with their durations', () => {
    const s = decodeScreen(7, Uint8Array.from([0, 0, 100, 0, 200, 2, 0, 0xff, 0x12, 0x34, 0x56, 5, 0x0e, 0xb3, 1, 0, 0xff, 0x40, 0, 12]));
    expect(s.durationMs).toBe(100); expect(s.fadeMs).toBe(200);
    expect(s.elements[0]).toEqual({ kind: 'fill', colour: -15584170 });
    expect(s.elements[1]).toMatchObject({ kind: 'image', sprite: 3763, h: 1, v: 0, x: -192, y: 12 });
    expect([...screenAssets(s).sprites]).toEqual([3763]);
  });
});

const cache = await openCache();
afterAll(() => cache?.close());

describe('loading screens against the 623 cache', () => {
  test('index and screens decode; every referenced archive-32 group exists', async () => {
    if (!cache) { console.log('loading-screens: scratch cache unreachable, skipped'); return; }
    const index = decodeIndex((await cache.files(33, 0)).get(0)!);
    expect(index.lists.length).toBe(19);
    expect(index.lists[0].length).toBe(19);
    expect(index.lists[0].slice(0, 3)).toEqual([0, 326, 327]);
    expect(index.lists[18]).toEqual([325]);
    const group = await cache.files(33, 1);
    const kinds = new Set<string>(), sprites = new Set<number>(), fonts = new Set<number>();
    for (const id of new Set(index.lists.flat())) {
      const screen = decodeScreen(id, group.get(id)!);
      expect(screen.elements.length).toBeGreaterThan(0);
      for (const e of screen.elements) { expect(ELEMENT_KINDS).toContain(e.kind); kinds.add(e.kind); }
      const a = screenAssets(screen); a.sprites.forEach(x => sprites.add(x)); a.fonts.forEach(x => fonts.add(x));
    }
    for (const k of ['image', 'animatedBar', 'text', 'solidBar']) expect(kinds.has(k)).toBe(true);
    expect(sprites.size).toBeGreaterThan(20);
    for (const id of sprites) expect((await cache.files(32, id)).get(0)?.length ?? 0).toBeGreaterThan(0);
    for (const id of fonts) { expect((await cache.files(32, id)).get(0)).toBeDefined(); expect((await cache.files(13, id)).get(0)).toBeDefined(); }
  }, 60000);

  test('4-component archive-32 JPEG decodes as YCbCr plus alpha', async () => {
    if (!cache) return;
    const raw = decodeJpeg((await cache.files(32, 3778)).get(0)!);           // the RuneScape logo
    expect([raw.width, raw.height, raw.components]).toEqual([277, 90, 4]);
    const rgba = jpegToRgba(raw);
    let transparent = 0, opaque = 0;
    for (let i = 3; i < rgba.length; i += 4) { if (rgba[i] === 0) transparent++; else if (rgba[i] === 255) opaque++; }
    expect(transparent).toBeGreaterThan(1000); expect(opaque).toBeGreaterThan(1000);
  });

  test('load + draw for every stage records calls without throwing', async () => {
    if (!cache) return;
    const screens = await LoadingScreens.load(cache, { createCanvas: fakeCanvas });
    await screens.settled();
    expect(screens.ready).toBe(100);
    expect(screens.screens.length).toBe(19);
    expect(screens.screens[0].id).toBe(0);                          // list 0 starts with the panel-only screen
    expect(screens.initial?.id).toBe(0);
    const { ctx, calls } = fakeContext();
    for (let stage = 0; stage <= 21; stage++) {
      calls.length = 0;
      screens.draw(ctx, 1024, 768, { text: `Stage ${stage} - ${stage * 4}%`, percent: stage * 4, stage, stageStartMs: 0 }, stage * 20);
      expect(calls.some(c => c.name === 'drawImage')).toBe(true);
    }
    // the second screen (326, 9 s) gives way to the third at 9.5 s: both are composited as layers over black
    calls.length = 0;
    screens.draw(ctx, 1024, 768, { text: 'Fetching Updates - 100%', percent: 100, stage: 8, stageStartMs: 0 }, 9500);
    expect(calls.filter(c => c.name === 'drawImage').length).toBe(2);
    expect(screens.screens[2].id).toBe(327);
    calls.length = 0; screens.drawInitial(ctx, 800, 600, { text: 'x', percent: 0, stage: 0, stageStartMs: 0 }, 0);
    expect(calls.length).toBeGreaterThan(0);
  }, 60000);
});
