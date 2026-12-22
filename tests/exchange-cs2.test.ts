import { describe, expect, test } from 'bun:test';
import { ClientCommands } from '../src/ui/clientCommands.ts';
import { exchangeHost } from '../src/interaction/exchange.ts';

describe('Grand Exchange offer getters (ot.java 3903-3913)', () => {
  test('return the packet 36 fields; an empty slot reads as zero', async () => {
    const offers = new Map([[2, { state: 10, item: 4151, price: 100, quantity: 5, completed: 3, coins: 300 }]]);
    const c = new ClientCommands(); c.host = exchangeHost(() => offers, c.host);
    const get = async (op: number, slot: number) => {
      const ints = [slot];
      await c.execute(op, false, { popInt: () => ints.pop()!, pushInt: v => ints.push(v), popString: () => '', pushString: () => {} });
      return ints[0];
    };
    const all = [3903, 3904, 3905, 3906, 3907, 3908, 3910, 3911, 3912, 3913];
    expect(await Promise.all(all.map(op => get(op, 2)))).toEqual([1, 4151, 100, 5, 3, 300, 0, 1, 0, 0]);
    expect(await Promise.all(all.map(op => get(op, 0)))).toEqual([0, 0, 0, 0, 0, 0, 1, 0, 0, 0]);
  });
});
