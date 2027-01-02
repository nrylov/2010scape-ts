import { expect, test } from 'bun:test';
import { MenuDefs } from '../src/menu/defs.ts';
import { isInteractive, type LocType } from '../src/scene/defs.ts';

// Royal Trouble rope rock: parent 15252 is interactive, its optionless child 15217 is not; the client picks by the parent.
test('placedLoc keeps the parent pickability of a multiloc', async () => {
  const base = { interactType: -1, types: null, actions: [null, null, null, null, null], transformVarbit: -1, transformVarp: -1, transforms: null };
  const types: Record<number, unknown> = { 1: { ...base, interactType: 1, transforms: [2, -1], transformVarp: 0 }, 2: base };
  const defs = new MenuDefs({ files: async () => new Map() }, () => ({ locType: async id => types[id] as LocType }), () => 0);
  defs.placedLoc(1); defs.loc(1); await Bun.sleep(1); defs.loc(1); await Bun.sleep(1);
  expect(isInteractive(defs.placedLoc(1)!)).toBe(true);
  expect(isInteractive(defs.loc(1)!)).toBe(false);
});
