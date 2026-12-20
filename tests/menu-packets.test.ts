import { expect, test } from 'bun:test';
import { CLIENT_PACKET_SIZES } from '../src/game/shared/packet-sizes.ts';
import { dispatchEntry } from '../src/menu/dispatch.ts';
import { makeEntry, type MenuEntry } from '../src/menu/model.ts';
import { encodeEntry, type EncodeContext } from '../src/menu/packets.ts';

const SRC = { hash: 0x00950001, slot: 3, item: 995 };
const ctx = (ctrl = false): EncodeContext => ({ ctrl, selfIndex: 9, source: SRC });
const ent = (action: number, p: Partial<MenuEntry> = {}) => makeEntry({ option: 'x', action, ...p });
/** `opcode:body` with the body written out as byte values (already offset by the caller where the writer adds 128). */
const enc = (e: MenuEntry, c = ctx()) => { const p = encodeEntry(e, c); return p && `${p.opcode}:${[...p.body].join(',')}`; };
const bytes = (opcode: number, ...v: number[]) => `${opcode}:${v.map(x => x & 255).join(',')}`;
const hi = (v: number) => v >> 8, lo = (v: number) => v & 255;

// Layouts: docs/parity/MENUS.md section 2. u16lea = (low + 128), high; u16a = high, (low + 128); u8c = -v; u8s = 128 - v; u8a = v + 128.
test('F81 Walk here with Ctrl: packet 39 body 01 0C 0A 0C 94', () => {
  expect(enc(ent(60, { q: 3210, s: 3220 }), ctx(true))).toBe(bytes(39, 0x01, 0x0c, 0x0a, 0x0c, 0x94));
  expect(enc(ent(60, { q: 3210, s: 3220 }))).toBe(bytes(39, 0, 0x0c, 0x0a, 0x0c, 0x94));
});
test('F79 de-prioritised codes dispatch as code - 2000', () => {
  expect(enc(ent(2021, { key: 0x0102 }))).toBe(enc(ent(21, { key: 0x0102 })));
  expect(enc(ent(21, { key: 0x0102 }))).toBe(bytes(6, 0x02, 0x01, 128)); // u16le index, u8s ctrl
});
test('F82 + examine: NPC 75 (transformed id), ground item 68, loc 16 - u16 big endian', () => {
  expect(enc(ent(1006, { key: 5, aux: 0x0123 }))).toBe(bytes(75, 0x01, 0x23));
  expect(enc(ent(1006, { key: 0x0045 }))).toBe(bytes(75, 0x00, 0x45)); // no aux: the key
  expect(enc(ent(1009, { key: 1203 }))).toBe(bytes(68, 0x04, 0xb3));
  expect(enc(ent(1011, { key: 1530 }))).toBe(bytes(16, 0x05, 0xfa));
});
test('loc ops 1-5 (id 0x1234, x 0x0a0b, y 0x0c0d)', () => {
  const id = 0x1234, x = 0x0a0b, y = 0x0c0d, l = { key: id, q: x, s: y };
  expect(enc(ent(2, l))).toBe(bytes(50, lo(id) + 128, hi(id), hi(x), lo(x) + 128, lo(y) + 128, hi(y), 0));
  expect(enc(ent(5, l))).toBe(bytes(81, 0, hi(id), lo(id) + 128, lo(y), hi(y), hi(x), lo(x) + 128));
  expect(enc(ent(10, l))).toBe(bytes(36, 128, lo(id) + 128, hi(id), lo(x), hi(x), hi(y), lo(y)));
  expect(enc(ent(13, l))).toBe(bytes(54, hi(x), lo(x) + 128, lo(id) + 128, hi(id), 128, lo(y) + 128, hi(y)));
  expect(enc(ent(1001, l), ctx(true))).toBe(bytes(38, -1, lo(id) + 128, hi(id), lo(y) + 128, hi(y), lo(x), hi(x)));
});
test('ground item ops 1-5 (id 0x1234, x 0x0a0b, y 0x0c0d)', () => {
  const id = 0x1234, x = 0x0a0b, y = 0x0c0d, g = { key: id, q: x, s: y };
  expect(enc(ent(6, g))).toBe(bytes(25, 0, hi(x), lo(x) + 128, lo(id) + 128, hi(id), lo(y), hi(y)));
  expect(enc(ent(23, g))).toBe(bytes(24, hi(id), lo(id), 0, hi(x), lo(x) + 128, lo(y), hi(y)));
  expect(enc(ent(45, g))).toBe(bytes(55, lo(y), hi(y), lo(id), hi(id), 0, lo(x), hi(x)));
  expect(enc(ent(12, g))).toBe(bytes(51, hi(id), lo(id) + 128, lo(y), hi(y), 0, lo(x), hi(x)));
  expect(enc(ent(25, g))).toBe(bytes(47, lo(y), hi(y), 0, lo(x) + 128, hi(x), lo(id) + 128, hi(id)));
});
test('NPC ops 1-5 and player ops 1-8 (index 0x0102)', () => {
  const i = 0x0102, lo_ = lo(i), h = hi(i), n = { key: i };
  expect(enc(ent(48, n))).toBe(bytes(41, 128, lo_ + 128, h));
  expect(enc(ent(21, n))).toBe(bytes(6, lo_, h, 128));
  expect(enc(ent(30, n))).toBe(bytes(80, 128, h, lo_ + 128));
  expect(enc(ent(8, n))).toBe(bytes(30, lo_ + 128, h, 128));
  expect(enc(ent(18, n))).toBe(bytes(32, h, lo_ + 128, 0));
  expect(enc(ent(15, n))).toBe(bytes(67, 0, lo_ + 128, h));
  expect(enc(ent(49, n))).toBe(bytes(28, 0, h, lo_));
  expect(enc(ent(9, n), ctx(true))).toBe(bytes(44, h, lo_, -1));
  expect(enc(ent(4, n))).toBe(bytes(63, 128, h, lo_ + 128));
  expect(enc(ent(22, n))).toBe(bytes(27, 0, lo_, h));
  expect(enc(ent(51, n))).toBe(bytes(53, 128, h, lo_ + 128));
  expect(enc(ent(46, n))).toBe(bytes(10, 128, h, lo_ + 128));
  expect(enc(ent(47, n))).toBe(bytes(64, 0, lo_ + 128, h));
  expect(enc(ent(48, n), ctx(true))).toBe(bytes(41, 127, lo_ + 128, h)); // Ctrl: u8s 1 = 127
});
test('use / cast packets (source item 995 slot 3, component 149:1)', () => {
  const hash = SRC.hash, item = SRC.item, slot = SRC.slot, idx = 0x0102;
  const hash4 = [hash >>> 24, hash >>> 16, hash >>> 8, hash]; // i32 big endian
  const inv4 = [hash >>> 16, hash >>> 24, hash, hash >>> 8]; // i32v1 / inverse32
  const le4 = [hash, hash >>> 8, hash >>> 16, hash >>> 24];
  expect(enc(ent(16, { key: idx }))).toBe(bytes(48, 0, lo(idx) + 128, hi(idx), hi(item), lo(item) + 128, lo(slot) + 128, hi(slot), ...hash4));
  expect(enc(ent(50))).toBe(bytes(48, 0, 9 + 128, 0, hi(item), lo(item) + 128, lo(slot) + 128, hi(slot), ...hash4)); // own index 9
  expect(enc(ent(20, { key: idx }))).toBe(bytes(60, 128, hi(item), lo(item) + 128, ...inv4, lo(slot) + 128, hi(slot), hi(idx), lo(idx) + 128));
  expect(enc(ent(44, { key: 0x1234, q: 0x0a0b, s: 0x0c0d }))).toBe(bytes(62, ...hash4, 0x12, 0x34, 0x0b, 0x0a, 0x0c, 0x0d, hi(item), lo(item), lo(slot) + 128, hi(slot), 0));
  expect(enc(ent(57, { q: 0x0a0b, s: 0x0c0d }))).toBe(bytes(18, lo(0x0c0d) + 128, 0x0c, 0x0b, 0x0a, hi(item), lo(item) + 128, ...le4, lo(slot), hi(slot)));
  expect(enc(ent(58, { key: 0x1234, q: 0x0a0b, s: 0x0c0d }))).toBe(bytes(29, 0, hi(slot), lo(slot) + 128, 0x0c, 0x0d, 0x0b + 128, 0x0a, 0x34, 0x12, ...inv4, hi(item), lo(item) + 128));
  expect(enc(ent(3, { s: 0x00960002, q: 7, item: 4151 }))).toBe(bytes(70, 0x00, 0x96, 0x00, 0x02, lo(item) + 128, hi(item), hi(slot), lo(slot) + 128, lo(4151) + 128, hi(4151), 7, 0, ...le4));
  expect(encodeEntry(ent(20, { key: 5 }), { ctrl: false, selfIndex: 1 })).toBeUndefined(); // no source: nothing sent
});
test('Face here (26), widget ops 59 / 1007 and Continue 11', () => {
  expect(enc(ent(17, { q: 0x0a0b, s: 0x0c0d }))).toBe(bytes(26, 0x0d, 0x0c, 0x0a, 0x0b));
  const w = { s: 0x00950000, q: 5, item: 995 };
  expect(enc(ent(59, { ...w, key: 1 }))).toBe(bytes(13, 0x00, 0x95, 0x00, 0x00, 0, 5 + 128, lo(995) + 128, hi(995)));
  expect(enc(ent(59, { ...w, key: 5 }))![0]).toBe('4');
  expect(enc(ent(1007, { ...w, key: 10 }))!.startsWith('0:')).toBe(true);
  expect(enc(ent(1007, { ...w, key: 6 }))!.startsWith('2:')).toBe(true);
  expect(enc(ent(11, { q: 3, s: 0x00ee0001 }))).toBe(bytes(11, 3 + 128, 0, 0xee, 0x00, 0x01, 0x00)); // u16lea slot, i32v1 component
});
test('every packet-sending action produces the size in CLIENT_PACKET_SIZES, for both Ctrl states', () => {
  const codes = [2, 5, 6, 8, 9, 10, 12, 13, 15, 16, 17, 18, 20, 21, 22, 23, 25, 30, 44, 45, 46, 47, 48, 49, 50, 51, 57, 58, 60, 1001, 1006, 1009, 1011, 4, 3, 11, 59, 1007];
  for (const code of codes) for (const ctrl of [false, true]) {
    const p = encodeEntry(ent(code, { key: code === 59 ? 3 : code === 1007 ? 7 : 4660, q: 2000, s: [59, 1007, 3, 11].includes(code) ? 0x00950001 : 3000, item: 4151 }), ctx(ctrl));
    expect(p, `code ${code}`).toBeDefined();
    expect(p!.body.length).toBe(CLIENT_PACKET_SIZES[p!.opcode]);
  }
  const opcodeOf = (code: number) => encodeEntry(ent(code, { key: 1, s: 1 }), ctx())!.opcode;
  expect(codes.slice(0, 33).map(c => [c, opcodeOf(c)])).toEqual(Object.entries({ 2: 50, 5: 81, 6: 25, 8: 30, 9: 44, 10: 36, 12: 51, 13: 54, 15: 67, 16: 48, 17: 26, 18: 32, 20: 60, 21: 6, 22: 27, 23: 24, 25: 47, 30: 80, 44: 62, 45: 55, 46: 10, 47: 64, 48: 41, 49: 28, 50: 48, 51: 53, 57: 18, 58: 29, 60: 39, 1001: 38, 1006: 75, 1009: 68, 1011: 16 }).map(([c, o]) => [Number(c), o]));
});
test('F80 Cancel sends nothing; dispatch click feedback and plugin entries (R81)', () => {
  const sent: number[] = [], fb: string[] = [];
  const c = { send: (o: number) => sent.push(o), ctrl: () => false, source: () => undefined, selfIndex: () => 1, feedback: (k: string) => fb.push(k), onWalk: () => {} };
  expect(dispatchEntry(ent(1003), c as never)).toBe(false);
  expect(dispatchEntry(ent(60, { q: 1, s: 2 }), c as never)).toBe(true);
  expect(dispatchEntry(ent(1006, { key: 1, aux: 2 }), c as never)).toBe(true);
  expect(dispatchEntry(ent(48, { key: 3 }), c as never)).toBe(true);
  expect(sent).toEqual([39, 75, 41]);
  expect(fb).toEqual(['yellow', 'red', 'red']);
  let ran = 0; expect(dispatchEntry(ent(999, { run: () => ran++ }), c as never)).toBe(false); expect(ran).toBe(1);
});

// Walk-then-act (client uba.a: action packet queued first, then pea.a/bm.a sets the destination flag).
test('ground-item / NPC / player actions send the action packet, then report the approach target', () => {
  const log: string[] = [];
  const c = { send: (op: number, b: Uint8Array) => log.push(`send ${op}:${[...b].join(',')}`), ctrl: () => false, source: () => SRC, selfIndex: () => 9,
    onApproach: (k: string, a: number, b: number) => log.push(`approach ${k} ${a},${b}`) };
  expect(dispatchEntry(ent(45, { key: 1511, q: 3222, s: 3218 }), c)).toBe(true);
  expect(log).toEqual([`send 55:${[0x92, 0x0c, 0xe7, 0x05, 0, 0x96, 0x0c].join(',')}`, 'approach ground 3222,3218']);
  log.length = 0; dispatchEntry(ent(58, { key: 1511, q: 3222, s: 3218 }), c);
  expect(log.map(l => l.split(' ')[0])).toEqual(['send', 'approach']);
  log.length = 0; dispatchEntry(ent(2048, { key: 7 }), c); // de-prioritised NPC op1
  expect(log[1]).toBe('approach npc 7,0');
  log.length = 0; dispatchEntry(ent(15, { key: 4 }), c);
  expect(log[1]).toBe('approach player 4,0');
  log.length = 0; dispatchEntry(ent(50), c); // Use on self never walks
  expect(log.length).toBe(1);
  log.length = 0; dispatchEntry(ent(60, { q: 1, s: 2 }), { ...c, onWalk: () => log.push('walk') });
  expect(log.some(l => l.startsWith('approach'))).toBe(false);
});
