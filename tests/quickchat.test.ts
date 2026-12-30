import { describe, expect, test } from 'bun:test';
import { Writer } from '../src/game/shared/binary';
import { ClientOp } from '../src/game/shared/protocol';
import { QuickChat } from '../src/social/quickchat';
import { HostCommands } from '../src/ui/hostCommands';

const w = () => new Writer();
/** A tiny archive 24: one menu and two phrases; enum 5 (archive 17) with string values; no items. */
const menu = w().u8(1).text('Skills').u8(2).u8(1).u16(1).u8(83).u8(3).u8(1).u16(2).u8(65).u8(0).finish();
const level = w().u8(1).text('My level is <.').u8(3).u8(1).u16(4).u16(16).u8(0).finish();
const pick = w().u8(1).text('I like <, me.').u8(3).u8(1).u16(0).u16(5).u8(0).finish();
const enumeration = w().u8(1).u8(105).u8(2).u8(115).u8(5).u16(2).i32(7).text('Goblins').i32(8).text('Cows').u8(0).finish();
const cache = {
    async files(archive: number, group: number) {
        if (archive === 24) return new Map(group === 0 ? [[0, menu]] : [[1, level], [2, pick]]);
        if (archive === 25) return new Map<number, Uint8Array>();
        if (archive === 17) return new Map([[5, enumeration]]);
        throw new Error(`unexpected ${archive}`);
    },
};
function vm(q: QuickChat) {
    const ints: number[] = [], strings: string[] = [];
    const stacks = { popInt: () => ints.pop()!, pushInt: (v: number) => void ints.push(v), popString: () => strings.pop() ?? null, pushString: (v: string | null) => void strings.push(v ?? '') };
    return { ints, strings, run: (op: number, ...args: number[]) => { ints.push(...args); return q.execute(op, stacks); } };
}

describe('quick chat', () => {
    test('menu and phrase queries used by the scripts', async () => {
        const { ints, strings, run } = vm(new QuickChat(cache));
        await run(5050, 0); expect(strings.pop()).toBe('Skills');
        await run(5051, 0); await run(5053, 0); expect(ints.splice(0)).toEqual([1, 1]);
        await run(5054, 0, 0); await run(5062, 0, 0); await run(5065, 0, 65); await run(5064, 0, 65);
        expect(ints.splice(0)).toEqual([2, 83, 2, -1]);
        await run(5055, 1); expect(strings.pop()).toBe('My level is ....');
        await run(5066, 2); await run(5067, 2, 0); await run(5070, 2, 0, 0); expect(ints.splice(0)).toEqual([1, 0, 5]);
        strings.push('like'); await run(5071, 0); await run(5072); await run(5072); expect(ints.splice(0)).toEqual([1, 2, -1]);
    });
    test('values are sent with their client widths and incoming values rendered', async () => {
        const q = new QuickChat(cache), sent: [number, number[]][] = [];
        q.send = (op, body) => sent.push([op, [...body]]);
        const { strings, run } = vm(q);
        await run(5058, 2); await run(5068, 0, 7); await run(5059); await run(5061);
        strings.push('Friend'); await run(5060);
        await run(5058, 1); await run(5059);
        expect(sent).toEqual([
            [ClientOp.QuickChat, [0, 0, 2, 0, 7]], [ClientOp.QuickChat, [1, 0, 2, 0, 7]],
            [ClientOp.PrivateQuickChat, [...w().text('Friend').u16(2).u16(7).finish()]], [ClientOp.QuickChat, [0, 0, 1, 0]],
        ]);
        expect(await q.render(2, Uint8Array.of(0, 8))).toBe('I like Cows, me.');
        expect(await q.render(1, Uint8Array.of(99))).toBe('My level is 99.');
    });
});

test('CS2 5002 sends the report-abuse packet (name, rule - 1, mute, extra)', async () => {
  const commands = new HostCommands({} as never, () => ({}) as never);
  const sent: [number, number[]][] = [];
  commands.send = (op, body) => sent.push([op, [...body]]);
  const strings = ['Bo', ''], ints = [4, 1];
  await commands.execute(5002, false, { popString: () => strings.pop()!, popInt: () => ints.pop()!, pushInt: () => {}, pushString: () => {} });
  expect(sent).toEqual([[14, [66, 111, 0, 3, 1, 0]]]);
});
