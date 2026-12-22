import { describe, expect, test } from 'bun:test';
import { ClientCommands, CLIENT_SPECS, SOCIAL_OPS, AUDIO_ARGS, clientCoverage } from '../src/ui/clientCommands.ts';
import { executeMath } from '../src/ui/math.ts';
import { executeStrings } from '../src/ui/strings.ts';
import type { ScriptStacks } from '../src/ui/vm.ts';

/** Same push semantics as the VM stacks (Java int wrap). */
function stack(ints: number[] = [], strings: (string | null)[] = []) {
  const s: ScriptStacks = {
    popInt() { if (!ints.length) throw new Error('underflow'); return ints.pop()!; },
    pushInt(v) { ints.push(v | 0); },
    popString() { if (!strings.length) throw new Error('underflow'); return strings.pop()!; },
    pushString(v) { strings.push(v); },
  };
  return { s, ints, strings };
}
const quiet = async <T>(f: () => Promise<T>): Promise<T> => { const w = console.debug; console.debug = () => {}; try { return await f(); } finally { console.debug = w; } };

describe('ClientCommands (ot.java 3336)', () => {
  test('3336 packs a + (b << 14) + (c << 28) + d with Java int wrap', async () => {
    const c = new ClientCommands();
    let st = stack([3222, 3218 /* b */, 0, 0]);
    // pushed order a,b,c,d
    st = stack([1, 2, 3, 4]); await c.execute(3336, false, st.s);
    expect(st.ints).toEqual([1 + (2 << 14) + (3 << 28) + 4 | 0]);
    st = stack([2147483647, 1, 0, 1]); await c.execute(3336, false, st.s);
    expect(st.ints).toEqual([((2147483647 + (1 << 14)) | 0) + 1 | 0]);
    st = stack([0, 0, 15, 0]); await c.execute(3336, false, st.s);
    expect(st.ints).toEqual([15 << 28]); // overflows into the sign bit
  });
});

describe('preferences (ot.java 6001-6039 / 6101-6143)', () => {
  test('setters clamp exactly like the client and getters read them back', async () => {
    const c = new ClientCommands(), seen: [number, number][] = [];
    c.host.preference = (op, v) => seen.push([op, v]);
    const set = async (op: number, v: number) => c.execute(op, false, stack([v]).s);
    const get = async (op: number) => { const st = stack(); await c.execute(op, false, st.s); return st.ints[0]; };
    await set(6001, 0); expect(await get(6101)).toBe(1);   // brightness 1..4
    await set(6001, 9); expect(await get(6101)).toBe(4);
    await set(6016, 7); expect(await get(6116)).toBe(0);   // out of 0..2 -> 0
    await set(6016, 2); expect(await get(6116)).toBe(2);
    await set(6032, 9); expect(await get(6132)).toBe(2);   // out of 0..5 -> 2
    await set(6033, 5); expect(await get(6135)).toBe(2);   // out of 0..4 -> 2
    await set(6038, 999); expect(await get(6143)).toBe(255);
    await set(6038, -5); expect(await get(6143)).toBe(0);
    await set(6002, 1); expect(await get(6102)).toBe(1);
    await set(6002, 5); expect(await get(6102)).toBe(0);   // == 1 only
    await set(6030, 7); expect(await get(6130)).toBe(1);   // != 0
    expect(seen[0]).toEqual([6001, 1]);
  });
  test('6023 pushes 1 and 6131 reports the host renderer', async () => {
    const c = new ClientCommands(); c.host.graphicsMode = () => 0;
    let st = stack([1]); await c.execute(6023, false, st.s); expect(st.ints).toEqual([1]);
    st = stack(); await c.execute(6131, false, st.s); expect(st.ints).toEqual([0]);
    st = stack(); await c.execute(7008, false, st.s); expect(st.ints).toEqual([4]); // W14: presets 1-4 stay available in the safe renderer (no wda.q < 96 limit here)
    c.host.graphicsMode = () => 1;
    st = stack(); await c.execute(7008, false, st.s); expect(st.ints).toEqual([4]);
  });
});

describe('audio play requests (ot.java 3200-3209)', () => {
  test('each opcode pops exactly the original argument count', async () => {
    for (const [op, n] of AUDIO_ARGS) {
      const st = stack(Array.from({ length: n + 1 }, (_, i) => i + 10));
      await quiet(() => new ClientCommands().execute(op, false, st.s));
      expect(st.ints.length).toBe(1);
    }
  });
  test('host receives the arguments in push order', async () => {
    const c = new ClientCommands(); let got: unknown;
    c.host.request = (op, args) => { got = [op, args]; return true; };
    await c.execute(3203, false, stack([1, 2, 3, 4]).s);
    expect(got).toEqual([3203, [1, 2, 3, 4]]);
    expect(c.unsupported.size).toBe(0);
  });
});

describe('seam commands keep the exact stack effect and are counted', () => {
  test('query defaults, string results and counted unsupported', async () => {
    const c = new ClientCommands();
    let st = stack([5]); await quiet(() => c.execute(5206, false, st.s)); expect(st.ints).toEqual([-1]);
    st = stack([5]); await quiet(() => c.execute(5207, false, st.s)); expect(st.strings).toEqual(['']); expect(st.ints).toEqual([]);
    st = stack(); await quiet(() => c.execute(5212, false, st.s)); expect(st.ints).toEqual([-1, -1]);
    st = stack([1], ['bob']); await quiet(() => c.execute(3604, false, st.s)); expect(st.ints).toEqual([]); expect(st.strings).toEqual([]);
    expect(c.unsupported.get(5206)).toBe(1);
    expect(c.unsupported.get(3604)).toBe(1);
  });
  test('arguments reach the host in natural order and host answers win', async () => {
    const c = new ClientCommands(); const calls: unknown[] = [];
    c.host.query = (op, args) => { calls.push([op, args]); return [42]; };
    const st = stack([7, 9], ['x']);
    await c.execute(5400, false, st.s).catch(() => {});
    const st2 = stack([3, 4]); await c.execute(5215, false, st2.s);
    expect(st2.ints).toEqual([42]); expect(calls).toEqual([[5215, [3, 4]]]);
  });
  test('every spec is classified for the audit and unknown opcodes are not claimed', async () => {
    for (const op of CLIENT_SPECS.keys()) expect(clientCoverage(op)).toBe(SOCIAL_OPS.has(op) || (op >= 3903 && op <= 3913) ? 'real' : 'seam'); // social and Grand Exchange ops are answered
    expect(clientCoverage(9999)).toBeUndefined();
    expect(await new ClientCommands().execute(9999, false, stack().s)).toBe(false);
  });
});

describe('math (ot.java 4000-4018) Java int semantics', () => {
  const run = (op: number, ...args: number[]) => { const st = stack(args); executeMath(op, st.s, () => 0.5); return st.ints; };
  test('overflow wraps', () => {
    expect(run(4000, 2147483647, 1)).toEqual([-2147483648]);
    expect(run(4001, -2147483648, 1)).toEqual([2147483647]);
    expect(run(4002, 65536, 65536)).toEqual([0]);
    expect(run(4002, 123456789, 987654321)).toEqual([Math.imul(123456789, 987654321)]);
  });
  test('division truncates toward zero, remainder keeps the sign of the dividend', () => {
    expect(run(4003, -7, 2)).toEqual([-3]);
    expect(run(4011, -7, 2)).toEqual([-1]);
    expect(run(4003, -2147483648, -1)).toEqual([-2147483648]);
    expect(() => run(4003, 1, 0)).toThrow();
  });
  test('bit operations and min/max', () => {
    expect(run(4008, 0, 31)).toEqual([-2147483648]);
    expect(run(4009, -1, 0)).toEqual([-2]);
    expect(run(4010, 5, 2)).toEqual([1]);
    expect(run(4014, 12, 10)).toEqual([8]); expect(run(4015, 12, 10)).toEqual([14]);
    expect(run(4016, -3, 2)).toEqual([-3]); expect(run(4017, -3, 2)).toEqual([2]);
  });
  test('interpolation and scaled arithmetic', () => {
    expect(run(4006, 0, 100, 0, 10, 5)).toEqual([50]);  // y0,y1,x0,x1,x
    expect(run(4018, 2147483647, 2, 4)).toEqual([Number(BigInt.asIntN(32, 2147483647n * 4n / 2n))]);
    expect(run(4007, 200, 50)).toEqual([300]);
    expect(run(4012, 2, 31)).toEqual([2147483647]);       // pow saturates like (int) double
  });
  test('random uses the injected sample', () => {
    expect(run(4004, 10)).toEqual([5]); expect(run(4005, 10)).toEqual([5]);
  });
});

describe('strings (ot.java 4100-4123)', () => {
  const svc = { female: () => false };
  const run = (op: number, ints: number[], strs: string[]) => { const st = stack(ints, strs); executeStrings(op, false, st.s, svc); return st; };
  test('append number and signed number', () => {
    expect(run(4100, [-5], ['hp ']).strings).toEqual(['hp -5']);
    expect(run(4102, [5], ['x']).strings).toEqual(['x+5']);
    expect(run(4102, [-5], ['x']).strings).toEqual(['x-5']);
  });
  test('tags, escapes, indexOf, substring', () => {
    expect(run(4119, [], ['<col=ff0000>Hi</col>']).strings).toEqual(['Hi']);
    expect(run(4111, [], ['<a>']).strings).toEqual(['<lt>a<gt>']);
    expect(run(4121, [0], ['hello', 'lo']).ints).toEqual([3]);
    expect(run(4118, [1, 3], ['hello']).strings).toEqual(['el']);
    expect(() => run(4118, [3, 9], ['hello'])).toThrow();
  });
  test('character classes', () => {
    expect(run(4114, [65], []).ints).toEqual([1]); expect(run(4115, [48], []).ints).toEqual([0]); expect(run(4116, [48], []).ints).toEqual([1]);
  });
});
