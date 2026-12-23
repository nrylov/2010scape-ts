/**
 * CS2 3903-3913: the Grand Exchange offer getters (ot.java -> dca.u[slot], class wi), answered from the offers the server
 * sent with packet 36. A slot with no offer reads as all zero, like the client's empty `wi`.
 */
import type { ClientHost } from '../ui/clientCommands.ts';
import type { GrandExchangeOffer } from '../game/world.ts';

const EMPTY: GrandExchangeOffer = { state: 0, item: 0, price: 0, quantity: 0, completed: 0, coins: 0 };
const bit = (v: boolean) => [v ? 1 : 0];
const GETTERS: Readonly<Record<number, (o: GrandExchangeOffer) => number[]>> = {
  3903: o => bit((o.state & 8) !== 0), // selling
  3904: o => [o.item], 3905: o => [o.price], 3906: o => [o.quantity], 3907: o => [o.completed], 3908: o => [o.coins],
  3910: o => bit((o.state & 7) === 0), 3911: o => bit((o.state & 7) === 2), 3912: o => bit((o.state & 7) === 5), 3913: o => bit((o.state & 7) === 1),
};

export function exchangeHost(offers: () => ReadonlyMap<number, GrandExchangeOffer>, fallback: ClientHost = {}): ClientHost {
  return {
    ...fallback,
    query(op, args) {
      const get = GETTERS[op];
      return get ? get(offers().get(Number(args[0])) ?? EMPTY) : fallback.query?.(op, args);
    },
  };
}
