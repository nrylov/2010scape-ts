/**
 * Player appearance: item definition opcodes the 623 client decodes (oba: op 96 one byte, op 42 a byte list), the wearable
 * appearance index (client cv.b: op 23 / op 25 present, lend templates follow their source) which must match the server's list,
 * a failing worn part dropping only itself, and sequence hand overrides (wt op 6 / op 7 -> appearance slots 5 / 3, client jaa.a).
 * Cache-backed tests need the scratch 623 server's JS5 port (tests/audio-cache.ts) and skip when it is unreachable.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { ActorModels, applySequenceHands, parseAppearance, parseItem } from '../src/render/actors/defs.ts';
import { decodeSeq } from '../src/render/actors/anim.ts';
import { openCache } from './audio-cache.ts';
import { appearanceBlock } from './appearance-helpers.ts';

const cache = await openCache();
const cached = cache ? test : test.skip;
afterAll(() => cache?.close());

describe('item definitions', () => {
  test('opcode 96 (one byte) and opcode 42 (count + bytes) decode as the client does', () => {
    // op 96 = 5, op 42 = [1, 2, 3], op 23 male model 1000, op 25 female model 1001, end
    const it = parseItem(Uint8Array.of(96, 5, 42, 3, 1, 2, 3, 23, 0x03, 0xe8, 25, 0x03, 0xe9, 0));
    expect(it.maleModels).toEqual([1000]);
    expect(it.femaleModels).toEqual([1001]);
    expect(it.primaryWear).toBe(true);
  });
  test('only op 23 / op 25 make an item wearable (secondary models alone do not)', () => {
    expect(parseItem(Uint8Array.of(24, 0x03, 0xe8, 0)).primaryWear).toBe(false);
    expect(parseItem(Uint8Array.of(23, 0xff, 0xff, 0)).primaryWear).toBe(true); // 65535 still counts (oba.j >= 0)
  });
});

describe('sequence hand overrides', () => {
  test('wt op 6 / op 7 decode into leftHand / rightHand', () => {
    const s = decodeSeq(1, Uint8Array.of(6, 0xff, 0xff, 7, 0x04, 0xfd, 0));
    expect(s.leftHand).toBe(0xffff);
    expect(s.rightHand).toBe(1277);
    expect(decodeSeq(2, Uint8Array.of(0)).leftHand).toBe(-1);
  });
  test('65535 empties the shield / weapon slot; an item id replaces it; -1 keeps it', () => {
    const p = parseAppearance(appearanceBlock([null, null, null, 0x8000 + 315, 0x100 + 18, 0x8000 + 400, null, null, null, null, null, null], 1426));
    applySequenceHands(p, { left: 0xffff, right: -1 });
    expect(p.slots[5]).toBe(0); expect(p.slots[3]).toBe(0x8000 + 315); expect(p.wearableIndices![3]).toBe(315);
    applySequenceHands(p, { left: -1, right: 1277 });
    expect(p.slots[3]).toBe(0x8000 + 1277); expect(p.wearableIndices![3]).toBe(-1); // item id, not a wearable index
  });
  cached('emotes (bow 858, dance 866, cry 860) hide both hands; Korasi special 14788 and slash 12029 do not', async () => {
    for (const id of [858, 866, 860]) { const s = decodeSeq(id, (await cache!.files(20, id >>> 7)).get(id & 127)!); expect([s.leftHand, s.rightHand]).toEqual([0xffff, 0xffff]); }
    for (const id of [14788, 12029]) { const s = decodeSeq(id, (await cache!.files(20, id >>> 7)).get(id & 127)!); expect([s.leftHand, s.rightHand]).toEqual([-1, -1]); }
  });
});

describe('wearable appearance index', () => {
  cached('every item definition decodes and the wearable list matches the server (Korasi 19780 -> 5010, fire cape 6570 -> 1341)', async () => {
    const models = new ActorModels(cache as any);
    const table = await (cache as any).table(19);
    let failures = 0;
    for (const [g, e] of table.groups as Map<number, { files: number[] }>) { const files = await cache!.files(19, g); for (const f of e.files) { const d = files.get(f); if (d) try { parseItem(d); } catch { failures++; } } }
    expect(failures).toBe(0);
    const ids: number[] = await (models as any).loadWearableIds();
    expect(ids.length).toBe(5025);
    expect(ids.indexOf(19780)).toBe(5010);
    expect(ids.indexOf(6570)).toBe(1341);
    expect(ids.indexOf(1277)).toBe(315);
  }, 300_000);
  cached('a Korasi appearance builds the sword model (was: RangeError, the whole player dropped)', async () => {
    const models = new ActorModels(cache as any);
    const torso = await models.player(appearanceBlock([null, null, null, null, 0x100 + 18, null, null, null, null, null, null, null], 1582));
    const p = await models.player(appearanceBlock([null, null, null, 0x8000 + 5010, 0x100 + 18, null, null, null, null, null, null, null], 1582));
    expect(p.renderAnim).toBe(1582);
    expect(p.mesh.a.length).toBe(torso.mesh.a.length + 122); // sword model 57780: 122 faces
  }, 300_000);
  cached('fire cape appearance includes the cape (model 9638, textured with texture 40)', async () => {
    const models = new ActorModels(cache as any);
    const p = await models.player(appearanceBlock([null, 0x8000 + 1341, null, 0x8000 + 315, 0x100 + 18, null, null, null, null, null, null, null], 1381));
    expect([...p.mesh.textures!].filter(t => t === 40).length).toBeGreaterThan(0);
  }, 300_000);
});

describe('worn part failures', () => {
  test('one unresolvable worn item drops only its own part', async () => {
    // kit 0 uses model 1 (one triangle); worn item 5 references model 9, which does not exist
    const files = (a: number, g: number) => {
      const m = new Map<number, Uint8Array>();
      if (a === 2 && g === 3) m.set(0, Uint8Array.of(2, 1, 0, 1, 0));
      if (a === 19 && g === 0) m.set(5, Uint8Array.of(23, 0, 9, 0));
      return Promise.resolve(m);
    };
    const models = new ActorModels({ files } as any);
    const tri = { x: Int32Array.of(0, 10, 0), y: Int32Array.of(0, 0, 10), z: Int32Array.of(0, 0, 0), a: Int32Array.of(0), b: Int32Array.of(1), c: Int32Array.of(2), colors: Uint16Array.of(100) };
    (models as any).model = (id: number) => id === 1 ? Promise.resolve(tri) : Promise.reject(new Error(`Model ${id} has no file 0`));
    const p = await models.player(appearanceBlock([null, null, null, null, 0x100 + 0, null, null, null, null, null, null, null], 1426), [null, null, null, { id: 5, amount: 1 }]);
    expect(p.mesh.a.length).toBe(1);
  });
});
