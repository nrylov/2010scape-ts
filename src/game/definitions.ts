/** Adapted from project-authored 2010scape cache/types.ts, AGPL-3.0-only. */
import { Reader } from './shared/binary.ts';

export type Params = Map<number, number | string>;

function params(r: Reader): Params {
  const out: Params = new Map();
  for (let n = r.u8(); n--;) {
    const isString = r.u8() === 1;
    const key = (r.u8() << 16) | (r.u8() << 8) | r.u8();
    out.set(key, isString ? r.text() : r.i32());
  }
  return out;
}

const u16n = (r: Reader) => { const v = r.u16(); return v === 0xffff ? -1 : v; };

/** Item type (cache index 19). Decoder: client oba. */
export interface ItemType {
  id: number;
  name: string;
  value: number;
  stackable: boolean;
  /** Native opcode 65: eligible for Grand Exchange trading. */
  exchangeable: boolean;
  members: boolean;
  options: (string | null)[];        // inventory options 1-5
  groundOptions: (string | null)[];
  maleModel: number; femaleModel: number;
  noteId: number; noteTemplate: number;
  lendId: number; lendTemplate: number;
  team: number;
  /** 2D sprite zoom (opcode 4), used to size items in dialogue boxes. */
  zoom: number;
  params: Params;
}

export function decodeItemType(id: number, data: Uint8Array): ItemType {
  const r = new Reader(data);
  const t: ItemType = {
    id, name: 'null', value: 1, stackable: false, exchangeable: false, members: false,
    options: [null, null, null, null, 'Drop'], groundOptions: [null, null, 'Take', null, null],
    maleModel: -1, femaleModel: -1, noteId: -1, noteTemplate: -1, lendId: -1, lendTemplate: -1, team: 0, zoom: 2000,
    params: new Map(),
  };
  for (;;) {
    const op = r.u8();
    if (op === 0) return t;
    if (op === 2) t.name = r.text();
    else if (op === 11) t.stackable = true;
    else if (op === 12) t.value = r.i32();
    else if (op === 16) t.members = true;
    else if (op === 23) t.maleModel = r.u16();
    else if (op === 25) t.femaleModel = r.u16();
    else if (op >= 30 && op < 35) { const s = r.text(); t.groundOptions[op - 30] = s.toLowerCase() === 'hidden' ? null : s; }
    else if (op >= 35 && op < 40) { const s = r.text(); t.options[op - 35] = s.toLowerCase() === 'hidden' ? null : s; }
    else if (op === 4) t.zoom = r.u16();
    else if (op === 97) t.noteId = r.u16();
    else if (op === 98) t.noteTemplate = r.u16();
    else if (op === 115) t.team = r.u8();
    else if (op === 121) t.lendId = r.u16();
    else if (op === 122) t.lendTemplate = r.u16();
    else if (op === 249) t.params = params(r);
    else if ([1, 5, 6, 7, 8, 18, 24, 26, 78, 79, 90, 91, 92, 93, 95, 110, 111, 112].includes(op)) r.u16();
    else if (op === 65) t.exchangeable = true;
    else if (op === 40 || op === 41) r.take(r.u8() * 4);
    else if (op === 42) r.take(r.u8());
    else if (op === 96 || op === 113 || op === 114) r.u8();
    else if (op >= 100 && op < 110) r.take(4);
    else if (op === 125 || op === 126) r.take(3);
    else if (op >= 127 && op <= 130) r.take(3);
    else if (op === 132) r.take(r.u8() * 2);
    else throw new Error(`Item ${id}: unknown opcode ${op}`);
  }
}

/** NPC type (cache index 18). Decoder: client rb. */
export interface NpcType {
  id: number;
  name: string;
  size: number;
  combatLevel: number;
  options: (string | null)[];
  varbit: number; varp: number; transforms: number[] | null;
  walkMask: number;
  params: Params;
}

export function decodeNpcType(id: number, data: Uint8Array): NpcType {
  const r = new Reader(data);
  const t: NpcType = {
    id, name: 'null', size: 1, combatLevel: -1, options: [null, null, null, null, null],
    varbit: -1, varp: -1, transforms: null, walkMask: 0, params: new Map(),
  };
  for (;;) {
    const op = r.u8();
    if (op === 0) return t;
    if (op === 1) r.take(r.u8() * 2);
    else if (op === 2) t.name = r.text();
    else if (op === 12) t.size = r.u8();
    else if ((op >= 30 && op < 35) || (op >= 150 && op < 155)) {
      const s = r.text();
      t.options[op - (op >= 150 ? 150 : 30)] = s.toLowerCase() === 'hidden' ? null : s;
    }
    else if (op === 95) t.combatLevel = r.u16();
    else if (op === 106 || op === 118) {
      t.varbit = u16n(r);
      t.varp = u16n(r);
      const fallback = op === 118 ? u16n(r) : -1;
      const n = r.u8();
      t.transforms = Array.from({ length: n + 1 }, () => u16n(r));
      t.transforms.push(fallback);
    }
    else if (op === 119) t.walkMask = r.u8();
    else if (op === 249) t.params = params(r);
    else if (op === 40 || op === 41 || op === 121) r.take(r.u8() * 4);
    else if (op === 42) r.take(r.u8());
    else if (op === 60 || op === 160) r.take(r.u8() * 2);
    else if ([93, 99, 107, 109, 111, 141, 143, 158, 159, 162].includes(op)) { /* flags */ }
    else if ([97, 98, 102, 103, 114, 122, 123, 127, 137, 138, 139, 142].includes(op)) r.take(2);
    else if ([100, 101, 125, 128, 140, 163].includes(op)) r.u8();
    else if (op === 113 || op === 155 || op === 164) r.take(4);
    else if (op === 134) r.take(9);
    else if (op === 135 || op === 136) r.take(3);
    else throw new Error(`NPC ${id}: unknown opcode ${op}`);
  }
}
