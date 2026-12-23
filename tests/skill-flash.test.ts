/** Stats tab level-up flash (CS2 968/969/970) against the real cache: opening the guide clears the skill's flash varbit, which must
 * leave every icon opaque whatever phase of the flash it was in. */
import { afterAll, describe, expect, test } from 'bun:test';
import { openCache } from './audio-cache.ts';
import { NativeInterfaces } from '../src/ui/runtime.ts';
import type { InterfaceGameQueries } from '../src/ui/queries.ts';
import type { WidgetInstance } from '../src/ui/state.ts';

/** CS970 order: varbits 4732..4755 (Attack .. Summoning), then 7756 (Dungeoneering). */
const FLASH_VARBITS = [...Array.from({ length: 24 }, (_, i) => 4732 + i), 7756];
const cache = await openCache(); const cached = cache ? test : test.skip; afterAll(() => cache?.close());

describe('stats tab level-up flash', () => {
  cached('every skill icon is restored when its flash is cleared, in each phase of the cycle', async () => {
    let clock = 0;
    const game = { cycle: () => clock, level: () => 1, baseLevel: () => 1, experience: () => 0, members: () => true,
      inventory: () => [], position: () => ({ x: 3200, y: 3200, plane: 0 }), rights: () => 0, worldId: () => 1, runEnergy: () => 100, weight: () => 0,
      displayMode: () => 1, restrictedApplet: () => false, worldFlags: () => 0, accountCredit: () => 0, messageType: () => 0 } as InterfaceGameQueries;
    const errors: unknown[] = [];
    const ui = new NativeInterfaces(cache!, { game, female: () => false, onError: e => errors.push(e) });
    const flag = (id: number, value: number) => (ui as unknown as { varbit(id: number, v: number): Promise<void> }).varbit(id, value);
    const tick = async (at: number) => { clock = at; await ui.tick(); };
    await ui.openTopInline(320); await tick(0); await tick(1);
    const icons = ui.state.all().filter(w => w.listeners.get(1407)?.[0] === 968);
    expect(icons.length).toBe(25);
    const flashing = () => icons.filter(w => (w.listeners.get(1408)?.[0] ?? -1) === 969);
    const seen = new Set<WidgetInstance>();
    for (const varbit of FLASH_VARBITS) {
      // the four phases of clientclock % 32 (969: opaque, 85, 255 = invisible, 85); the flag clears on the next cycle of each
      for (const phase of [0, 8, 16, 24]) {
        await flag(varbit, 1); await tick(phase); await tick(phase);
        expect(flashing().length).toBe(1);
        const icon = flashing()[0]; seen.add(icon);
        expect(icon.transparency).toBe([0, 85, 255, 85][phase / 8]);
        await flag(varbit, 0); await tick(phase + 1); await tick(phase + 2);
        expect({ varbit, phase, transparency: icon.transparency, timer: flashing().length }).toEqual({ varbit, phase, transparency: 0, timer: 0 });
      }
    }
    expect(seen.size).toBe(25);
    expect(errors).toEqual([]);
    ui.close();
  }, 120_000);
});
