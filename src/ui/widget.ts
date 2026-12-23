/*
 * Ported from 2010scape-client src/interfaces/widget.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
/** Native 623 interface definitions. Based on 2010scape's project-authored interface decoder (AGPL-3.0-only), retaining presentation and input fields. */
import { Reader } from './binary';
import type { ScriptCache } from './script';

export type WidgetHook = readonly (number | string)[];
export interface WidgetDefinition {
  id: number; version: number; type: number; name: string | null; contentType: number;
  rawX: number; rawY: number; rawWidth: number; rawHeight: number;
  widthMode: number; heightMode: number; xMode: number; yMode: number;
  parent: number; hidden: boolean; noClickThrough: boolean;
  scrollWidth: number; scrollHeight: number;
  colour: number; transparency: number; filled: boolean;
  sprite: number; spriteAngle: number; tiled: boolean; spriteAlpha: boolean;
  outline: number; shadow: number; flipVertical: boolean; flipHorizontal: boolean;
  model: number; modelFlags: number; modelOffsetX: number; modelOffsetY: number; modelOffsetZ: number;
  modelAngleX: number; modelAngleY: number; modelAngleZ: number; modelZoom: number;
  animation: number; modelWidth: number; modelHeight: number;
  font: number; text: string; lineHeight: number; textAlignX: number; textAlignY: number; textShadow: boolean; maxLines: number;
  lineWidth: number; lineDirection: boolean;
  settings: number; keyBindings: Map<number, { key: number; modifier: number; rate: number }>;
  opBase: string; options: string[]; cursors: Map<number, number>; /** Client `K`: text of the Continue (pause) entry; null = default "Continue". */ pauseText: string | null;
  dragDeadZone: number; dragDeadTime: number; dragRenderBehavior: number; /** Client `Xc`: verb of the target-mode ("Use") entry; blank = no entry (R61c). */ targetVerb: string;
  targetId: number; targetOverCursor: number; targetLeaveCursor: number; mouseOverCursor: number;
  params: Map<number, number | string>;
  /** Slots follow the native binary order; names for the last slots require dispatch verification. */
  hooks: (WidgetHook | null)[];
  triggers: (readonly number[] | null)[];
}
const signed16 = (r: Reader) => r.u16() << 16 >> 16;
const signed8 = (r: Reader) => r.u8() << 24 >> 24;
const nullable16 = (r: Reader) => { const value = r.u16(); return value === 65535 ? -1 : value; };
const medium = (r: Reader) => r.u8() << 16 | r.u16();

/** Native defaults, also used by script-created children. */
export function createWidgetDefinition(id: number, type: number): WidgetDefinition {
  return {
    id, version: -1, type, name: null,
    contentType: 0, rawX: 0, rawY: 0, rawWidth: 0, rawHeight: 0,
    widthMode: 0, heightMode: 0, xMode: 0, yMode: 0,
    parent: -1, hidden: false, noClickThrough: false, scrollWidth: 0, scrollHeight: 0,
    colour: 0, transparency: 0, filled: false,
    sprite: -1, spriteAngle: 0, tiled: false, spriteAlpha: false, outline: 0, shadow: 0, flipVertical: false, flipHorizontal: false,
    model: -1, modelFlags: 0, modelOffsetX: 0, modelOffsetY: 0, modelOffsetZ: 0, modelAngleX: 0, modelAngleY: 0, modelAngleZ: 0, modelZoom: 100,
    animation: -1, modelWidth: 0, modelHeight: 0,
    font: -1, text: '', lineHeight: 0, textAlignX: 0, textAlignY: 0, textShadow: false, maxLines: 0,
    lineWidth: 1, lineDirection: false,
    settings: 0, keyBindings: new Map(), opBase: '', options: [], cursors: new Map(), pauseText: null,
    dragDeadZone: 0, dragDeadTime: 0, dragRenderBehavior: 0, targetVerb: '', targetId: -1, targetOverCursor: -1, targetLeaveCursor: -1, mouseOverCursor: -1,
    params: new Map(), hooks: [], triggers: [],
  };
}

export function decodeWidget(group: number, file: number, data: Uint8Array): WidgetDefinition {
  if (![group, file].every(id => Number.isInteger(id) && id >= 0 && id <= 65535)) throw new Error('Invalid widget ID');
  const r = new Reader(data), version = r.u8();
  let type = r.u8(), name: string | null = null;
  if (type & 128) { type &= 127; name = r.text(); }
  if (![0, 3, 4, 5, 6, 9].includes(type)) throw new Error(`Unsupported native widget type ${type}`);
  const w = createWidgetDefinition(group << 16 | file, type);
  Object.assign(w, {
    version: version === 255 ? -1 : version, name,
    contentType: r.u16(), rawX: signed16(r), rawY: signed16(r), rawWidth: r.u16(), rawHeight: r.u16(),
    widthMode: signed8(r), heightMode: signed8(r), xMode: signed8(r), yMode: signed8(r),
  });
  const parent = r.u16(); w.parent = parent === 65535 ? -1 : group << 16 | parent;
  const flags = r.u8(); w.hidden = !!(flags & 1); if (w.version >= 0) w.noClickThrough = !!(flags & 2);
  switch (type) {
    case 0:
      w.scrollWidth = r.u16(); w.scrollHeight = r.u16();
      if (w.version < 0) w.noClickThrough = r.u8() === 1;
      break;
    case 5: {
      w.sprite = r.i32(); w.spriteAngle = r.u16(); const flags = r.u8(); w.tiled = !!(flags & 1); w.spriteAlpha = !!(flags & 2);
      w.transparency = r.u8(); w.outline = r.u8(); w.shadow = r.i32(); w.flipVertical = r.u8() === 1; w.flipHorizontal = r.u8() === 1; w.colour = r.i32();
      break;
    }
    case 6:
      w.model = nullable16(r); w.modelFlags = r.u8();
      if (w.modelFlags & 1) {
        w.modelOffsetX = signed16(r); w.modelOffsetY = signed16(r);
        w.modelAngleX = r.u16(); w.modelAngleY = r.u16(); w.modelAngleZ = r.u16(); w.modelZoom = r.u16();
      } else if (w.modelFlags & 2) {
        w.modelOffsetX = signed16(r); w.modelOffsetY = signed16(r); w.modelOffsetZ = signed16(r);
        w.modelAngleX = r.u16(); w.modelAngleY = r.u16(); w.modelAngleZ = r.u16(); w.modelZoom = signed16(r);
      }
      w.animation = nullable16(r);
      if (w.widthMode) w.modelWidth = r.u16();
      if (w.heightMode) w.modelHeight = r.u16();
      break;
    case 4:
      w.font = nullable16(r); w.text = r.text(); w.lineHeight = r.u8(); w.textAlignX = r.u8(); w.textAlignY = r.u8(); w.textShadow = r.u8() === 1;
      w.colour = r.i32(); w.transparency = r.u8(); if (w.version >= 0) w.maxLines = r.u8();
      break;
    case 3: w.colour = r.i32(); w.filled = r.u8() === 1; w.transparency = r.u8(); break;
    case 9: w.lineWidth = r.u8(); w.colour = r.i32(); w.lineDirection = r.u8() === 1; break;
  }
  w.settings = medium(r);
  // n.java: 12-bit repeat rate (4095 = -1, every cycle), then the Jagex key code (n.x) and the modifier mask (n.Yb)
  for (let start = r.u8(); start; start = r.u8()) {
    const slot = (start >>> 4) - 1, rate = (start << 8 | r.u8()) & 4095;
    if (slot < 0 || slot >= 11 || w.keyBindings.has(slot)) throw new Error('Invalid widget key binding');
    const key = signed8(r), modifier = signed8(r);
    w.keyBindings.set(slot, { key, modifier, rate: rate === 4095 ? -1 : rate });
  }
  w.opBase = r.text();
  const ops = r.u8(), cursorCount = ops >>> 4;
  for (let count = ops & 15; count; count--) w.options.push(r.text());
  if (cursorCount > 2) throw new Error('Unsupported widget cursor bank');
  for (let count = 0; count < cursorCount; count++) w.cursors.set(r.u8(), r.u16());
  w.pauseText = r.text() || null;
  w.dragDeadZone = r.u8(); w.dragDeadTime = r.u8(); w.dragRenderBehavior = r.u8(); w.targetVerb = r.text();
  if ((w.settings >>> 11 & 127) !== 0) { w.targetId = nullable16(r); w.targetOverCursor = nullable16(r); w.targetLeaveCursor = nullable16(r); }
  if (w.version >= 0) {
    w.mouseOverCursor = nullable16(r);
    for (let count = r.u8(); count; count--) w.params.set(medium(r), r.i32());
    for (let count = r.u8(); count; count--) {
      const key = medium(r);
      if (r.u8() !== 0) throw new Error('Invalid widget string parameter marker');
      w.params.set(key, r.text());
    }
  }
  for (let slot = 0; slot < 21; slot++) {
    if (slot === 10 && w.version < 0) { w.hooks.push(null); continue; }
    const count = r.u8();
    if (!count) { w.hooks.push(null); continue; }
    const args: (number | string)[] = [];
    for (let i = 0; i < count; i++) {
      const kind = r.u8();
      if (kind === 0) args.push(r.i32());
      else if (kind === 1) args.push(r.text());
      else throw new Error('Invalid widget hook argument type');
    }
    if (typeof args[0] !== 'number') throw new Error('Invalid widget hook script ID');
    w.hooks.push(args);
  }
  for (let slot = 0; slot < 5; slot++) {
    const count = r.u8(); w.triggers.push(count ? Array.from({ length: count }, () => r.i32()) : null);
  }
  if (r.remaining) throw new Error(`Widget ${group}:${file}: ${r.remaining} trailing bytes`);
  return w;
}

/** Decoded archive-3 definitions only. Session mutations belong to widget instances. */
export class WidgetRepository {
  private readonly groups = new Map<number, Promise<ReadonlyMap<number, WidgetDefinition>>>();
  constructor(private readonly cache: ScriptCache) {}
  group(id: number): Promise<ReadonlyMap<number, WidgetDefinition>> {
    if (!Number.isInteger(id) || id < 0 || id > 65535) return Promise.reject(new Error('Invalid interface ID'));
    let result = this.groups.get(id);
    if (!result) {
      result = this.cache.files(3, id).then(files => new Map([...files].map(([file, bytes]) => [file, decodeWidget(id, file, bytes)])));
      if (this.groups.size >= 64) this.groups.delete(this.groups.keys().next().value!);
      this.groups.set(id, result);
      result.catch(() => { if (this.groups.get(id) === result) this.groups.delete(id); });
    }
    return result;
  }
}
