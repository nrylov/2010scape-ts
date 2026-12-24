/** Regression tests for "the loading screen pops up while walking" and "the interface loads slowly after login". */
import { afterEach, describe, expect, test } from 'bun:test';
import { GATE_TIMEOUT_MS, LoadingGate } from '../src/scene/gate.ts';
import { RegionStreamer, squareDistance } from '../src/scene/stream.ts';
import { UiPreloader } from '../src/ui/preload.ts';

/** missing(radius) of a gate whose nearest missing square is `at` tiles away (Infinity = nothing missing) */
const nearest = (at: number) => (radius = 35) => (at <= radius ? 1 : 0);

describe('loading gate', () => {
  const entered = () => { const g = new LoadingGate(); g.update({ x: 3200, y: 3200, dynamic: false, missing: nearest(Infinity), now: 0 }); return g; };
  test('the first scene is covered until everything in reach is built', () => {
    const g = new LoadingGate(), at = { x: 3200, y: 3200, dynamic: false };
    expect(g.update({ ...at, missing: nearest(30), now: 0 })).toBe('full');
    expect(g.update({ ...at, missing: nearest(Infinity), now: 900 })).toBe('none');
  });
  test('walking into a new region shows nothing while squares ahead are still loading', () => {
    const g = entered();
    for (let i = 1; i <= 100; i++) expect(g.update({ x: 3200 + i * 2, y: 3200, dynamic: false, missing: nearest(16), now: i * 600 })).toBe('none');
    expect(g.stats).toEqual({ full: 1, freeze: 0, live: 0, timeouts: 0 });
  });
  test('ground missing right next to the player shows the small box, over a running world', () => {
    const g = entered();
    expect(g.update({ x: 3202, y: 3200, dynamic: false, missing: nearest(3), now: 600 })).toBe('live');
    expect(g.update({ x: 3202, y: 3200, dynamic: false, missing: nearest(20), now: 700 })).toBe('none');
  });
  test('a teleport holds the last picture, whichever of position and region arrives first', () => {
    const g = entered(), to = { x: 2757, y: 3477, dynamic: false };
    expect(g.update({ ...to, missing: nearest(30), now: 600 })).toBe('freeze');
    expect(g.update({ ...to, missing: nearest(Infinity), now: 1600 })).toBe('none');
    expect(g.update({ ...to, missing: nearest(30), now: 1700 })).toBe('none'); // the finished jump does not arm it again
    const h = entered();
    expect(h.update({ ...to, missing: nearest(Infinity), now: 600 })).toBe('none');
    expect(h.update({ ...to, missing: nearest(30), now: 620 })).toBe('freeze');
  });
  test('entering an instance holds the picture; a square that never loads lets the player out', () => {
    const g = entered();
    expect(g.update({ x: 3201, y: 3200, dynamic: true, missing: nearest(0), now: 600 })).toBe('freeze');
    expect(g.update({ x: 3201, y: 3200, dynamic: true, missing: nearest(0), now: 600 + GATE_TIMEOUT_MS })).toBe('none');
    expect(g.stats.timeouts).toBe(1);
  });
});

describe('lean square streaming', () => {
  afterEach(() => { RegionStreamer.nearOnly = false; });
  function world(reachTiles = 22) {
    const built = new Set<number>(), live = new Map<number, [string, unknown][]>(); let peak = 0, builds = 0;
    const k = (sx: number, sy: number) => (sx << 8) | sy;
    const data = {
      options: {} as Record<string, unknown>, dynamicMode: false, terrainSync: new Map<number, unknown>(), locDeps: new Map(),
      placements: async () => [], terrain: async (sx: number, sy: number) => ({ sx, sy }), cachedSquareKeys: () => [], evictSquare() {}, borderOccluders: async (): Promise<unknown[]> => [], levelOf: (plane: number) => plane,
      liveSignature: () => '', liveEntries: (sx: number, sy: number) => live.get(k(sx, sy)) ?? [], setLiveEntries: (sx: number, sy: number, l: [string, unknown][]) => { live.set(k(sx, sy), l); },
    };
    const scene = {
      data, reachTiles, setPlane() {}, setEnvironment() {}, prepare: async () => {}, hasSquare: (sx: number, sy: number) => built.has(k(sx, sy)), loadedSquares: () => [...built],
      removeSquare(sx: number, sy: number) { built.delete(k(sx, sy)); live.delete(k(sx, sy)); data.terrainSync.delete(k(sx, sy)); },
      async buildLevel(sx: number, sy: number, level: number) { builds++; if (level === 0) built.add(k(sx, sy)); peak = Math.max(peak, built.size); return true; },
    };
    const keys = new Map<number, readonly number[]>(); for (let sx = 45; sx < 55; sx++) for (let sy = 45; sy < 55; sy++) keys.set(k(sx, sy), []);
    const src = { x: 48 * 64 + 32, y: 50 * 64 + 32, plane: 0, lastRebuild: { keys, baseX: 0, baseY: 0 }, varps: new Map(), varbits: new Map() };
    return { stream: new RegionStreamer(scene as never, src), src, built, live, data, k, peak: () => peak, builds: () => builds };
  }
  test('squares ahead are built before they come into view, and the number kept stays bounded', async () => {
    RegionStreamer.nearOnly = true;
    const w = world(); w.stream.sync(); await w.stream.settled();
    for (let i = 0; i < 160; i++) {
      w.src.x += 2; w.stream.sync();
      expect(w.stream.missingNear()).toBe(0); // checked before the loads this step started: whatever comes into view is already there
      await Bun.sleep(0); await w.stream.settled();
    }
    expect(w.peak()).toBeLessThanOrEqual(RegionStreamer.leanMaxSquares);
    expect(w.stream.stats.evicted).toBeGreaterThan(0);
    for (const sq of w.built) expect(squareDistance(sq >> 8, sq & 255, w.src.x, w.src.y)).toBeLessThan(192);
  });
  test('the cap holds on a diagonal walk with the phone\'s reach, where a corner needs four squares', async () => {
    RegionStreamer.nearOnly = true;
    const w = world(26); w.stream.sync(); await w.stream.settled();
    for (const [dx, dy] of [[2, 1], [1, 2], [-2, 1], [2, -2]]) for (let i = 0; i < 60; i++) { w.src.x += dx; w.src.y += dy; w.stream.sync(); await Bun.sleep(0); await w.stream.settled(); expect(w.built.size).toBeLessThanOrEqual(4); }
    expect(w.peak()).toBeLessThanOrEqual(4);
  });
  test('a square dropped inside the window keeps its changed locs and ground, and is built again on return', async () => {
    RegionStreamer.nearOnly = true;
    const w = world(), start = w.k(48, 50); w.stream.sync(); await w.stream.settled();
    w.live.set(start, [['0:1:1:0', { id: 1 }]]);
    const walk = async (n: number, dx: number, dy: number) => { for (let i = 0; i < n; i++) { w.src.x += dx; w.src.y += dy; w.stream.sync(); await Bun.sleep(0); await w.stream.settled(); } };
    await walk(150, 2, 2); expect(w.built.has(start)).toBe(false);
    expect(w.live.get(start)).toEqual([['0:1:1:0', { id: 1 }]]); expect(w.data.terrainSync.has(start)).toBe(true);
    await walk(150, -2, -2); expect(w.built.has(start)).toBe(true);
  });
});

describe('loc changes known before the streamer exists', () => {
  test('the login zone state (an open door) is taken over at construction', () => {
    const loc = { id: 36848, x: 3227, y: 3214, plane: 0, shape: 0, rotation: 3, removed: false }, live: unknown[] = [];
    const scene = { data: { options: {}, setLive: (o: unknown) => { live.push(o); return []; } } };
    new RegionStreamer(scene as never, { x: 0, y: 0, plane: 0, varps: new Map(), varbits: new Map(), objects: new Map([['0:3227:3214:0', loc]]) });
    expect(live).toEqual([loc]);
  });
});

describe('interface preloading', () => {
  /** one text component (font 7) and one sprite (9) in group 5 are enough; scripts are encoded by hand */
  const script = (ops: [number, number][]) => { const b: number[] = [0]; for (const [op, v] of ops) { b.push(op >> 8, op & 255); if (op < 100 && op !== 21) b.push(v >>> 24, v >> 16 & 255, v >> 8 & 255, v & 255); else b.push(v); } const n = ops.length; b.push(n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1); return Uint8Array.from(b); };
  test('follows script calls once, in parallel, and survives missing groups', async () => {
    const asked: string[] = []; let active = 0, peak = 0;
    const scripts: Record<number, Uint8Array> = { 1: script([[40, 2], [40, 3], [25, 2048], [21, 0]]), 2: script([[40, 1], [21, 0]]), 3: script([[21, 0]]) };
    const cache = { async files(a: number, g: number) { asked.push(`${a}:${g}`); active++; peak = Math.max(peak, active); await Bun.sleep(2); active--; if (a === 12 && scripts[g]) return new Map([[0, scripts[g]]]); throw new Error('absent'); } };
    const p = new UiPreloader(cache);
    await (p as unknown as { script(id: number): Promise<void> }).script(1);
    expect(asked.sort()).toEqual(['12:1', '12:2', '12:3', '22:2']); expect(peak).toBe(3); expect(p.stats).toMatchObject({ groups: 3, failed: 1 });
  });
  test('never has more than the allowed number of requests in flight', async () => {
    let active = 0, peak = 0;
    const cache = { async files() { active++; peak = Math.max(peak, active); await Bun.sleep(1); active--; return new Map<number, Uint8Array>(); } };
    await new UiPreloader(cache, undefined, undefined, 5).gameFrame(); expect(peak).toBe(5); expect(active).toBe(0);
  });
});
