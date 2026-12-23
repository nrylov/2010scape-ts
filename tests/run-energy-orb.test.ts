/** Run energy (7) and weight (14) are the original's misc transmit (client ku.g): the orb (750) and settings texts are only
 * refreshed by onMiscTransmit (CS2 2422) hooks, so the native runtime must take both packets. */
import { afterAll, describe, expect, test } from 'bun:test';
import { openCache } from './audio-cache.ts';
import { NativeInterfaces } from '../src/ui/runtime.ts';
import type { InterfaceGameQueries } from '../src/ui/queries.ts';
import { ServerOp } from '../src/ui/protocol.ts';

const cache = await openCache(); const cached = cache ? test : test.skip; afterAll(() => cache?.close());
let energy = 100;
const game = { cycle: () => 0, level: () => 1, baseLevel: () => 1, experience: () => 0, members: () => true, inventory: () => [],
  position: () => ({ x: 3200, y: 3200, plane: 0 }), rights: () => 0, worldId: () => 1, runEnergy: () => energy, weight: () => 0,
  displayMode: () => 1, restrictedApplet: () => false, worldFlags: () => 0, accountCredit: () => 0, messageType: () => 0 } as InterfaceGameQueries;

describe('run energy orb', () => {
  test('the native runtime takes the run energy and weight packets', () => {
    const ui = new NativeInterfaces({ files: async () => new Map() }, { game, female: () => false });
    expect([ui.handles(ServerOp.RunEnergy), ui.handles(ServerOp.Weight)]).toEqual([true, true]);
    ui.close();
  });
  cached('the orb text follows the energy after it has been drawn', async () => {
    const errors: unknown[] = [];
    const ui = new NativeInterfaces(cache!, { game, female: () => false, onError: e => errors.push(e) });
    const texts = () => ui.state.all().filter(w => w.id >>> 16 === 750).map(w => w.text).filter(Boolean);
    await ui.openTopInline(750); await ui.tick(); await ui.tick();
    expect(texts()).toContain('100');
    for (const value of [63, 0, 42]) {
      energy = value; await ui.packet(ServerOp.RunEnergy, Uint8Array.of(value)); await ui.tick();
      expect(texts()).toContain(String(value));
    }
    expect(errors).toEqual([]);
    ui.close();
  }, 120_000);
});
