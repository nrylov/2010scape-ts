/* The minimap is built from the streamer's "loaded" events: instanced regions (player house) have nothing on level 0. */
import { expect, test } from 'bun:test';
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
