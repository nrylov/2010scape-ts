import { describe, expect, test } from 'bun:test';
import { ClientCommands } from '../src/ui/clientCommands.ts';
import { PRESET_FIELDS } from '../src/ui/graphicsPresets.ts';
import { graphicsOverrides, frameCapFor } from '../src/render/options.ts';
import { QUALITY_PRESETS } from '../src/render/index.ts';
import type { ScriptStacks } from '../src/ui/vm.ts';

function stack(ints: number[] = []) {
  const s: ScriptStacks = { popInt() { return ints.pop()!; }, pushInt(v) { ints.push(v | 0); }, popString() { return ''; }, pushString() {} };
  return { s, ints };
}
const run = async (c: ClientCommands, op: number, ...args: number[]) => { const st = stack([...args]); const ok = await c.execute(op, false, st.s); return { ok, out: st.ints }; };

describe('graphics option rows -> renderer settings (src/render/options.ts)', () => {
  const get = (m: Record<number, number>) => (g: number) => m[g];
  test('every row maps to its renderer field, unset rows leave the preset alone', () => {
    expect(graphicsOverrides(get({}), QUALITY_PRESETS.high)).toEqual({});
    expect(graphicsOverrides(get({ 6115: 0, 6114: 0, 6112: 0, 6111: 0, 6116: 0 }), QUALITY_PRESETS.high)).toEqual({ fog: false, water: false, lighting: 'baked', shadows: false, msaa: 0 });
    expect(graphicsOverrides(get({ 6115: 1, 6114: 1, 6112: 1, 6111: 1, 6116: 1 }), QUALITY_PRESETS.high)).toEqual({ fog: true, water: true, lighting: 'environment', shadows: true, msaa: 2 });
    expect(graphicsOverrides(get({ 6111: 2, 6116: 2 }), QUALITY_PRESETS.high)).toEqual({ shadows: true, msaa: 4 });
  });
  test('out-of-range values are ignored and anti-aliasing never exceeds the preset (lean profile ceiling)', () => {
    expect(graphicsOverrides(get({ 6115: 7, 6111: 3, 6116: 5 }), QUALITY_PRESETS.high)).toEqual({});
    expect(graphicsOverrides(get({ 6116: 2 }), { ...QUALITY_PRESETS.high, msaa: 2 })).toEqual({ msaa: 2 });
  });
  test('CPU usage caps the render rate: very low 20, low 30, normal 60, high/maximum unlimited', () => {
    expect([0, 1, 2, 3, 4, undefined].map(frameCapFor)).toEqual([20, 30, 60, 0, 0, 0]);
  });
});

describe('preference commands added for the settings audit (ot.java 6023-6036 / 6121-6139)', () => {
  test('custom cursors 6027/6127, particles 6023/6123, idle animations 6029/6129 (and 6007/6107) and 6036/6139 round-trip', async () => {
    const c = new ClientCommands(), seen: [number, number][] = [];
    c.onPreference = (k, v) => seen.push([k, v]);
    await run(c, 6027, 1); expect((await run(c, 6127)).out).toEqual([1]);
    await run(c, 6027, 7); expect((await run(c, 6127)).out).toEqual([0]); // clamp: not 0/1 -> 0
    expect((await run(c, 6123)).out).toEqual([2]);                       // constructor default: high particles
    expect((await run(c, 6023, 1)).out).toEqual([1]); expect((await run(c, 6123)).out).toEqual([1]);
    await run(c, 6029, 2); expect((await run(c, 6129)).out).toEqual([2]); expect((await run(c, 6107)).out).toEqual([2]);
    await run(c, 6007, 0); expect((await run(c, 6129)).out).toEqual([0]);
    await run(c, 6029, 9); expect((await run(c, 6129)).out).toEqual([1]); // ig.c.o falls back to the constructor's 1
    await run(c, 6036, 1); expect((await run(c, 6139)).out).toEqual([1]);
    expect(seen.map(s => s[0])).toContain(6127); expect(seen.map(s => s[0])).toContain(6123);
  });
  test('capability queries: anti-aliasing and shadows are available; cursors only when the host shows them', async () => {
    const c = new ClientCommands();
    expect((await run(c, 6121)).out).toEqual([1]); expect((await run(c, 6126)).out).toEqual([1]);
    expect((await run(c, 6133)).out).toEqual([0]); c.customCursors = true; expect((await run(c, 6133)).out).toEqual([1]);
  });
  test('presets 7001-7004 assign the original bundle through the setters (persisted per field) and set the slot read by 7007', async () => {
    const c = new ClientCommands(), seen = new Map<number, number>();
    c.onPreference = (k, v) => seen.set(k, v); c.presetCpuUsage = 4;
    for (const [op, level] of [[7004, 1], [7003, 2], [7002, 3], [7001, 4]] as const) {
      await run(c, op); expect((await run(c, 7007)).out).toEqual([level]);
      for (const [getter, values] of PRESET_FIELDS) expect([getter, (await run(c, getter)).out[0]]).toEqual([getter, values[level - 1]]);
      expect((await run(c, 6135)).out).toEqual([4]);
    }
    expect(seen.get(6115)).toBe(1); expect(seen.get(6114)).toBe(1); expect(seen.get(6116)).toBe(2);
  });
});
