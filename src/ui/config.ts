/*
 * Ported from 2010scape-client src/interfaces/config.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
/** Native enum/varbit/inventory definitions; adapted from project-authored 2010scape cache decoders (AGPL-3.0-only). */
import { Reader } from './binary';
import type { ScriptCache } from './script';
export interface NativeEnum { keyType: number; valueType: number; defaultString: string | null; defaultInt: number; values: Map<number, number | string>; }
export interface NativeVarbit { varp: number; lsb: number; msb: number; }
function typeTag(value: number) {
  if (!value) throw new Error('Invalid native enum type tag');
  if ([129,141,143,144,157].includes(value)) return 63;
  return new TextDecoder('windows-1252').decode(Uint8Array.of(value)).charCodeAt(0);
}
function ended(r: Reader) { if (r.remaining) throw new Error('Trailing native config data'); }
export function decodeNativeEnum(bytes: Uint8Array): NativeEnum {
  const r = new Reader(bytes), value: NativeEnum = { keyType: 0, valueType: 0, defaultString: 'null', defaultInt: 0, values: new Map() };
  for (;;) {
    const opcode = r.u8();
    if (!opcode) { ended(r); return value; }
    switch (opcode) {
      case 1: value.keyType = typeTag(r.u8()); break; case 2: value.valueType = typeTag(r.u8()); break;
      case 3: value.defaultString = r.text(); break; case 4: value.defaultInt = r.i32(); break;
      case 5: case 6:
        for (let count = r.u16(); count; count--) { const key = r.i32(); value.values.set(key, opcode === 5 ? r.text() : r.i32()); }
        break;
      default: throw new Error(`Unsupported native enum opcode ${opcode}`);
    }
  }
}
export function decodeNativeVarbit(bytes: Uint8Array): NativeVarbit {
  const r = new Reader(bytes); let value: NativeVarbit = { varp: -1, lsb: 0, msb: 0 };
  for (;;) {
    const opcode = r.u8();
    if (!opcode) { ended(r); if (value.varp < 0 || value.msb > 31 || value.lsb > value.msb) throw new Error('Invalid native varbit'); return value; }
    if (opcode !== 1) throw new Error(`Unsupported native varbit opcode ${opcode}`);
    value = { varp: r.u16(), lsb: r.u8(), msb: r.u8() };
  }
}
export function extractVarbit(definition: NativeVarbit, value: number) {
  const bits = definition.msb - definition.lsb + 1;
  return value >>> definition.lsb & (bits === 32 ? -1 : (1 << bits) - 1);
}
export function replaceVarbit(definition: NativeVarbit, varp: number, value: number) {
  const bits = definition.msb - definition.lsb + 1, maximum = bits === 32 ? -1 : (1 << bits) - 1;
  // The native VM resets out-of-range values to zero rather than truncating them into the bit field.
  if (value < 0 || value > maximum) value = 0;
  const mask = maximum << definition.lsb;
  return varp & ~mask | value << definition.lsb & mask;
}
export class InterfaceConfigs {
  private readonly entries = new Map<string, Promise<unknown>>();
  constructor(private readonly cache: ScriptCache) {}
  private remember<T>(key: string, load: () => Promise<T>): Promise<T> {
    let result = this.entries.get(key) as Promise<T> | undefined;
    if (result) { this.entries.delete(key); this.entries.set(key, result); return result; }
    result = load(); if (this.entries.size >= 1024) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, result); result.catch(() => { if (this.entries.get(key) === result) this.entries.delete(key); }); return result;
  }
  private async file(archive: number, group: number, file: number) {
    const bytes = (await this.cache.files(archive,group)).get(file);
    if (!bytes) throw new Error(`Missing native config ${archive}:${group}:${file}`); return bytes;
  }
  enumeration(id: number) {
    if (!Number.isInteger(id) || id < 0) return Promise.reject(new Error('Invalid enum ID'));
    return this.remember(`e${id}`, async () => decodeNativeEnum(await this.file(17,id >>> 8,id & 255)));
  }
  varbit(id: number) {
    if (!Number.isInteger(id) || id < 0) return Promise.reject(new Error('Invalid varbit ID'));
    return this.remember(`v${id}`, async () => decodeNativeVarbit(await this.file(22,id >>> 10,id & 1023)));
  }
  inventorySize(id: number) {
    return this.remember(`i${id}`, async () => {
      const bytes = (await this.cache.files(2,5)).get(id);
      if (!bytes) return 0; // The native inventory-type loader constructs an empty definition when absent.
      const r = new Reader(bytes); let size = 0;
      for (;;) { const opcode = r.u8(); if (!opcode) { ended(r); return size; } if (opcode !== 2) throw new Error(`Unsupported inventory-type opcode ${opcode}`); size = r.u16(); }
    });
  }
}
