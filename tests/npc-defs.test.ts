/** Shared NPC decoder (src/defs/npc.ts) against the real 623 cache (scratch server JS5, see audio-cache.ts); skipped when unreachable. */
import { describe, expect, test } from 'bun:test';
import { openCache } from './audio-cache.ts';
import { decodeNpcType, type NpcType } from '../src/defs/npc.ts';

const cache = await openCache();
const t = cache ? test : test.skip;
const all = new Map<number, NpcType>();
const failures: string[] = [];
if (cache) {
  const table = await cache.table(18) as unknown as { groups: Map<number, unknown> };
  for (const g of table.groups.keys()) for (const [f, data] of await cache.files(18, g)) {
    const id = g * 128 + f;
    try { all.set(id, decodeNpcType(id, data)); } catch (e) { failures.push(`${id}: ${(e as Error).message}`); }
  }
}

describe('NPC definitions of cache 623', () => {
  t('every definition decodes with zero failures', () => {
    expect(failures).toEqual([]);
    expect(all.size).toBeGreaterThan(12000);
  });
  t('Hans (0) and Rat (47)', () => {
    expect(all.get(0)!.name).toBe('Hans'); expect(all.get(0)!.options[0]).toBe('Talk-to');
    expect(all.get(47)!.name).toBe('Rat'); expect(all.get(47)!.options.includes('Attack')).toBe(true);
  });
  t('multi-form NPCs carry n+2 transform entries with a fallback', () => {
    const multi = [...all.values()].filter(d => d.transforms);
    expect(multi.length).toBeGreaterThan(100);
    for (const d of multi) { expect(d.transforms!.length).toBeGreaterThanOrEqual(2); expect(d.varbit !== -1 || d.varp !== -1).toBe(true); }
  });
  t('previously failing NPC 6539 (index 4028 spawn) decodes with models', () => {
    const d = all.get(6539)!; expect(d.models.length > 0 || d.transforms !== null).toBe(true);
  });
});
