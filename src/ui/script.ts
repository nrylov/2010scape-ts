/*
 * Ported from 2010scape-client src/interfaces/script.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
/** Revision-623 ClientScript format. Adapted from 2010scape/src/cache/clientscript.ts (AGPL-3.0-only). */
import { Reader } from './binary';

export interface ClientScript {
  id: number;
  name: string | null;
  intLocals: number;
  stringLocals: number;
  intArgs: number;
  stringArgs: number;
  opcodes: number[];
  intOperands: number[];
  stringOperands: (string | null)[];
  switches: Map<number, number>[];
}

export function decodeClientScript(id: number, data: Uint8Array): ClientScript {
  if (data.length < 16) throw new Error(`Script ${id}: truncated header`);
  const tail = new Reader(data.subarray(data.length - 2));
  const trailer = tail.u16(), end = data.length - 2 - trailer - 12;
  if (trailer < 1 || end < 1) throw new Error(`Script ${id}: invalid trailer`);
  const metadata = new Reader(data.subarray(end, data.length - 2));
  const count = metadata.i32();
  if (count < 1 || count > 1_000_000 || count > Math.floor(end / 3)) throw new Error(`Script ${id}: invalid instruction count`);
  const script: ClientScript = {
    id, name: null,
    intLocals: metadata.u16(), stringLocals: metadata.u16(), intArgs: metadata.u16(), stringArgs: metadata.u16(),
    opcodes: [], intOperands: [], stringOperands: [], switches: [],
  };
  if (script.intArgs > script.intLocals || script.stringArgs > script.stringLocals) throw new Error(`Script ${id}: arguments exceed locals`);
  for (let n = metadata.u8(); n > 0; n--) {
    const entries = metadata.u16(), table = new Map<number, number>();
    for (let entry = 0; entry < entries; entry++) {
      const key = metadata.i32(), offset = metadata.i32();
      if (table.has(key)) throw new Error(`Script ${id}: duplicate switch key`);
      table.set(key, offset);
    }
    script.switches.push(table);
  }
  if (metadata.remaining !== 0) throw new Error(`Script ${id}: trailing metadata`);
  const code = new Reader(data.subarray(0, end));
  script.name = code.data[0] === 0 ? (code.u8(), null) : code.text();
  while (code.remaining) {
    const opcode = code.u16();
    script.opcodes.push(opcode);
    script.stringOperands.push(opcode === 3 ? code.text() : null);
    script.intOperands.push(opcode === 3 ? 0 : opcode < 100 && opcode !== 21 && opcode !== 38 && opcode !== 39 ? code.i32() : code.u8());
  }
  if (script.opcodes.length !== count) throw new Error(`Script ${id}: decoded ${script.opcodes.length} of ${count} instructions`);
  for (let pc = 0; pc < count; pc++) {
    const op = script.opcodes[pc], operand = script.intOperands[pc];
    const offsets = [6, 7, 8, 9, 10, 31, 32].includes(op) ? [operand] : op === 51 ? [...(script.switches[operand] ?? (() => { throw new Error(`Script ${id}: missing switch table`); })()).values()] : [];
    if (offsets.some(offset => pc + 1 + offset < 0 || pc + 1 + offset >= count)) throw new Error(`Script ${id}: branch outside code at ${pc}`);
  }
  return script;
}

export interface ScriptCache { files(archive: number, group: number): Promise<Map<number, Uint8Array>>; }
/** Archive 12, group = script ID. No modern-OSRS opcode substitutions. */
export class ScriptRepository {
  private readonly scripts = new Map<number, Promise<ClientScript>>();
  constructor(private readonly cache: ScriptCache, private readonly capacity = 1024) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw new Error('Invalid script cache capacity');
  }
  load(id: number): Promise<ClientScript> {
    if (!Number.isSafeInteger(id) || id < 0) return Promise.reject(new Error('Invalid script ID'));
    let result = this.scripts.get(id);
    if (result) { this.scripts.delete(id); this.scripts.set(id, result); return result; }
    result = (async () => {
      const bytes = (await this.cache.files(12, id)).get(0);
      if (!bytes) throw new Error(`Script ${id} is absent`);
      return decodeClientScript(id, bytes);
    })();
    if (this.scripts.size >= this.capacity) this.scripts.delete(this.scripts.keys().next().value!);
    this.scripts.set(id, result);
    result.catch(() => { if (this.scripts.get(id) === result) this.scripts.delete(id); });
    return result;
  }
}
