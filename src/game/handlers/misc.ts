/**
 * Server packets of revision 623 that the regular client reads but this server rarely or never sends.
 * Every layout below was traced in the decompiled client (ii.java packet loop, rca.java zone dispatcher, uba.java
 * widget-state queue, un.java buffer reads); see docs/coverage/packets.md for the per-opcode table.
 *
 * Reader name map (client un.* -> Reader): g u8, u u16, j le16, m add16, n addLe16, q i32, p inverse32,
 * n(byte) middle32, k(int)/a(int) le32, i(byte) signed BE16, i(int) signed LE16, e neg8, v sub8, b(true) add8,
 * s u24, a(byte) signed u24, f cstring, g(byte) signed s8.
 */
import { Reader } from '../shared/binary';
import { SERVER_PACKET_SIZES } from '../shared/packet-sizes';

const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;
const nullable = (v: number) => (v === 0xffff ? -1 : v);
/** client i(byte): signed big-endian 16 bit. */
const signedBe16 = (r: Reader) => s16(r.u16());
/** Packed absolute coordinate (client p()): plane << 28 | x << 14 | y. */
export const unpackCoord = (v: number) => ({ plane: (v >>> 28) & 3, x: (v >>> 14) & 0x3fff, y: v & 0x3fff });

/** Zone sub-operations that packet 74 batches, in client table order (ff.a()): index -> top-level opcode. */
export const ZONE_GROUP_OPS: readonly number[] = [113, 16, 111, 68, 71, 115, 101, 104, 87, 20, 43, 9, 116, 86, 100];
/** Fixed body size of each zone sub-operation inside packet 74 (client iv(index, size)); -1 = self-delimiting. */
export const ZONE_GROUP_SIZES: readonly number[] = [2, 4, 7, 7, 8, 3, 7, 17, 3, 19, 8, 5, -1, 16, 4];

export type MiscPacket =
  // ---- state flags kept on the world -------------------------------------------------------------------------------
  | { kind: 'weight'; value: number }
  | { kind: 'minimapState'; state: number }
  | { kind: 'minimapFlag'; x: number; y: number; plane: number } | { kind: 'minimapFlagClear' }
  | { kind: 'musicChannelVolume'; channel: number; volume: number }
  | { kind: 'stopVoiceSounds' }
  | { kind: 'enumParam'; value: number }
  | { kind: 'walkOption'; text?: string; cursor: number }
  | { kind: 'friendListLoaded' }
  | { kind: 'resetAnims' }
  | { kind: 'clientString'; text: string }
  | { kind: 'settingsCookie'; text: string }
  | { kind: 'flags42'; value: number; flag: boolean }
  | { kind: 'mode47'; value: number }
  | { kind: 'playerOptionsFlag'; value: boolean }
  | { kind: 'removeKeyed81'; flag: boolean; id: number }
  | { kind: 'configByte'; index: number; value: number }
  | { kind: 'sound59'; id: number; repeat: number; delay: number; volume: number; rate: number }
  | { kind: 'spotAnimTarget'; target: { type: 'tile' | 'player' | 'npc'; x?: number; y?: number; plane?: number; index?: number }; slot: number; rotation: number; delay: number; id: number; height: number }
  | { kind: 'pairState53'; a: number; b: number }
  | { kind: 'ignored'; reason: string; size: number }
  // ---- zone operations (also batched by 74) --------------------------------------------------------------------------
  | { kind: 'locAnimAbs'; anim: number; x: number; y: number; plane: number; shape: number; rotation: number }
  | { kind: 'groundItemOther'; pos: number; amount: number; owner: number; id: number }
  | { kind: 'areaSound'; vorbis: boolean; pos: number; x?: number; y?: number; plane?: number; id: number; radius: number; repeat: number; delay: number; volume: number; rate: number }
  | { kind: 'projectileHalf'; startX2: number; startY2: number; endX2: number; endY2: number; target: number; id: number; startHeight: number; endHeight: number; delay: number; arrival: number; slope: number; offset: number; flag: boolean }
  | { kind: 'projectileEntity'; startX2: number; startY2: number; endX2: number; endY2: number; source: number; sourceSlot: number; target: number; id: number; startHeight: number; endHeight: number; delay: number; arrival: number; slope: number; offset: number; flag: boolean }
  | { kind: 'tileText'; pos: number; duration: number; effect: number; colour: number; text: string }
  | { kind: 'zoneConfig87'; index: number; value: number }
  | { kind: 'zoneGroup'; zoneX: number; zoneY: number; plane: number; ops: { op: number; body: Uint8Array }[] }
  // ---- interface (widget state queue, client uba.java) ---------------------------------------------------------------
  | { kind: 'ifScrollPos'; hash: number; value: number; counter: number }
  | { kind: 'ifModel'; hash: number; modelType: number; id: number; aux: number; counter: number }
  | { kind: 'ifState'; hash: number; state: 13 | 14 | 16; value: number; counter: number }
  | { kind: 'ifAngle'; hash: number; x: number; y: number; zoom: number; counter: number }
  | { kind: 'ifEventParam'; hash: number; from: number; to: number; value: number; counter: number }
  | { kind: 'ifMoveSub'; from: number; to: number; counter: number }
  | { kind: 'ifRefreshTop' }
  // ---- chat variants (client te.a records; text needs the quick-chat tables or Huffman) ------------------------------
  | { kind: 'chat'; op: 18 | 23 | 29 | 32 | 65; type: number; body: Uint8Array };

/** Opcodes whose effect is on the interface runtime (applied by src/ui/packetExtras.ts). */
export const UI_MISC_OPS: ReadonlySet<number> = new Set([3, 38, 40, 83, 55, 41, 88, 66, 105, 39, 99]);
/** Chat packets that the social client renders. */
export const CHAT_MISC_OPS: ReadonlySet<number> = new Set([18, 23, 29, 32, 65]);

/** Decode one non-zone-relative packet or one zone operation. Returns undefined for opcodes this module does not own. */
export function decodeMisc(op: number, body: Uint8Array, grouped = false): MiscPacket | undefined {
  const r = new Reader(body);
  switch (op) {
    case 3: { const value = r.addLe16(), hash = r.inverse32(), counter = r.addLe16(); return { kind: 'ifScrollPos', hash, value, counter }; }
    case 6: return { kind: 'stopVoiceSounds' };
    case 10: {
      const anim = nullable(r.u16()), c = unpackCoord(r.inverse32()), attr = r.neg8();
      return { kind: 'locAnimAbs', anim, x: c.x, y: c.y, plane: c.plane, shape: attr >> 2, rotation: attr & 3 };
    }
    case 13: return { kind: 'minimapState', state: r.u8() };
    case 14: return { kind: 'weight', value: signedBe16(r) };
    case 15: return { kind: 'enumParam', value: r.i32() };
    case 18: case 23: case 29: case 32: case 65: {
      // 18: u8 hasDisplay, str name, [str display], u8 rights, huffman        (type 24)
      // 23: ... u8 rights, u16 quick-chat id, params                          (type 25)
      // 29: str name, u16 quick-chat id, params                               (type 19, private quick chat sent)
      // 32: u8 hasDisplay, str name, [str display], u32 hi, u24 lo, u8 rights, u16 id, params   (type 18)
      // 65: ... + long channel before the id fields                           (type 20, clan quick chat)
      const type = op === 18 ? 24 : op === 23 ? 25 : op === 29 ? 19 : op === 32 ? 18 : 20;
      return { kind: 'chat', op, type, body };
    }
    case 20: {
      const a = r.u8(), x2 = (a >> 4) & 15, y2 = a & 15; // + 2 * zone origin
      const b = r.u8(), flag = (b & 1) !== 0, sourceSlot = b >> 1;
      const ex = s8(r.u8()), ey = s8(r.u8()), source = signedBe16(r), target = signedBe16(r), id = r.u16();
      const startHeight = s8(r.u8()) * 4, endHeight = r.u8() * 4, delay = r.u16(), arrival = r.u16();
      const slope = r.u8(), offset = r.u16();
      return { kind: 'projectileEntity', startX2: x2, startY2: y2, endX2: x2 + ex, endY2: y2 + ey, source, sourceSlot, target, id, startHeight, endHeight, delay, arrival, slope: slope === 255 ? -1 : slope, offset, flag };
    }
    case 22: return { kind: 'ignored', reason: 'client handler returns false (unsupported packet)', size: 0 };
    case 28: {
      const counter = r.u16(); void counter; const v = r.inverse32();
      if (v === -1) return { kind: 'minimapFlagClear' };
      const c = unpackCoord(v); return { kind: 'minimapFlag', x: c.x, y: c.y, plane: c.plane };
    }
    case 30: return { kind: 'friendListLoaded' };
    case 31: { const channel = s8(r.u8()); r.add16(); const volume = r.u8(); return { kind: 'musicChannelVolume', channel, volume }; }
    case 38: { const lo = r.addLe16(), counter = r.le16(), hash = r.inverse32(), hi = r.add16(), aux = r.addLe16(); return { kind: 'ifModel', hash, modelType: 7, id: lo | (hi << 16), aux, counter }; }
    case 40: { const counter = r.add16(), aux = r.inverse32(), id = r.addLe16(), hash = r.i32(); return { kind: 'ifModel', hash, modelType: 5, id, aux, counter }; }
    case 41: { const counter = r.add16(), hash = r.middle32(), value = r.le16(); return { kind: 'ifState', hash, state: 14, value, counter }; }
    case 42: { const value = (r.u8() << 16 | r.u16()) << 8 >> 8; return { kind: 'flags42', value, flag: r.u8() === 1 }; }
    case 43: case 71: {
      if (!grouped) return { kind: 'ignored', reason: 'zone op reads 8 bytes but the top-level size table says 6 (the original would desync)', size: SERVER_PACKET_SIZES[op] };
      // g pos (x<<4 | y), u16 id, u8 (radius << 4 | repeat), u8 delay, u8 volume, u16 rate
      const pos = r.u8(), id = nullable(r.u16()), rr = r.u8(), delay = r.u8(), volume = r.u8(), rate = r.u16();
      return { kind: 'areaSound', vorbis: op === 71, pos, id, radius: (rr >> 4) & 15, repeat: rr & 7, delay, volume, rate };
    }
    case 47: { r.le16(); return { kind: 'mode47', value: r.u8() }; }
    case 48: return { kind: 'resetAnims' };
    case 49: return { kind: 'clientString', text: new TextDecoder('windows-1252').decode(body) };
    case 53: { let a = r.add8(), b = r.neg8(); if (a === 255) { a = -1; b = -1; } return { kind: 'pairState53', a, b }; }
    case 55: { const hi = r.le16(), hash = r.i32(), lo = r.u16(), counter = r.addLe16(); return { kind: 'ifState', hash, state: 13, value: lo + (hi << 16), counter }; }
    case 59: { const id = nullable(r.u16()), repeat = r.u8(), delay = r.u16(), volume = r.u8(), rate = r.u16(); return { kind: 'sound59', id, repeat, delay, volume, rate }; }
    case 66: { const counter = r.addLe16(), y = r.add16(), hash = r.i32(), x = r.addLe16(), zoom = r.add16(); return { kind: 'ifAngle', hash, x, y, zoom, counter }; }
    case 73: return { kind: 'settingsCookie', text: r.text() };
    case 74: {
      const zoneY = s8(r.add8()) << 3, plane = r.neg8(), zoneX = s8(r.sub8()) << 3, ops: { op: number; body: Uint8Array }[] = [];
      while (r.remaining > 0) {
        const index = r.u8(), top = ZONE_GROUP_OPS[index];
        if (top === undefined) throw new Error(`Unknown zone group sub-operation ${index}`);
        let size = ZONE_GROUP_SIZES[index];
        if (size < 0) { // tf.j: 8 fixed bytes then a NUL terminated string
          const start = r.pos; r.take(8); r.text(); size = r.pos - start; r.pos = start;
        }
        ops.push({ op: top, body: r.take(size) });
      }
      return { kind: 'zoneGroup', zoneX, zoneY, plane, ops };
    }
    case 75: return { kind: 'ignored', reason: 'clears a client cache (bn.t) and adds 32 to a timer; no gameplay state', size: 0 };
    case 77: {
      // body > 2 bytes: str text; body > 0 bytes: u16 cursor (65535 = none)
      const text = body.length > 2 ? r.text() : undefined;
      const cursor = body.length > 0 ? nullable(r.u16()) : -1;
      return { kind: 'walkOption', text, cursor };
    }
    case 81: { const flags = r.u8(), id = r.add16(); return { kind: 'removeKeyed81', flag: (flags & 1) === 1, id }; }
    case 83: { const counter = r.le16(), hash = r.le32(); return { kind: 'ifModel', hash, modelType: 5, id: -2, aux: 0, counter }; }
    case 87: { const index = r.u16(), value = r.u8(); return { kind: 'zoneConfig87', index, value }; }
    case 88: { const counter = r.addLe16(), hash = r.inverse32(), value = nullable(r.u16()); return { kind: 'ifState', hash, state: 16, value, counter }; }
    case 94: {
      const flags = r.u8(), delay = r.add16(), packed = r.inverse32(), id = nullable(r.addLe16()), height = r.le16();
      const target = packed >>> 30 !== 0 ? { type: 'tile' as const, ...unpackCoord(packed) } : packed >>> 29 !== 0 ? { type: 'npc' as const, index: packed & 0xffff } : { type: 'player' as const, index: packed & 0xffff };
      return { kind: 'spotAnimTarget', target, slot: flags & 0x80 ? 1 : 0, rotation: flags & 7, delay, id, height };
    }
    case 97: return { kind: 'ignored', reason: 'client skips 28 bytes (and feeds them to a debug hook st.a when enabled)', size: 28 };
    case 99: return { kind: 'ifRefreshTop' };
    case 102: return { kind: 'ignored', reason: 'writes u32 values into an unsent per-widget array (nda.i)', size: -2 };
    case 104: {
      if (body.length !== 17) throw new Error('Packet 104 must be 17 bytes');
      const a = r.u8(), x2 = (a >> 4) & 15, y2 = a & 15, flag = r.u8() !== 0, ex = s8(r.u8()), ey = s8(r.u8());
      const target = signedBe16(r), id = r.u16(), startHeight = r.u8() * 4, endHeight = r.u8() * 4, delay = r.u16(), arrival = r.u16();
      const slope = r.u8(), offset = r.u16();
      return { kind: 'projectileHalf', startX2: x2, startY2: y2, endX2: x2 + ex, endY2: y2 + ey, target, id, startHeight, endHeight, delay, arrival, slope: slope === 255 ? -1 : slope, offset, flag };
    }
    case 105: {
      const to = nullable(r.addLe16()), value = r.addLe16(), counter = r.addLe16(), from = nullable(r.add16()), hash = r.inverse32();
      return { kind: 'ifEventParam', hash, from, to, value, counter };
    }
    case 111: { const pos = r.neg8(), amount = r.add16(), owner = r.add16(), id = r.le16(); return { kind: 'groundItemOther', pos, amount, owner, id }; }
    case 114: { r.le16(); return { kind: 'playerOptionsFlag', value: r.neg8() === 1 }; }
    case 116: {
      r.u8(); const pos = r.u8(), duration = r.u16(), effect = r.u8(), colour = (r.u8() << 16) | (r.u8() << 8) | r.u8(), text = r.text();
      return { kind: 'tileText', pos, duration, effect, colour, text };
    }
    case 39: { const counter = r.addLe16(), to = r.le32(), from = r.le32(); return { kind: 'ifMoveSub', from, to, counter }; }
    default: return undefined;
  }
}

