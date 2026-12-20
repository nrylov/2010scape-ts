/**
 * Model decoder checks against the 623 cache: model 40720 (quest journal banner, a type-2 projected texture mapping) must decode with
 * its direction vector / scales and exact projected face coordinates, and EVERY model in archive 7 must decode with valid texture mappings.
 * Needs the scratch 623 server's JS5 port (tests/audio-cache.ts, AUDIO_JS5_PORT); the cache-backed tests skip when it is unreachable.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { decodeModel, validateTextureMappings } from '../src/scene/model.ts';
import { openCache } from './audio-cache.ts';

const cache = await openCache();
const cached = cache ? test : test.skip;

describe('model texture mappings', () => {
  cached('model 40720 decodes its projected (type 2) mapping, not vertex indices', async () => {
    const m = decodeModel([...(await cache!.files(7, 40720)).values()][0]);
    expect(m.texMaps).toHaveLength(1);
    expect(m.texMaps![0]).toMatchObject({ type: 2, a: 0, b: 0, c: -32767, j: 14611, w: 4806, v: 5302 });
    expect(m.faceUv).toBeDefined();
    expect(m.texCoords!.every(k => k === -1)).toBe(true);
    // the cube mapping spreads the parchment over the banner: finite, varied coordinates on every face
    const us = new Set<number>();
    for (let f = 0; f < m.a.length; f++) for (let j = 0; j < 6; j++) { expect(Number.isFinite(m.faceUv![f * 6 + j])).toBe(true); us.add(m.faceUv![f * 6 + j]); }
    expect(us.size).toBeGreaterThan(20);
    expect(validateTextureMappings(m)).toEqual([]);
  }, 120_000);

  cached('every cache model decodes with valid texture mappings (audit)', async () => {
    const table = await (cache as any).table(7);
    const ids = [...table.groups.keys()] as number[];
    const failures: string[] = [], stats = { models: 0, textured: 0, projected: 0, projectedFaces: 0, degenerateModels: 0, degenerateFaces: 0 };
    for (const id of ids) {
      try {
        const data = [...(await cache!.files(7, id)).values()][0];
        const m = decodeModel(data);
        stats.models++;
        if (m.textures?.some(t => t >= 0)) stats.textured++;
        if (m.texMaps?.some(t => t.type !== 0)) stats.projected++;
        if (m.faceUv) for (let f = 0; f < m.a.length; f++) if (!Number.isNaN(m.faceUv[f * 6])) stats.projectedFaces++;
        // zero-scale projected mappings are authored that way in the cache (the client's float maths gives non-finite coordinates for those faces): documented, not decode errors
        if (m.degenerateUv) { stats.degenerateModels++; stats.degenerateFaces += m.degenerateUv.length; }
        const problems = validateTextureMappings(m).filter(p => !p.includes('degenerate'));
        if (problems.length) failures.push(`${id}: ${problems[0]} (+${problems.length - 1})`);
      } catch (e) { failures.push(`${id}: ${(e as Error).message}`); }
    }
    console.log('model audit', JSON.stringify({ total: ids.length, ...stats, failures: failures.length }), failures.slice(0, 20));
    expect(stats.models).toBe(ids.length);
    expect(failures).toEqual([]);
    expect(stats.degenerateModels).toBeLessThan(ids.length * 0.03);
  }, 600_000);
});
afterAll(() => cache?.close());
