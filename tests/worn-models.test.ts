/**
 * Worn models: every wearable item of the 623 cache (both genders) decodes, indexes inside its vertex range, has finite vertices,
 * consistent texture mappings and only resolvable materials. Faces with a zero-scale projected mapping (the client computes
 * non-finite coordinates for them; 81 faces in 29 items, tests/worn-models-audit.ts) are the only tolerated finding.
 * Needs the scratch JS5 port (skipped when unreachable). A projected (type 2) mapping decode regression made the bows render
 * as a purple blob before bec852e; the bow's mapping type is pinned below.
 */
import { afterAll, expect, test } from 'bun:test';
import { openCache } from './audio-cache.ts';
import { auditWorn } from './worn-models-audit.ts';
import { decodeModel } from '../src/scene/model.ts';
import { ActorModels } from '../src/render/actors/defs.ts';

const cache = await openCache();
const cached = cache ? test : test.skip;
afterAll(() => cache?.close());

cached('all wearable worn models are well-formed (no decode errors, bad indices, NaN vertices, missing materials)', async () => {
  const { rows, checked } = await auditWorn(cache!);
  expect(checked).toBeGreaterThan(10000);
  const real = rows.filter(r => !/degenerate projected mapping/.test(r.cause));
  expect(real).toEqual([]);
  expect(new Set(rows.map(r => r.id)).size).toBeLessThanOrEqual(40);
}, 120000);

cached('shortbow model 512 keeps six exact type-2 projected mappings with finite per-face UVs', async () => {
  const m = decodeModel((await cache!.files(7, 512)).get(0)!);
  expect(m.texMaps!.map(t => t.type)).toEqual([2, 2, 2, 2, 2, 2]);
  for (let f = 0; f < m.a.length; f++) if (m.textures![f] >= 0) for (let k = 0; k < 6; k++) expect(Number.isFinite(m.faceUv![f * 6 + k])).toBe(true);
}, 30000);

test('the wearable list is scanned once per cache and shared by every ActorModels (scene, widgets, appearance host)', async () => {
  let reads = 0;
  const fake = {
    table: async () => ({ groups: new Map([[0, { files: [0, 1, 2] }]]) }),
    files: async () => { reads++; return new Map([[0, Uint8Array.of(23, 0, 5, 0)], [1, Uint8Array.of(0)], [2, Uint8Array.of(25, 0, 6, 0)]]); },
  } as any;
  const scene = new ActorModels(fake), widgets = new ActorModels(fake);
  expect(await Promise.all([scene.wearableIndex(2), widgets.wearableIndex(0), widgets.wearableIndex(1)])).toEqual([1, 0, -1]);
  await scene.wearables();
  expect(reads).toBe(1);
});
