/**
 * Definitions needed by the effect renderers, decoded from the 623 cache:
 *  - spot animations / projectile graphics (cache archive 21, group id >> 8, file id & 255 in revision 623; the 634 layout is archive 2 group 13), client class `lca`, opcodes as in `lca.a(int, un, byte)`;
 *  - the parts of an item definition (archive 19) that decide how its model looks on the ground, client class `oba` (`oba.a(int, r, int, jaa, int, wt, int, int, int)`).
 */
import { SceneReader } from '../scene/binary.ts';

export interface SpotAnim {
  id: number;
  /** model id (opcode 1) */
  model: number;
  /** sequence id (opcode 2), -1 = none */
  seq: number;
  /** horizontal / vertical scale, 128 = 1 (opcodes 4 / 5: `lca.f` scales x and z, `lca.l` scales y) */
  scaleXZ: number; scaleY: number;
  /** quarter-turn rotation in degrees, 0 / 90 / 180 / 270 (opcode 6) */
  rotation: number;
  /** added to the model ambient 64 / contrast 850 (opcodes 7, 8) */
  ambient: number; contrast: number;
  recolor: [number, number][]; retexture: [number, number][];
  /** ground-orientation mode (`lca.p`, opcodes 9, 11-16); not applied */
  orient: number;
  /** opcode 10 (lca.i): the actor does not walk while its sequence plays, if the sequence's movement precedence is 0 */
  holds?: boolean;
}

export function decodeSpotAnim(id: number, data: Uint8Array): SpotAnim {
  const r = new SceneReader(data);
  const d: SpotAnim = { id, model: -1, seq: -1, scaleXZ: 128, scaleY: 128, rotation: 0, ambient: 0, contrast: 0, recolor: [], retexture: [], orient: 0 };
  for (;;) {
    const op = r.u8();
    if (op === 0) return d;
    if (op === 1) d.model = r.u16();
    else if (op === 2) { d.seq = r.u16(); if (d.seq === 0xffff) d.seq = -1; }
    else if (op === 4) d.scaleXZ = r.u16();
    else if (op === 5) d.scaleY = r.u16();
    else if (op === 6) d.rotation = r.u16();
    else if (op === 7) d.ambient = r.u8();
    else if (op === 8) d.contrast = r.u8();
    else if (op === 9) d.orient = 3;
    else if (op === 10) d.holds = true;
    else if (op === 11) d.orient = 1;
    else if (op === 12) d.orient = 4;
    else if (op === 13) d.orient = 5;
    else if (op === 14) { d.orient = 2; r.u8(); }
    else if (op === 15) { d.orient = 3; r.u16(); }
    else if (op === 16) { d.orient = 3; r.i32(); }
    else if (op === 40) { for (let n = r.u8(); n > 0; n--) d.recolor.push([r.u16(), r.u16()]); }
    else if (op === 41) { for (let n = r.u8(); n > 0; n--) d.retexture.push([r.u16(), r.u16()]); }
    else throw new Error(`spot animation ${id}: opcode ${op}`);
  }
}

export interface GroundItemDef {
  id: number;
  model: number;
  stackable: boolean;
  value: number;
  /** resize 128 = 1 (opcodes 110 / 111 / 112 = `oba.n` / `mb` / `vb`) */
  resizeX: number; resizeY: number; resizeZ: number;
  ambient: number; contrast: number;
  recolor: [number, number][]; retexture: [number, number][];
  /** (item id, minimum count) pairs, opcodes 100..109: a stack of at least `count` is drawn as that item */
  stackModels: { model: number; count: number }[];
  noteId: number; noteTemplate: number;
}

export function decodeGroundItem(id: number, data: Uint8Array): GroundItemDef {
  const r = new SceneReader(data);
  const d: GroundItemDef = { id, model: -1, stackable: false, value: 1, resizeX: 128, resizeY: 128, resizeZ: 128, ambient: 0, contrast: 0, recolor: [], retexture: [], stackModels: [], noteId: -1, noteTemplate: -1 };
  const none = (v: number) => (v === 0xffff ? -1 : v);
  for (;;) {
    const op = r.u8();
    if (op === 0) return d;
    if (op === 1) d.model = r.u16();
    else if (op === 2) r.text();
    else if (op === 11) d.stackable = true;
    else if (op === 12) d.value = r.i32();
    else if (op === 40) { for (let n = r.u8(); n > 0; n--) d.recolor.push([r.u16(), r.u16()]); }
    else if (op === 41) { for (let n = r.u8(); n > 0; n--) d.retexture.push([r.u16(), r.u16()]); }
    else if (op === 42) r.take(r.u8());
    else if (op >= 100 && op < 110) { const m = r.u16(), c = r.u16(); d.stackModels.push({ model: m, count: c }); }
    else if (op === 110) d.resizeX = r.u16();
    else if (op === 111) d.resizeY = r.u16();
    else if (op === 112) d.resizeZ = r.u16();
    else if (op === 113) d.ambient = r.i8();
    else if (op === 114) d.contrast = r.i8() * 5;
    else if (op === 97) d.noteId = none(r.u16());
    else if (op === 98) d.noteTemplate = none(r.u16());
    else if ([4, 5, 6, 7, 8, 18, 23, 24, 25, 26, 78, 79, 90, 91, 92, 93, 95, 121, 122, 139, 140, 148, 149].includes(op)) r.u16();
    else if (op === 16 || op === 65) { /* flags */ }
    else if (op >= 30 && op < 40) r.text();
    else if (op === 96 || op === 115 || op === 134) r.u8();
    else if (op === 125 || op === 126 || (op >= 127 && op <= 130)) r.take(3);
    else if (op === 132) r.take(r.u8() * 2);
    else if (op === 249) { for (let n = r.u8(); n > 0; n--) { const isString = r.u8() === 1; r.take(3); if (isString) r.text(); else r.take(4); } }
    else throw new Error(`item ${id}: opcode ${op}`);
  }
}

/**
 * Item whose model a stack of `amount` draws (`oba.a(int)`: opcodes 100..109 name other item ids; the last threshold reached wins), or -1 for the item itself.
 * The variant is then drawn as a single item.
 */
export function stackVariant(d: GroundItemDef, amount: number): number {
  let item = -1;
  if (d.stackModels.length && amount > 1) for (const s of d.stackModels) if (amount >= s.count && s.count !== 0) item = s.model;
  return item;
}
