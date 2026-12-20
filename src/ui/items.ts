/*
 * Native 623 item definitions (cache index 19). Merged from 2010scape-client src/actors/items.ts
 * (decodeItemDefinition) and src/game/definitions.ts (decodeItemType), project-authored, AGPL-3.0-only.
 */
import { Reader } from './binary';
import type { ScriptCache } from './script';

export type ItemParams = Map<number, number | string>;
/** Display geometry used by interface item components (zoom/rotation/offset). */
export interface ItemDefinition {
  id: number; name: string; modelId: number;
  zoom: number; rotationX: number; rotationY: number; rotationZ: number; offsetX: number; offsetY: number;
  resizeX: number; resizeY: number; resizeZ: number; ambient: number; contrast: number;
  recolorFrom: number[]; recolorTo: number[]; retextureFrom: number[]; retextureTo: number[];
  noteId: number; noteTemplate: number; lendId: number; lendTemplate: number;
  /** op 11 (client oba.xb): stack counts are drawn on the icon in the "stackable only" quantity mode */
  stackable: boolean;
  /** ops 100-109: count thresholds and the item drawn from that count on (client oba.lb / oba.A), 10 slots */
  countAt: number[]; countItem: number[];
  /** op 42 (client oba.zb): recolour targets are entries of the fixed 256-colour table, not literal HSL values */
  recolorPalette: number[] | null;
  /** ops 90-93: chat-head models worn by male / female players (head, head2) */
  maleHead: number[]; femaleHead: number[];
  /** ops 23-26,78,79 are not needed for icons; kept out. */
}
/** Gameplay-facing item fields used by script queries. */
export interface ItemType {
  id: number; name: string; value: number; stackable: boolean; exchangeable: boolean; members: boolean;
  options: (string | null)[]; groundOptions: (string | null)[];
  maleModel: number; femaleModel: number; noteId: number; noteTemplate: number; lendId: number; lendTemplate: number;
  team: number; zoom: number; params: ItemParams;
}
const none = (v: number) => (v === 0xffff ? -1 : v);
const i8 = (r: Reader) => (r.u8() << 24) >> 24;

export function decodeItemDefinition(id: number, data: Uint8Array): ItemDefinition {
  const r = new Reader(data);
  const d: ItemDefinition = {
    id, name: 'null', modelId: -1, zoom: 2000, rotationX: 0, rotationY: 0, rotationZ: 0, offsetX: 0, offsetY: 0,
    resizeX: 128, resizeY: 128, resizeZ: 128, ambient: 0, contrast: 0,
    recolorFrom: [], recolorTo: [], retextureFrom: [], retextureTo: [], noteId: -1, noteTemplate: -1, lendId: -1, lendTemplate: -1,
    stackable: false, countAt: [], countItem: [], recolorPalette: null, maleHead: [], femaleHead: [],
  };
  for (;;) {
    const op = r.u8();
    if (op === 0) return d;
    if (op === 1) d.modelId = none(r.u16());
    else if (op === 2) d.name = r.text();
    else if (op === 4) d.zoom = r.u16();
    else if (op === 5) d.rotationX = r.u16();
    else if (op === 6) d.rotationY = r.u16();
    else if (op === 7) { const v = r.u16(); d.offsetX = v > 32767 ? v - 65536 : v; }
    else if (op === 8) { const v = r.u16(); d.offsetY = v > 32767 ? v - 65536 : v; }
    else if (op === 95) d.rotationZ = r.u16();
    else if (op === 11) d.stackable = true;
    else if (op === 16 || op === 65) { /* flags */ }
    else if (op === 12) r.take(4);
    else if (op === 90 || op === 92) { const v = none(r.u16()); if (v !== -1) d.maleHead.push(v); }
    else if (op === 91 || op === 93) { const v = none(r.u16()); if (v !== -1) d.femaleHead.push(v); }
    else if ([23, 25, 24, 26, 78, 79].includes(op)) r.u16();
    else if (op >= 30 && op <= 39) r.text();
    else if (op === 40 || op === 41) {
      const count = r.u8();
      const from = op === 40 ? d.recolorFrom : d.retextureFrom, to = op === 40 ? d.recolorTo : d.retextureTo;
      for (let i = 0; i < count; i++) { from.push(r.u16()); to.push(r.u16()); }
    }
    else if (op === 42) { const n = r.u8(); d.recolorPalette = Array.from(r.take(n), v => v); }
    else if (op >= 100 && op <= 109) { d.countItem[op - 100] = none(r.u16()); d.countAt[op - 100] = r.u16(); }
    else if (op === 110) d.resizeX = r.u16();
    else if (op === 111) d.resizeY = r.u16();
    else if (op === 112) d.resizeZ = r.u16();
    else if (op === 113) d.ambient = i8(r);
    else if (op === 114) d.contrast = i8(r) * 5;
    else if (op === 96 || op === 115) r.u8();
    else if (op === 97) d.noteId = none(r.u16());
    else if (op === 98) d.noteTemplate = none(r.u16());
    else if (op === 121) d.lendId = none(r.u16());
    else if (op === 122) d.lendTemplate = none(r.u16());
    else if (op === 125 || op === 126 || (op >= 127 && op <= 130)) r.take(3);
    else if (op === 132) r.take(r.u8() * 2);
    else if (op === 134) r.u8();
    else if ([139, 140, 148, 149].includes(op)) r.u16();
    else if (op === 249) {
      for (let n = r.u8(); n > 0; n--) { const isString = r.u8() === 1; r.take(3); if (isString) r.text(); else r.take(4); }
    }
    else throw new Error(`Item ${id}: unsupported opcode ${op}`);
  }
}

function params(r: Reader): ItemParams {
  const out: ItemParams = new Map();
  for (let n = r.u8(); n--;) {
    const isString = r.u8() === 1;
    const key = (r.u8() << 16) | (r.u8() << 8) | r.u8();
    out.set(key, isString ? r.text() : r.i32());
  }
  return out;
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
    else if (op === 125 || op === 126 || (op >= 127 && op <= 130)) r.take(3);
    else if (op === 132) r.take(r.u8() * 2);
    else throw new Error(`Item ${id}: unknown opcode ${op}`);
  }
}

export class ItemModels {
  private readonly cache = new Map<number, Promise<ItemDefinition>>();
  constructor(private readonly files: ScriptCache) {}
  definition(id: number): Promise<ItemDefinition> {
    let v = this.cache.get(id);
    if (!v) {
      v = (async () => {
        const bytes = (await this.files.files(19, id >>> 8)).get(id & 0xff);
        if (!bytes) throw new Error(`Item ${id} is missing from cache index 19`);
        return decodeItemDefinition(id, bytes);
      })();
      this.cache.set(id, v);
    }
    return v;
  }
}
