/* Character design preview (CS2 403 / 404 / 410 / 411 edit the local appearance) and female identity kits above 255. */
import { afterAll, describe, expect, test } from 'bun:test';
import { appearanceHost, editAppearance } from '../src/ui/appearanceHost.ts';
import { ActorModels, parseAppearance } from '../src/render/actors/defs.ts';
import { openCache } from './audio-cache.ts';
import { appearanceBlock } from './appearance-helpers.ts';

const cache = await openCache();
const cached = cache ? test : test.skip;
afterAll(() => cache?.close());

const base = () => appearanceBlock([null, null, null, null, 0x100 + 18, null, 0x100 + 26, 0x100 + 36, 0x100 + 3, null, null, null], 1426);
const parsed = (b: Uint8Array | undefined) => parseAppearance(b!);

describe('appearance edits', () => {
  test('410 gender, 404 colour and 403 kits land in the wire block', () => {
    expect(parsed(editAppearance(base(), { female: true })).gender).toBe(1);
    expect(parsed(editAppearance(base(), { colour: [4, 7] })).colours).toEqual([0, 0, 0, 0, 7]);
    expect(parsed(editAppearance(base(), { kit: [0, 5] })).slots[8]).toBe(0x105); // male hair
    const female = parsed(editAppearance(base(), { kit: [9, 583] })); // female torso, a kit id above 255
    expect(female.slots[4]).toBe(0x100 + 583);
    expect(female.renderAnim).toBe(1426);
    expect(editAppearance(base(), { kit: [2, -1] })).toBeUndefined();
  });
  test('411 writes the item as its appearance index, in script order', async () => {
    const player = { appearance: base() as Uint8Array };
    let release!: (n: number) => void, changes = 0;
    const host = appearanceHost(player, () => new Promise<number>(r => { release = r; }), () => changes++);
    host.request!(411, [3, 19713]);
    host.request!(411, [3, -1]); // must apply after the pending item
    host.request!(410, [1]);
    await Bun.sleep(0);
    release(42);
    await Bun.sleep(0);
    expect(changes).toBe(3);
    expect(parsed(player.appearance).slots[3]).toBe(0);
    expect(parsed(player.appearance).gender).toBe(1);
    host.request!(404, [0, 2]); // nothing pending: applied at once
    expect(parsed(player.appearance).colours[0]).toBe(2);
  });
  cached('a kit above 255 is part of the body', async () => {
    const models = new ActorModels(cache as any);
    const without = await models.player(appearanceBlock([null, null, null, null, 0x100 + 18, null, null, null, null, null, null, null], 1426));
    const with583 = await models.player(appearanceBlock([null, null, null, null, 0x100 + 18, null, 0x100 + 583, null, null, null, null, null], 1426));
    expect(with583.mesh.a.length).toBeGreaterThan(without.mesh.a.length);
  }, 120_000);
});
