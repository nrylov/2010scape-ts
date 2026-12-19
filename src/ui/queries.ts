/*
 * Ported from 2010scape-client src/interfaces/queries.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import type { ScriptStacks } from './vm';
import { InterfaceConfigs } from './config';
export interface InterfaceGameQueries {
  cycle(): number;
  inventory(id: number, alternate: boolean): readonly ({id: number; amount: number} | null)[] | undefined;
  level(id: number): number;
  baseLevel(id: number): number;
  experience(id: number): number;
  position(): {x: number; y: number; plane: number};
  members(): boolean;
  rights(): number;
  worldId(): number;
  runEnergy(): number;
  weight(): number;
  /** Native display mode: 1 fixed, 2 resizable, 3 fullscreen. */
  displayMode(): number;
  /** SignLink's restricted-applet flag; controls native external-link affordances. */
  restrictedApplet(): boolean;
  worldFlags(): number;
  accountCredit(): number;
  messageType(index: number): number;
}
export class InterfaceQueries {
  constructor(private readonly config: InterfaceConfigs, private readonly game: InterfaceGameQueries) {}
  async execute(opcode: number, _: boolean, stack: ScriptStacks): Promise<boolean> {
    const pop = () => stack.popInt(), push = (value: number) => stack.pushInt(value), game = this.game;
    if ([3301,3302,3303,3313,3314,3315].includes(opcode)) {
      const value = pop(), id = pop(), operation = opcode >= 3313 ? opcode - 12 : opcode;
      const items = game.inventory(id,opcode >= 3313) ?? [];
      if (operation === 3301) push(items[value]?.id ?? -1);
      else if (operation === 3302) push(items[value]?.amount ?? 0);
      else push(value === -1 ? 0 : items.reduce((sum,item) => item?.id === value ? sum + item.amount | 0 : sum,0));
      return true;
    }
    switch (opcode) {
      case 3300: push(game.cycle()); return true;
      case 3304: push(await this.config.inventorySize(pop())); return true;
      case 3305: push(game.level(pop())); return true;
      case 3306: push(game.baseLevel(pop())); return true;
      case 3307: push(game.experience(pop())); return true;
      case 3308: { const p = game.position(); push(p.plane << 28 | p.x << 14 | p.y); return true; }
      case 3309: push(pop() >>> 14 & 16383); return true;
      case 3310: push(pop() >> 28); return true;
      case 3311: push(pop() & 16383); return true;
      case 3312: push(game.members() ? 1 : 0); return true;
      case 3316: { const rights = game.rights(); push(rights >= 2 ? rights : 0); return true; }
      case 3318: push(game.worldId()); return true;
      case 3321: push(game.runEnergy()); return true;
      case 3322: push(game.weight()); return true;
      case 5306: push(game.displayMode()); return true;
      case 5004: push(game.messageType(pop())); return true;
      case 6510: push(game.worldFlags()); return true;
      case 6910: push(game.accountCredit()); return true;
      case 5420: push(game.restrictedApplet() ? 0 : 1); return true;
      case 3400: {
        const key = pop(), type = await this.config.enumeration(pop());
        if (type.valueType !== 115) throw new Error('Native enum is not string-valued');
        stack.pushString(type.values.get(key) as string ?? type.defaultString); return true;
      }
      case 3408: {
        const key = pop(), id = pop(), valueType = pop(), keyType = pop(), type = await this.config.enumeration(id);
        if (keyType !== type.keyType || valueType !== type.valueType) throw new Error('Native enum type mismatch');
        if (valueType === 115) stack.pushString(type.values.get(key) as string ?? type.defaultString);
        else push(type.values.get(key) as number ?? type.defaultInt);
        return true;
      }
      case 3409: {
        const value = pop(), id = pop(), valueType = pop(), type = await this.config.enumeration(id);
        if (type.valueType !== valueType) throw new Error('Native enum type mismatch');
        push([...type.values.values()].includes(value) ? 1 : 0); return true;
      }
      case 3410: {
        const id = pop(), value = stack.popString(), type = await this.config.enumeration(id);
        if (type.valueType !== 115) throw new Error('Native enum is not string-valued');
        push([...type.values.values()].includes(value ?? '') ? 1 : 0); return true;
      }
      case 3411: push((await this.config.enumeration(pop())).values.size); return true;
      default: return false;
    }
  }
}
