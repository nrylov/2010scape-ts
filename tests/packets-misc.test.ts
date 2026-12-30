import { describe, expect, test } from 'bun:test';
import { Writer } from '../src/game/shared/binary.ts';
import { SERVER_PACKET_SIZES } from '../src/game/shared/packet-sizes.ts';
import { OPCODES, coverageTable, isAccountedFor, opcodeInfo } from '../src/game/shared/opcodes.ts';
import { decodeMisc, ZONE_GROUP_OPS, ZONE_GROUP_SIZES, unpackCoord } from '../src/game/handlers/misc.ts';
import { ClientWorld } from '../src/game/world.ts';
import { applyExtraUiPacket } from '../src/ui/packetExtras.ts';
import { Huffman, encodeText } from '../src/game/shared/huffman.ts';
import { ChatHistory } from '../src/ui/chat.ts';
import { SocialClient } from '../src/social/client.ts';

const w = () => new Writer();
const fixed = (op: number, body: Uint8Array) => { expect(body.length).toBe(SERVER_PACKET_SIZES[op]); return body; };
const coord = (plane: number, x: number, y: number) => (plane << 28) | (x << 14) | y;

describe('opcode registry', () => {
  test('covers every opcode 0-117 exactly once with the size table', () => {
    expect(OPCODES.map(o => o.op)).toEqual(Array.from({ length: 118 }, (_, i) => i));
    for (const o of OPCODES) expect(SERVER_PACKET_SIZES[o.op]).toBeDefined();
  });
  test('every opcode the server sends is accounted for', () => {
    for (const o of OPCODES) if (o.sent) expect(isAccountedFor(o.op)).toBe(true);
  });
  test('the three opcodes with no traced effect stay explicitly unhandled', () => {
    expect(OPCODES.filter(o => o.status === 'unhandled').map(o => o.op)).toEqual([33, 60, 102]);
    expect(opcodeInfo(14)?.name).toBe('Weight');
    expect(coverageTable().split('\n').length).toBe(120);
  });
});

describe('decode: state packets', () => {
  test('Weight 14 is signed big-endian', () => {
    expect(decodeMisc(14, fixed(14, w().u16(0xfff6).finish()))).toEqual({ kind: 'weight', value: -10 });
    expect(decodeMisc(14, w().u16(25).finish())).toEqual({ kind: 'weight', value: 25 });
  });
  test('MinimapState 13', () => expect(decodeMisc(13, fixed(13, w().u8(2).finish()))).toEqual({ kind: 'minimapState', state: 2 }));
  test('MinimapFlag 28 sets and clears', () => {
    expect(decodeMisc(28, fixed(28, w().u16(5).inverse32(coord(1, 3200, 3201)).finish()))).toEqual({ kind: 'minimapFlag', x: 3200, y: 3201, plane: 1 });
    expect(decodeMisc(28, w().u16(5).inverse32(-1).finish())).toEqual({ kind: 'minimapFlagClear' });
  });
  test('MusicChannelVolume 31: signed channel, add16 counter, u8 volume', () => {
    expect(decodeMisc(31, fixed(31, w().u8(0xff).add16(9).u8(77).finish()))).toEqual({ kind: 'musicChannelVolume', channel: -1, volume: 77 });
  });
  test('empty packets', () => {
    for (const [op, kind] of [[6, 'stopVoiceSounds'], [30, 'friendListLoaded'], [48, 'resetAnims'], [99, 'ifRefreshTop']] as const) expect(decodeMisc(op, fixed(op, new Uint8Array(0)))?.kind).toBe(kind);
  });
  test('EnumParam 15, Flags42, Mode47, PlayerOptionsFlag 114, Pair53', () => {
    expect(decodeMisc(15, fixed(15, w().i32(-7).finish()))).toEqual({ kind: 'enumParam', value: -7 });
    expect(decodeMisc(42, fixed(42, w().u8(0xff).u16(0xfffe).u8(1).finish()))).toEqual({ kind: 'flags42', value: -2, flag: true });
    expect(decodeMisc(47, fixed(47, w().le16(1).u8(1).finish()))).toEqual({ kind: 'mode47', value: 1 });
    expect(decodeMisc(114, fixed(114, w().le16(1).neg8(1).finish()))).toEqual({ kind: 'playerOptionsFlag', value: true });
    expect(decodeMisc(53, fixed(53, w().add8(255).neg8(255).finish()))).toEqual({ kind: 'pairState53', a: -1, b: -1 });
    expect(decodeMisc(53, w().add8(4).neg8(9).finish())).toEqual({ kind: 'pairState53', a: 4, b: 9 });
  });
  test('WalkOption 77 by body length', () => {
    expect(decodeMisc(77, new Uint8Array(0))).toEqual({ kind: 'walkOption', text: undefined, cursor: -1 });
    expect(decodeMisc(77, w().u16(65535).finish())).toEqual({ kind: 'walkOption', text: undefined, cursor: -1 });
    expect(decodeMisc(77, w().text('Go').u16(42).finish())).toEqual({ kind: 'walkOption', text: 'Go', cursor: 42 });
  });
  test('strings 49 and 73', () => {
    expect(decodeMisc(49, new TextEncoder().encode('hello'))).toEqual({ kind: 'clientString', text: 'hello' });
    expect(decodeMisc(73, w().text('k=v').finish())).toEqual({ kind: 'settingsCookie', text: 'k=v' });
  });
  test('Sound59 and ZoneConfig87, RemoveKeyed81, SpotAnimTarget94', () => {
    expect(decodeMisc(59, fixed(59, w().u16(33).u8(2).u16(4).u8(100).u16(300).finish()))).toEqual({ kind: 'sound59', id: 33, repeat: 2, delay: 4, volume: 100, rate: 300 });
    expect(decodeMisc(87, fixed(87, w().u16(5).u8(6).finish()))).toEqual({ kind: 'zoneConfig87', index: 5, value: 6 });
    expect(decodeMisc(81, fixed(81, w().u8(1).add16(12).finish()))).toEqual({ kind: 'removeKeyed81', flag: true, id: 12 });
    const tile = decodeMisc(94, fixed(94, w().u8(0x85).add16(3).inverse32((1 << 30) | coord(2, 3100, 3200)).addLe16(90).le16(100).finish()));
    expect(tile).toEqual({ kind: 'spotAnimTarget', target: { type: 'tile', x: 3100, y: 3200, plane: 2 }, slot: 1, rotation: 5, delay: 3, id: 90, height: 100 });
    expect(decodeMisc(94, w().u8(2).add16(0).inverse32((1 << 29) | 7).addLe16(65535).le16(0).finish())).toMatchObject({ target: { type: 'npc', index: 7 }, id: -1, slot: 0 });
    expect(decodeMisc(94, w().u8(0).add16(0).inverse32((1 << 28) | 9).addLe16(5).le16(0).finish())).toMatchObject({ target: { type: 'player', index: 9 } });
  });
  test('ignored packets', () => {
    expect(decodeMisc(97, new Uint8Array(28))).toMatchObject({ kind: 'ignored', size: 28 });
    expect(decodeMisc(22, new Uint8Array(0))?.kind).toBe('ignored');
    expect(decodeMisc(75, new Uint8Array(0))?.kind).toBe('ignored');
  });
});

describe('decode: interface packets', () => {
  test('3 scroll, 41/55/88 state, 66 angle, 105 event param, 39 move sub', () => {
    expect(decodeMisc(3, fixed(3, w().addLe16(120).inverse32(0x1234_0005).addLe16(3).finish()))).toEqual({ kind: 'ifScrollPos', hash: 0x1234_0005, value: 120, counter: 3 });
    expect(decodeMisc(41, fixed(41, w().add16(1).middle32(0x00100002).le16(77).finish()))).toEqual({ kind: 'ifState', hash: 0x00100002, state: 14, value: 77, counter: 1 });
    expect(decodeMisc(55, fixed(55, w().le16(2).i32(0x00100002).u16(5).addLe16(4).finish()))).toEqual({ kind: 'ifState', hash: 0x00100002, state: 13, value: (2 << 16) + 5, counter: 4 });
    expect(decodeMisc(88, fixed(88, w().addLe16(2).inverse32(0x00100003).u16(65535).finish()))).toEqual({ kind: 'ifState', hash: 0x00100003, state: 16, value: -1, counter: 2 });
    expect(decodeMisc(66, fixed(66, w().addLe16(6).add16(512).i32(0x00200001).addLe16(256).add16(1500).finish()))).toEqual({ kind: 'ifAngle', hash: 0x00200001, x: 256, y: 512, zoom: 1500, counter: 6 });
    expect(decodeMisc(105, fixed(105, w().addLe16(9).addLe16(33).addLe16(1).add16(2).inverse32(0x00300004).finish()))).toEqual({ kind: 'ifEventParam', hash: 0x00300004, from: 2, to: 9, value: 33, counter: 1 });
    expect(decodeMisc(39, fixed(39, w().addLe16(5).le32(0x00400005).le32(0x00400001).finish()))).toEqual({ kind: 'ifMoveSub', from: 0x00400001, to: 0x00400005, counter: 5 });
  });
  test('model packets 38, 40, 83', () => {
    expect(decodeMisc(38, fixed(38, w().addLe16(0x2345).le16(1).inverse32(0x00500001).add16(0x0001).addLe16(8).finish()))).toEqual({ kind: 'ifModel', hash: 0x00500001, modelType: 7, id: 0x12345, aux: 8, counter: 1 });
    expect(decodeMisc(40, fixed(40, w().add16(2).inverse32(5).addLe16(77).i32(0x00500002).finish()))).toEqual({ kind: 'ifModel', hash: 0x00500002, modelType: 5, id: 77, aux: 5, counter: 2 });
    expect(decodeMisc(83, fixed(83, w().le16(3).le32(0x00500003).finish()))).toEqual({ kind: 'ifModel', hash: 0x00500003, modelType: 5, id: -2, aux: 0, counter: 3 });
  });
  test('moveSub moves the attachment and closes the target', async () => {
    const attachments = new Map([[0x400001, 10], [0x400005, 20]]), attachmentTypes = new Map([[0x400001, 1], [0x400005, 0]]), closed: number[] = [];
    const host = { state: { attachments, attachmentTypes } as never, closeGroup: async (g: number) => { closed.push(g); }, counter: () => {}, eventParams: new Map() };
    await applyExtraUiPacket(host, 39, w().addLe16(0).le32(0x400005).le32(0x400001).finish());
    expect([...attachments]).toEqual([[0x400005, 10]]);
    expect(attachmentTypes.get(0x400005)).toBe(1);
    expect(closed).toEqual([20]);
  });
});

describe('decode: zone packets', () => {
  test('LocAnimAbs 10', () => {
    expect(decodeMisc(10, fixed(10, w().u16(808).inverse32(coord(0, 3222, 3218)).neg8((10 << 2) | 1).finish()))).toEqual({ kind: 'locAnimAbs', anim: 808, x: 3222, y: 3218, plane: 0, shape: 10, rotation: 1 });
  });
  test('GroundItemAddOther 111, TileText 116', () => {
    expect(decodeMisc(111, fixed(111, w().neg8(0x23).add16(5).add16(9).le16(995).finish()))).toEqual({ kind: 'groundItemOther', pos: 0x23, amount: 5, owner: 9, id: 995 });
    expect(decodeMisc(116, w().u8(0).u8(0x12).u16(50).u8(2).u8(0xff).u8(0).u8(0).text('Hi').finish())).toEqual({ kind: 'tileText', pos: 0x12, duration: 50, effect: 2, colour: 0xff0000, text: 'Hi' });
  });
  test('area sounds only decode inside packet 74 (8 bytes vs table size 6)', () => {
    const body = w().u8(0x23).u16(50).u8((6 << 4) | 2).u8(3).u8(120).u16(256).finish();
    expect(body.length).toBe(8);
    expect(decodeMisc(43, body.subarray(0, 6))?.kind).toBe('ignored');
    expect(decodeMisc(43, body, true)).toEqual({ kind: 'areaSound', vorbis: false, pos: 0x23, id: 50, radius: 6, repeat: 2, delay: 3, volume: 120, rate: 256 });
    expect(decodeMisc(71, body, true)).toMatchObject({ kind: 'areaSound', vorbis: true });
  });
  test('ProjectileHalf 104 (17 bytes) and ProjectileEntity 20 (19 bytes)', () => {
    const half = decodeMisc(104, fixed(104, w().u8(0x34).u8(1).u8(0xfe).u8(3).u16(0xfff0).u16(77).u8(10).u8(5).u16(2).u16(30).u8(255).u16(64).finish()));
    expect(half).toEqual({ kind: 'projectileHalf', startX2: 3, startY2: 4, endX2: 1, endY2: 7, target: -16, id: 77, startHeight: 40, endHeight: 20, delay: 2, arrival: 30, slope: -1, offset: 64, flag: true });
    const ent = decodeMisc(20, fixed(20, w().u8(0x12).u8((3 << 1) | 1).u8(2).u8(0xff).u16(0xffff).u16(11).u16(88).u8(0xfd).u8(9).u16(1).u16(20).u8(16).u16(32).finish()));
    expect(ent).toEqual({ kind: 'projectileEntity', startX2: 1, startY2: 2, endX2: 3, endY2: 1, source: -1, sourceSlot: 3, target: 11, id: 88, startHeight: -12, endHeight: 36, delay: 1, arrival: 20, slope: 16, offset: 32, flag: true });
  });
  test('ZoneGroup 74 splits sub operations by the client table', () => {
    expect(ZONE_GROUP_OPS.length).toBe(ZONE_GROUP_SIZES.length);
    const body = w().add8(8).neg8(1).sub8(16)
      .u8(0).sub8(0x44).sub8(0x21) // ObjectRemove (113): sub8 attr, sub8 pos
      .u8(11).u16(3).le16(1511).u8(0x22) // GroundItemAdd (9)
      .u8(12).u8(0).u8(0x11).u16(10).u8(0).u8(0).u8(0).u8(0).text('x') // TileText with its string
      .finish();
    const p = decodeMisc(74, body);
    if (p?.kind !== 'zoneGroup') throw new Error('not a zone group');
    expect(p).toMatchObject({ zoneX: 128, zoneY: 64, plane: 1 });
    expect(p.ops.map(o => o.op)).toEqual([113, 9, 116]);
    expect(p.ops.map(o => o.body.length)).toEqual([2, 5, 10]);
  });
});

describe('world application', () => {
  const world = () => { const x = new ClientWorld(); x.index = 5; x.baseX = 3200; x.baseY = 3200; return x; };
  test('weight, minimap state, walk option and unknown opcodes never throw', () => {
    const x = world();
    x.apply(14, w().u16(12).finish()); expect(x.misc.weight).toBe(12);
    x.apply(13, w().u8(2).finish()); expect(x.misc.minimapState).toBe(2);
    x.apply(77, w().text('Run').u16(9).finish()); expect(x.misc.walkOption).toEqual({ text: 'Run', cursor: 9 });
    x.apply(114, w().le16(0).neg8(1).finish()); expect(x.misc.playerOptionsFlag).toBe(true);
    x.apply(30, new Uint8Array(0)); expect(x.misc.friendListStatus).toBe(1);
    x.apply(97, new Uint8Array(28)); expect(x.misc.ignored.get(97)).toBe(1);
    x.apply(43, new Uint8Array(6)); expect(x.misc.ignored.get(43)).toBe(1);
  });
  test('ground item add for others skips the local player; group 74 moves the zone base', () => {
    const x = world();
    x.apply(17, w().add8(2).u8(3).add8(0).finish()); // zone x 16, y 24
    x.apply(111, w().neg8(0x12).add16(2).add16(7).le16(995).finish());
    x.apply(111, w().neg8(0x13).add16(2).add16(5).le16(996).finish()); // owner is the local player
    expect(x.groundItems).toEqual([{ id: 995, amount: 2, x: 3200 + 16 + 1, y: 3200 + 24 + 2, plane: 0 }]);
    const group = w().add8(0).neg8(2).sub8(8).u8(11).u16(1).le16(1000).u8(0x00).finish();
    x.apply(74, group);
    expect(x.groundItems.at(-1)).toEqual({ id: 1000, amount: 1, x: 3200 + 64, y: 3200, plane: 2 });
  });
  test('projectile 104 and minimap flag fire hooks; ResetAnims clears animations', () => {
    const x = world(); const seen: unknown[] = [];
    x.onProjectile = p => seen.push(p); x.onMisc = p => seen.push(p.kind);
    x.apply(17, w().add8(0).u8(0).add8(0).finish());
    x.apply(104, w().u8(0x00).u8(0).u8(2).u8(2).u16(0).u16(5).u8(1).u8(1).u16(0).u16(10).u8(255).u16(0).finish());
    expect(seen[0]).toMatchObject({ id: 5, fine: { startX: 3200 * 128 + 0, startZ: 3200 * 128, endX: 3200 * 128 + 128, endZ: 3200 * 128 + 128 } });
    x.apply(28, w().u16(1).inverse32(coord(0, 3205, 3206)).finish());
    expect(seen.at(-1)).toBe('minimapFlag');
    x.npcs.set(1, { index: 1, id: 1, x: 1, y: 1, plane: 0, animation: { id: 5, delay: 0, version: 1 } });
    x.apply(48, new Uint8Array(0)); expect(x.npcs.get(1)!.animation).toBeUndefined();
  });
  test('spot animation target 94 reaches the actor and tile graphic hooks', () => {
    const x = world(); const seen: unknown[][] = [];
    x.onGraphic = (...a) => seen.push(['actor', ...a]); x.onSpotGraphic = (...a) => seen.push(['tile', ...a]);
    x.apply(94, w().u8(0x81).add16(4).inverse32((1 << 29) | 3).addLe16(100).le16(60).finish());
    x.apply(94, w().u8(0x02).add16(1).inverse32((1 << 30) | coord(0, 3210, 3211)).addLe16(101).le16(0).finish());
    expect(seen).toEqual([['actor', true, 3, 1, 100, 60, 4, 1], ['tile', 101, 3210, 3211, 0, 0, 1, 2]]);
  });
  test('unpackCoord', () => expect(unpackCoord(coord(3, 16383, 1))).toEqual({ plane: 3, x: 16383, y: 1 }));
});

describe('chat variants 18/23/29/32/65', () => {
  const huffman = new Huffman(new Uint8Array(256).fill(8));
  const make = (quickChat?: (id: number, params: Uint8Array) => Promise<string>) => {
    const chat = new ChatHistory();
    const social = new SocialClient({ chat, huffman: () => huffman, localName: () => 'Me', rights: () => 0, worldId: () => 1, send: () => {}, transmit: () => {}, setFilters: () => {}, quickChat });
    return { chat, social };
  };
  const last = (chat: ChatHistory) => chat.line(0);
  test('18: names, rights and Huffman text become a type 24 line', () => {
    const { chat, social } = make();
    const b = encodeText('hello');
    social.packet(18, w().u8(1).text('alice').text('Alice').u8(1).smart(b.length).raw(huffman.compress(b)).finish());
    expect(last(chat)).toMatchObject({ type: 24, text: 'hello' });
  });
  test('quick chat packets need the resolver; with it 23/29/32/65 give types 25/19/18/20', async () => {
    const { chat, social } = make(async (id, params) => `qc${id}:${params.length}`);
    social.packet(23, w().u8(0).text('bob').u8(0).u16(77).u8(9).finish());
    await social.settled();
    expect(last(chat)).toMatchObject({ type: 25, text: 'qc77:1' });
    social.packet(29, w().text('carl').u16(5).finish());
    await social.settled();
    expect(last(chat)).toMatchObject({ type: 19, text: 'qc5:0' });
    social.packet(32, w().u8(0).text('dan').u16(1).u8(0).u16(2).u8(0).u16(9).finish());
    await social.settled();
    expect(last(chat)).toMatchObject({ type: 18, text: 'qc9:0' });
    social.packet(65, w().u8(0).text('eve').i32(0).i32(0).u16(1).u8(0).u16(3).u8(0).u16(4).finish());
    await social.settled();
    expect(last(chat)).toMatchObject({ type: 20, text: 'qc4:0' });
    social.packet(32, w().u8(0).text('dan').u16(1).u8(0).u16(2).u8(0).u16(9).finish()); // duplicate unique id
    await social.settled();
    expect(chat.count).toBe(4);
  });
  test('without a resolver the quick chat line is dropped, not mis-rendered', () => {
    const { chat, social } = make();
    social.packet(29, w().text('carl').u16(5).finish());
    expect(chat.count).toBe(0);
  });
});
