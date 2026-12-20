import { expect, test } from 'bun:test';
import { makeEntry } from '../src/menu/model.ts';
import { encodeEntry, type EncodeContext } from '../src/menu/packets.ts';

// Examine in 623: items are ordinary widget op 10 (IF_BUTTON10 = packet 0: i32 hash, u16a slot, u16le item); scene examines are 75 / 68 / 16.
// There is no client-side examine text: the server answers every one of these with a game message.
const ctx: EncodeContext = { ctrl: false, selfIndex: 1, source: undefined };
const enc = (p: Parameters<typeof makeEntry>[0]) => { const e = encodeEntry(makeEntry(p), ctx); return e && `${e.opcode}:${[...e.body].join(',')}`; };
const itemExamine = (iface: number, comp: number, slot: number, id: number) =>
  enc({ option: 'Examine', target: 'x', action: 1007, key: 10, q: slot, s: (iface << 16) | comp, item: id });
const expectedItem = (iface: number, comp: number, slot: number, id: number) => {
  const hash = (iface << 16) | comp;
  // i32 big endian, add16 (slot), addLe16 (item: low + 128, high)
  return `0:${[hash >>> 24, (hash >>> 16) & 255, (hash >>> 8) & 255, hash & 255, slot >> 8, ((slot & 255) + 128) & 255, ((id & 255) + 128) & 255, id >> 8].join(',')}`;
};

test('inventory Examine of rune arrows (892, slot 0 of 149:0) sends IF_BUTTON10 with the item id', () => {
  expect(itemExamine(149, 0, 0, 892)).toBe(expectedItem(149, 0, 0, 892));
  expect(itemExamine(149, 0, 0, 892)).toBe('0:0,149,0,0,0,128,252,3');
});
test('stack quantity does not change the id; noted ids are sent as shown', () => {
  expect(itemExamine(149, 0, 4, 893)).toBe(expectedItem(149, 0, 4, 893));
  expect(itemExamine(149, 0, 4, 1266)).toBe(expectedItem(149, 0, 4, 1266)); // noted ids are plain ids of the widget item
});
test('equipment (387:17), bank (762:95), shop (620:25), trade (335:48) all use op 10 with their own hash/slot/item', () => {
  for (const [i, c, s, id] of [[387, 17, 0, 1265], [762, 95, 27, 892], [620, 25, 3, 1511], [335, 48, 5, 995]] as const)
    expect(itemExamine(i, c, s, id)).toBe(expectedItem(i, c, s, id));
});
test('ground item 68, NPC 75 (transformed id) and loc 16 examine', () => {
  expect(enc({ option: 'Examine', action: 1009, key: 892, q: 3200, s: 3200 })).toBe('68:3,124');
  expect(enc({ option: 'Examine', action: 1006, key: 7, aux: 3010 })).toBe('75:11,194');
  expect(enc({ option: 'Examine', action: 1011, key: 1530, q: 1, s: 1 })).toBe('16:5,250');
});
