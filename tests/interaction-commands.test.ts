import { describe, expect, test } from 'bun:test';
import { InteractionCommands, parseAmount } from '../src/interaction/commands.ts';
import { ItemSearch } from '../src/interaction/itemSearch.ts';
import { Rs623Outgoing } from '../src/ui/outgoing.ts';
import type { ScriptStacks } from '../src/ui/vm.ts';

const enc = new TextEncoder();
/** Minimal item definition: opcode 2 name, optional 11 stackable / 65 exchangeable / 98 note template / 115 team. */
function item(name: string, extra: number[] = []) { return Uint8Array.of(2, ...enc.encode(name), 0, ...extra, 0); }
const cache = (groups: Record<number, Record<number, Uint8Array>>) => ({ files: async (a: number, g: number) => new Map(Object.entries(a === 19 ? groups[g] ?? {} : {}).map(([k, v]) => [Number(k), v])) });
const stack = (ints: number[] = [], strings: (string | null)[] = []) => {
  const s: ScriptStacks = { popInt: () => ints.pop()!, pushInt: v => { ints.push(v); }, popString: () => strings.pop() ?? null, pushString: v => { strings.push(v); } };
  return { s, ints, strings };
};
function rig() {
  const sent: { op: number; body: number[] }[] = [];
  const out = new Rs623Outgoing((op, body) => sent.push({ op, body: [...body] }));
  const closed: number[] = [];
  const types = new Map<number, number>([[0x2f0000d, 0], [0x2f00009, 1], [0x2f00005, 0]]);
  const runtime: any = { state: { attachmentTypes: types }, closeSubInline: async (parent: number) => { closed.push(parent); types.delete(parent); }, openSubInline: async () => {} };
  const cmds = new InteractionCommands(out, () => runtime, cache({ 0: { 0: item('Nothing') } }) as any);
  return { sent, cmds, closed };
}

describe('text-entry and close commands (ot.java 3103-3112)', () => {
  test('parseAmount matches Integer.parseInt radix 10 with 0 for anything else', () => {
    expect([parseAmount('10'), parseAmount('-5'), parseAmount('+7'), parseAmount(''), parseAmount('4k'), parseAmount('2147483647'), parseAmount('2147483648'), parseAmount('1 0')]).toEqual([10, -5, 7, 0, 0, 2147483647, 0, 0]);
  });
  test('3104 sends packet 3 with a big-endian i32', async () => {
    const r = rig(); await r.cmds.execute(3104, false, stack([], ['1234']).s);
    expect(r.sent).toEqual([{ op: 3, body: [0, 0, 4, 210] }]);
  });
  test('3105 / 3106 send var-byte strings (packets 40 and 82) with a NUL terminator', async () => {
    const r = rig(); await r.cmds.execute(3105, false, stack([], ['Zezima']).s); await r.cmds.execute(3106, false, stack([], ['hi']).s);
    expect(r.sent).toEqual([{ op: 40, body: [...enc.encode('Zezima'), 0] }, { op: 82, body: [104, 105, 0] }]);
  });
  test('3110 sends packet 1 with a big-endian u16 item id', async () => {
    const r = rig(); await r.cmds.execute(3110, false, stack([1511]).s);
    expect(r.sent).toEqual([{ op: 1, body: [5, 231] }]);
  });
  test('3103 sends CloseInterface (42) and closes only modal (type 0) attachments inline', async () => {
    const r = rig(); await r.cmds.execute(3103, false, stack().s);
    expect(r.sent).toEqual([{ op: 42, body: [] }]);
    expect(r.closed.sort()).toEqual([0x2f00005, 0x2f0000d]);
  });
  test('key reports are framed as (code, u16 delay) pairs in packet 19', () => {
    const sent: number[][] = []; const out = new Rs623Outgoing((op, body) => sent.push([op, ...body]));
    out.keys([{ code: 83, delay: 0 }, { code: 16, delay: 300 }]);
    expect(sent).toEqual([[19, 83, 0, 0, 16, 1, 44]]);
  });
  test('unrelated opcodes are not consumed', async () => { const r = rig(); expect(await r.cmds.execute(4200, false, stack().s)).toBe(false); });
});

describe('item search (CS2 4210/4211, client fr.a)', () => {
  const groups = { 0: { 0: item('Coins'), 1: item('Bronze axe', [65]), 2: item('Iron axe'), 3: item('Axe handle', [98, 0, 5]), 4: item('Team cape axe', [115, 3]), 5: item('Battleaxe', [65]) } };
  test('substring match, lower-case, sorted by name, notes/teams excluded; 4211 walks then -1', async () => {
    const s = new ItemSearch(cache(groups) as any);
    expect(await s.run('AXE', false)).toBe(3);
    expect([s.next(), s.next(), s.next(), s.next()]).toEqual([5, 1, 2, -1]); // battleaxe < bronze axe < iron axe
  });
  test('exchangeable-only flag filters on opcode 65', async () => {
    const s = new ItemSearch(cache(groups) as any);
    expect(await s.run('axe', true)).toBe(2);
    expect([s.next(), s.next()]).toEqual([5, 1]);
  });
  test('250 or more hits answer -1 and no list', async () => {
    const many: Record<number, Uint8Array> = {}; for (let i = 0; i < 256; i++) many[i] = item('Rune thing ' + i);
    const s = new ItemSearch(cache({ 0: many, 1: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i, item('Rune extra ' + i)])) }) as any);
    expect(await s.run('rune', false)).toBe(-1); expect(s.next()).toBe(-1);
  });
});
