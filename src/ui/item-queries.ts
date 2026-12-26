/*
 * Ported from 2010scape-client src/interfaces/item-queries.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import { decodeItemType, type ItemType } from './items';
import { forWorld } from '../defs/membersObject';
import type { ScriptCache } from './script';
import type { ScriptStacks } from './vm';
/** Item definition queries used by native inventory/bank scripts. */
export class InterfaceItems {
  private readonly definitions = new Map<number,Promise<ItemType>>();
  constructor(private readonly cache: ScriptCache, private readonly members: () => boolean = () => true) {}
  definition(id: number): Promise<ItemType> {
    if (!Number.isInteger(id) || id < 0 || id > 65535) return Promise.reject(new Error('Invalid native item ID'));
    let value = this.definitions.get(id); if (value) return value;
    value = this.load(id,new Set());
    if (this.definitions.size >= 256) this.definitions.delete(this.definitions.keys().next().value!);
    this.definitions.set(id,value); value.catch(() => { if (this.definitions.get(id) === value) this.definitions.delete(id); }); return value;
  }
  private async load(id: number, seen: Set<number>): Promise<ItemType> {
    if (seen.has(id) || seen.size >= 16) throw new Error('Cyclic native item variant'); seen.add(id);
    const bytes = (await this.cache.files(19,id >>> 8)).get(id & 255);
    if (!bytes) throw new Error(`Native item ${id} is absent`);
    const item = decodeItemType(id,bytes);
    if (item.noteTemplate !== -1 && item.noteId !== -1) {
      const base = await this.load(item.noteId,seen); item.name = base.name; item.members = base.members; item.value = base.value; item.stackable = true;
    } else if (item.lendTemplate !== -1 && item.lendId !== -1) {
      const base = await this.load(item.lendId,seen); item.name = base.name; item.members = base.members; item.value = 0;
      item.options = [...base.options.slice(0,4),'Discard']; item.groundOptions = [...base.groundOptions]; item.params = new Map(base.params); item.team = base.team;
    }
    return item;
  }
  async execute(opcode: number, _: boolean, stack: ScriptStacks): Promise<boolean> {
    if (opcode < 4200 || opcode > 4207) return false;
    const option = opcode === 4201 || opcode === 4202 ? stack.popInt() : 0;
    const id = stack.popInt(), item = forWorld(await this.definition(id), this.members());
    switch (opcode) {
      case 4200: stack.pushString(item.name); break;
      case 4201: stack.pushString(option >= 1 && option <= 5 ? item.groundOptions[option - 1] ?? '' : ''); break;
      case 4202: stack.pushString(option >= 1 && option <= 5 ? item.options[option - 1] ?? '' : ''); break;
      case 4203: stack.pushInt(item.value); break;
      case 4204: stack.pushInt(item.stackable ? 1 : 0); break;
      case 4205: stack.pushInt(item.noteTemplate === -1 && item.noteId >= 0 ? item.noteId : id); break;
      case 4206: stack.pushInt(item.noteTemplate >= 0 && item.noteId >= 0 ? item.noteId : id); break;
      case 4207: stack.pushInt(item.members ? 1 : 0); break;
    }
    return true;
  }
}
