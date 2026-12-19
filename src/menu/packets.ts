/**
 * Byte-exact client packets for menu actions (docs/parity/MENUS.md section 2, from `uba.a` and the `un` writers).
 * Pure: returns opcode + body, the caller frames and sends them. Writer names map to the table notation:
 * u8a = add8, u8c = neg8, u8s = sub8, u16a = add16, u16lea = addLe16, u16le = le16, i32le = le32, i32v1 = inverse32.
 */
import { Writer } from '../game/shared/binary.ts';
import { CLIENT_PACKET_SIZES } from '../game/shared/packet-sizes.ts';
import { baseAction } from './actions.ts';
import type { MenuEntry } from './model.ts';

export interface TargetSource { hash: number; slot: number; item: number }
export interface EncodeContext {
  /** Ctrl held: force run / forwarded in every interaction packet (R82). */
  ctrl: boolean;
  /** Selected item or spell component (target mode); required by the "Use X -> Y" actions. */
  source?: TargetSource;
  /** Local player index (UseOnSelf). */
  selfIndex: number;
}
export interface OutPacket { opcode: number; body: Uint8Array }

const IF_OPS_LOW = [13, 22, 23, 43, 4] as const; // IF_BUTTON1..5
const IF_OPS_HIGH = [2, 37, 78, 12, 0] as const; // IF_BUTTON6..10

/** Encodes `e`; undefined when the action sends nothing (Cancel, select-target, CS2-only entries) or lacks its source. */
export function encodeEntry(e: MenuEntry, c: EncodeContext): OutPacket | undefined {
  const code = baseAction(e.action), w = new Writer(), ctrl = c.ctrl ? 1 : 0, { key, q, s } = e;
  const src = c.source;
  const out = (opcode: number): OutPacket => {
    const body = w.finish();
    if (CLIENT_PACKET_SIZES[opcode] !== body.length) throw new Error(`menu packet ${opcode}: ${body.length} bytes, expected ${CLIENT_PACKET_SIZES[opcode]}`);
    return { opcode, body };
  };
  switch (code) {
    // ---- locs
    case 2: w.addLe16(key).add16(q).addLe16(s).neg8(ctrl); return out(50);
    case 5: w.neg8(ctrl).add16(key).le16(s).add16(q); return out(81);
    case 10: w.sub8(ctrl).addLe16(key).le16(q).u16(s); return out(36);
    case 13: w.add16(q).addLe16(key).sub8(ctrl).addLe16(s); return out(54);
    case 1001: w.neg8(ctrl).addLe16(key).addLe16(s).le16(q); return out(38);
    // ---- ground items (key = item id, q = x, s = y)
    case 6: w.neg8(ctrl).add16(q).addLe16(key).le16(s); return out(25);
    case 23: w.u16(key).neg8(ctrl).add16(q).le16(s); return out(24);
    case 45: w.le16(s).le16(key).u8(ctrl).le16(q); return out(55);
    case 12: w.add16(key).le16(s).u8(ctrl).le16(q); return out(51);
    case 25: w.le16(s).u8(ctrl).addLe16(q).addLe16(key); return out(47);
    // ---- NPCs (key = index)
    case 48: w.sub8(ctrl).addLe16(key); return out(41);
    case 21: w.le16(key).sub8(ctrl); return out(6);
    case 30: w.sub8(ctrl).add16(key); return out(80);
    case 8: w.addLe16(key).sub8(ctrl); return out(30);
    case 18: w.add16(key).u8(ctrl); return out(32);
    // ---- players (key = index)
    case 15: w.u8(ctrl).addLe16(key); return out(67);
    case 49: w.u8(ctrl).u16(key); return out(28);
    case 9: w.u16(key).neg8(ctrl); return out(44);
    case 4: w.sub8(ctrl).add16(key); return out(63);
    case 22: w.neg8(ctrl).le16(key); return out(27);
    case 51: w.add8(ctrl).add16(key); return out(53);
    case 46: w.add8(ctrl).add16(key); return out(10);
    case 47: w.u8(ctrl).addLe16(key); return out(64);
    // ---- use / cast
    case 16: case 50: if (!src) return undefined; w.neg8(ctrl).addLe16(code === 50 ? c.selfIndex : key).add16(src.item).addLe16(src.slot).i32(src.hash); return out(48);
    case 20: if (!src) return undefined; w.sub8(ctrl).add16(src.item).inverse32(src.hash).addLe16(src.slot).add16(key); return out(60);
    case 44: if (!src) return undefined; w.i32(src.hash).u16(key).le16(q).u16(s).u16(src.item).addLe16(src.slot).neg8(ctrl); return out(62);
    case 57: if (!src) return undefined; w.addLe16(s).le16(q).add16(src.item).le32(src.hash).le16(src.slot); return out(18);
    case 58: if (!src) return undefined; w.neg8(ctrl).add16(src.slot).u16(s).addLe16(q).le16(key).inverse32(src.hash).add16(src.item); return out(29);
    case 3: if (!src) return undefined; w.i32(s).addLe16(src.item).add16(src.slot).addLe16(e.item).le16(q).le32(src.hash); return out(70);
    // ---- movement
    case 60: w.u8(ctrl).add16(q).u16(s); return out(39);
    case 17: w.le16(s).u16(q); return out(26);
    // ---- examine (key / aux = id)
    case 1006: w.u16(e.aux ?? key); return out(75);
    case 1009: w.u16(key); return out(68);
    case 1011: w.u16(key); return out(16);
    // ---- widgets (key = op number)
    case 59: if (key < 1 || key > 5) return undefined; w.i32(s).add16(q).addLe16(e.item); return out(IF_OPS_LOW[key - 1]);
    case 1007: if (key < 6 || key > 10) return undefined; w.i32(s).add16(q).addLe16(e.item); return out(IF_OPS_HIGH[key - 6]);
    case 11: w.addLe16(q).inverse32(s); return out(11);
    default: return undefined; // 19 (select target), 1003 (Cancel), world-map ops, unknown codes
  }
}
