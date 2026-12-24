/* The minimap is built from the streamer's "loaded" events: instanced regions (player house) have nothing on level 0. */
import { expect, test } from 'bun:test';
import { SceneRenderer } from '../src/render/index.ts';
import { RegionStreamer } from '../src/scene/stream.ts';

test('a square whose only mesh is an upper level is still reported', async () => {
  const built = new Set<number>(), seen: string[] = [];
  const scene = {
    data: { options: {}, liveSignature: () => '' },
    hasSquare: (_x: number, _y: number, level = 0) => built.has(level),
    buildLevel: async (_x: number, _y: number, level: number) => { if (level !== 1) return false; built.add(level); return true; },
    loadedSquares: () => [],
  };
  const stream = new RegionStreamer(scene as any, { varbits: new Map(), varps: new Map() } as any);
  stream.onSquare = (x, y, what) => seen.push(`${x},${y},${what}`);
  (stream as any).target = new Set([(160 << 8) | 1]);
  for (const level of [0, 1]) await (stream as any).run({ kind: 'build', sx: 160, sy: 1, level });
  expect(seen).toEqual(['160,1,loaded']);
});

test('a changed loc is drawn on its own first, then its level is meshed again; levels not built yet are not patched', async () => {
  const log: string[] = [], loc = { id: 1, x: 3210, y: 3220, plane: 0, shape: 10, rotation: 0, removed: false };
  let shown!: () => void;
  const scene = {
    data: { options: {}, liveSignature: () => String(log.length), setLive: () => [(50 << 8) | 50], levelOf: () => 0 },
    hasSquare: () => true, loadedSquares: () => [],
    buildLevel: async () => { log.push('build'); return true; },
    patchTile: (level: number, x: number, y: number) => { log.push(`patch ${level} ${x},${y}`); return new Promise<void>(r => { shown = r; }); },
  };
  const stream = new RegionStreamer(scene as any, { x: 3210, y: 3220, plane: 0, varbits: new Map(), varps: new Map() } as any);
  (stream as any).target = new Set([(50 << 8) | 50]);
  stream.objectChanged(loc); await stream.settled();
  expect(log).toEqual(['build']);
  stream.objectChanged(loc); await Bun.sleep(5);
  expect(log).toEqual(['build', 'patch 0 3210,3220']);
  shown(); await stream.settled();
  expect(log).toEqual(['build', 'patch 0 3210,3220', 'build']);
});

test('a patch stays until a mesh built after its change is on screen; one that is ready too late is dropped', async () => {
  const freed: unknown[] = [], sides: string[] = []; let gate: Promise<void> | undefined, n = 0;
  const r = Object.create(SceneRenderer.prototype) as any;
  Object.assign(r, { patches: new Map(), patchWant: new Map(), builtSeq: new Map(), cutKeys: new Set(), patchSeq: 0, disposed: false, plane: 0, qCache: { particles: false }, textures: { release: (o: unknown) => freed.push(o) }, shadows: { change() {} },
    data: { buildTile: async () => { const id = ++n; await gate; return { totalVertices: 0, wanted: [], emitters: [], side: { deps: [], anim: [], pick: [], id } }; }, replaceTileSide: (_k: number, _x: number, _y: number, s: { id: number }) => { sides.push(`patch ${s.id}`); return []; } } });
  const key = (50 << 8) | 50, count = () => r.patches.get(key)?.size ?? 0;
  await r.patchTile(0, 3210, 3220); expect(count()).toBe(1);
  const inFlight = r.patchSeq; // a worker build reads its state here
  await r.patchTile(0, 3210, 3220); expect([count(), freed.length]).toEqual([1, 1]);
  r.settlePatches(key, inFlight); expect([count(), sides.at(-1), sides.length]).toEqual([1, 'patch 2', 3]); // older mesh: the newer patch applies to it
  r.settlePatches(key, r.patchSeq); expect(count()).toBe(0);
  let open!: () => void; gate = new Promise(res => { open = res; });
  const slow = r.patchTile(0, 3210, 3220); r.settlePatches(key, r.patchSeq); open(); await slow;
  expect([count(), sides.length]).toEqual([0, 3]);
  gate = new Promise(res => { open = res; });
  const gone = r.patchTile(0, 3210, 3220); r.dropPatches(key); open(); await gone; // the square left the window
  expect([count(), sides.length]).toEqual([0, 3]);
});
