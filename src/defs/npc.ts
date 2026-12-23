/**
 * The single NPC definition decoder (client class `rb`, method `a(boolean,int,un)`, revision 623; opcode table verified
 * against local/reference/623-clean-cfr/rb.java). Shared by the menu (src/menu/defs.ts) and the actor renderer
 * (src/render/actors/defs.ts). Field names follow the meaning of each opcode; client field names are in the comments.
 *
 * Revision 623 has no opcodes 13-18 (animations come from the BAS set via opcode 127); the client ignores an unknown
 * opcode without consuming bytes, but the cache never contains one, so an unknown opcode is treated as corrupt data.
 */

export type NpcParam = string | number;

export interface NpcType {
  id: number;
  name: string;
  /** Opcode 1 (U): body model ids, 65535 -> -1. */
  models: number[];
  /** Opcode 60 (n): head/chat-head model ids. */
  headModels: number[];
  /** Opcode 12 (qb): tile size as stored (the client uses it unclamped; menus clamp to 1..16). */
  size: number;
  /** Options 1-5 from opcodes 30-34 (ub); opcodes 150-154 are the members-only slots and are cleared on free worlds. */
  options: (string | null)[];
  /** Opcodes 40 / 41 (A,w / hb,d): [from, to] colour and texture replacement pairs. */
  recolors: [number, number][]; retextures: [number, number][];
  /** Opcode 42 (F): palette indices for recolour slots. */
  recolorPalette: number[] | null;
  /** Opcode 93 (eb=false): hidden on the minimap. */
  minimapVisible: boolean;
  /** Opcode 142 (ob): map function (config 36) drawn on the minimap instead of the yellow dot, -1 = dot. */
  mapFunction: number;
  /** Opcode 125 (rb.g, signed byte, default 4): facing of a map-spawned NPC, ((g + 4) & 7) * 256 (RS 2048 units; og.b). */
  spawnDirection?: number;
  /** Opcode 95 (I): combat level, 0 = none. */
  level: number;
  /** Opcodes 97 / 98 (x / lb): horizontal / vertical resize, 128 = none. */
  resizeX: number; resizeY: number;
  /** Opcode 99 (L). */
  priorityRender: boolean;
  /** Opcode 100 (tb) ambient and 101 (D = 5 * byte) contrast, as signed bytes. */
  ambient: number; contrast: number;
  /** Opcode 102 (W) head icon, 103 (j) turn speed, 119 (mb), 122 (o), 123 (l), 125 (g), 138 (K), 139 (c). */
  headIcon: number; rotationSpeed: number; walkMask: number;
  /** Opcode 107 (X=false): no menu entries. */
  clickable: boolean;
  /** Opcode 109 (sb=false), 111 (ab=false), 141 (bb), 143 (C), 162 (B). */
  rotates: boolean; shadow: boolean; flag141: boolean; flag143: boolean; flag162: boolean;
  /** Opcode 113 (f,cb u16 pair) and 114 (Z,kb byte pair). */
  pair113: [number, number] | null; pair114: [number, number] | null;
  /** Opcode 121 (p): per-model [x,y,z] offsets keyed by model index. */
  modelOffsets: Map<number, [number, number, number]> | null;
  /** Opcode 127 (V): BAS (cache 2/32) render-animation id, -1 = none. */
  renderAnim: number;
  /** Opcodes 122 (o) / 139 (c): sprite group id of this NPC's own health bar / timer bar (-1 = use the render animation's, else the default). */
  hpBarSprite: number; timerBarSprite: number;
  /** Opcode 134: looping sound ids while standing, crawling, walking, running (R, yb, gb, ib; -1 = none) and their range in tiles (b); src/audio/ambient.ts. */
  sounds: [number, number, number, number]; soundRange: number;
  /** Opcode 140 (u): volume of those sounds, 255 = full. Opcode 162 (B, `flag162`): they are Vorbis samples. Opcode 164 (zb, m): random playback rate range, 256 = normal. */
  soundVolume: number; soundRate: [number, number];
  /** Opcodes 135 / 136 (fb,pb / q,r): per-option cursor override; opcode 137 (N): attack cursor; -1 = default. */
  cursors: number[]; attackCursor: number;
  /** Opcode 155 (h,P,e,S): light colour tint bytes. */
  tint: [number, number, number, number] | null;
  /** Opcodes 158 / 159 (J): 1 = Attack goes to the priority-by-level group (RuneScape default), 0 = ordinary. */
  priority: number;
  /** Opcode 160 (Q). */
  list160: number[] | null;
  /** Opcodes 128 (u8), 163 (z). */
  byte128: number; byte163: number;
  /** Opcodes 106 / 118: multi-form NPC. `transforms` has n + 2 entries; the last is the fallback (opcode 118's trailing u16, else -1). */
  varbit: number; varp: number; transforms: number[] | null;
  /** Opcode 249: parameters (key -> string | int). */
  params: Map<number, NpcParam> | null;
}

class Cur {
  pos = 0;
  constructor(readonly d: Uint8Array) {}
  u8() { if (this.pos >= this.d.length) throw new Error('Unterminated NPC definition'); return this.d[this.pos++]; }
  i8() { const v = this.u8(); return v > 127 ? v - 256 : v; }
  u16() { return (this.u8() << 8) | this.u8(); }
  i32() { return (this.u8() << 24) | (this.u8() << 16) | (this.u8() << 8) | this.u8(); }
  u24() { return (this.u8() << 16) | (this.u8() << 8) | this.u8(); }
  text() {
    let s = ''; for (let c; (c = this.u8()) !== 0;) s += String.fromCharCode(c);
    return s;
  }
}
const n16 = (v: number) => (v === 0xffff ? -1 : v);

/** Decodes one NPC definition. `members` clears the members-only options (150-154) as the client does on free worlds. */
export function decodeNpcType(id: number, data: Uint8Array, members = true): NpcType {
  const r = new Cur(data);
  const d: NpcType = {
    id, name: 'null', models: [], headModels: [], size: 1, options: [null, null, null, null, null], recolors: [], retextures: [], recolorPalette: null,
    minimapVisible: true, mapFunction: -1, level: 0, resizeX: 128, resizeY: 128, priorityRender: false, ambient: 0, contrast: 0, headIcon: -1, rotationSpeed: 32, walkMask: 0,
    clickable: true, rotates: true, shadow: true, flag141: false, flag143: false, flag162: false, pair113: null, pair114: null, modelOffsets: null,
    renderAnim: -1, hpBarSprite: -1, timerBarSprite: -1, sounds: [-1, -1, -1, -1], soundRange: 0, cursors: [-1, -1, -1, -1, -1], attackCursor: -1, tint: null, priority: -1, list160: null,
    byte128: 0, byte163: 0, soundVolume: 255, soundRate: [256, 256], varbit: -1, varp: -1, transforms: null, params: null,
  };
  for (;;) {
    const op = r.u8();
    if (op === 0) break;
    if (op === 1) { const n = r.u8(); d.models = []; for (let i = 0; i < n; i++) d.models.push(n16(r.u16())); }
    else if (op === 2) d.name = r.text();
    else if (op === 12) d.size = r.u8();
    else if (op >= 30 && op < 35) d.options[op - 30] = r.text();
    else if (op === 40) { const n = r.u8(); d.recolors = []; for (let i = 0; i < n; i++) d.recolors.push([r.u16(), r.u16()]); }
    else if (op === 41) { const n = r.u8(); d.retextures = []; for (let i = 0; i < n; i++) d.retextures.push([r.u16(), r.u16()]); }
    else if (op === 42) { const n = r.u8(); d.recolorPalette = []; for (let i = 0; i < n; i++) d.recolorPalette.push(r.i8()); }
    else if (op === 60) { const n = r.u8(); d.headModels = []; for (let i = 0; i < n; i++) d.headModels.push(r.u16()); }
    else if (op === 93) d.minimapVisible = false;
    else if (op === 95) d.level = r.u16();
    else if (op === 97) d.resizeX = r.u16();
    else if (op === 98) d.resizeY = r.u16();
    else if (op === 99) d.priorityRender = true;
    else if (op === 100) d.ambient = r.i8();
    else if (op === 101) d.contrast = 5 * r.i8();
    else if (op === 102) d.headIcon = r.u16();
    else if (op === 103) d.rotationSpeed = r.u16();
    else if (op === 106 || op === 118) {
      d.varbit = n16(r.u16()); d.varp = n16(r.u16());
      const fallback = op === 118 ? n16(r.u16()) : -1;
      const n = r.u8(); const list: number[] = [];
      for (let i = 0; i <= n; i++) list.push(n16(r.u16()));
      list.push(fallback);
      d.transforms = list;
    }
    else if (op === 107) d.clickable = false;
    else if (op === 109) d.rotates = false;
    else if (op === 111) d.shadow = false;
    else if (op === 113) d.pair113 = [r.u16(), r.u16()];
    else if (op === 114) d.pair114 = [r.u8(), r.u8()];
    else if (op === 119) d.walkMask = r.u8();
    else if (op === 121) {
      d.modelOffsets = new Map();
      for (let n = r.u8(); n > 0; n--) { const idx = r.u8(); d.modelOffsets.set(idx, [r.u8(), r.u8(), r.u8()]); }
    }
    else if (op === 122) d.hpBarSprite = r.u16();
    else if (op === 139) d.timerBarSprite = r.u16();
    else if (op === 142) d.mapFunction = n16(r.u16());
    else if (op === 123 || op === 138) r.u16();
    else if (op === 125) d.spawnDirection = (r.u8() << 24) >> 24;
    else if (op === 127) d.renderAnim = n16(r.u16());
    else if (op === 128) d.byte128 = r.u8();
    else if (op === 134) { d.sounds = [n16(r.u16()), n16(r.u16()), n16(r.u16()), n16(r.u16())]; d.soundRange = r.u8(); }
    else if (op === 135 || op === 136) { const idx = r.u8(), cur = n16(r.u16()); if (idx < 5) d.cursors[idx] = cur; }
    else if (op === 137) d.attackCursor = n16(r.u16());
    else if (op === 140) d.soundVolume = r.u8();
    else if (op === 141) d.flag141 = true;
    else if (op === 143) d.flag143 = true;
    else if (op >= 150 && op < 155) { const t = r.text(); d.options[op - 150] = members ? t : null; }
    else if (op === 155) d.tint = [r.i8(), r.i8(), r.i8(), r.i8()];
    else if (op === 158) d.priority = 1;
    else if (op === 159) d.priority = 0;
    else if (op === 160) { const n = r.u8(); d.list160 = []; for (let i = 0; i < n; i++) d.list160.push(r.u16()); }
    else if (op === 162) d.flag162 = true;
    else if (op === 163) d.byte163 = r.u8();
    else if (op === 164) d.soundRate = [r.u16(), r.u16()];
    else if (op === 249) {
      d.params ??= new Map();
      for (let n = r.u8(); n > 0; n--) { const str = r.u8() === 1; const key = r.u24(); d.params.set(key, str ? r.text() : r.i32()); }
    }
    else throw new Error(`NPC ${id}: unsupported opcode ${op} at byte ${r.pos - 1}`);
  }
  if (d.priority === -1) d.priority = 1; // rb.a(int) for the RuneScape game
  return d;
}

/** Index into a transform list: varbit if set, else varp; out of range or -1 -> the last (fallback) entry. */
export function npcTransformIndex(t: Pick<NpcType, 'varbit' | 'varp' | 'transforms'>, varbit: (id: number) => number, varp: (id: number) => number): number {
  const list = t.transforms!;
  let v = -1;
  if (t.varbit !== -1) v = varbit(t.varbit); else if (t.varp !== -1) v = varp(t.varp);
  return v < 0 || v >= list.length - 1 || list[v] === -1 ? list[list.length - 1] : list[v];
}
