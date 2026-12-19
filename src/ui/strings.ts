/*
 * Ported from 2010scape-client src/interfaces/strings.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import type { ScriptStacks } from './vm';
export interface ScriptStringServices { female(): boolean; }
/** String operations whose behavior is independent of font metrics and language collation. */
export function executeStrings(opcode: number, _: boolean, stack: ScriptStacks, services: ScriptStringServices): boolean {
  const pop = () => stack.popInt(), push = (v: number) => stack.pushInt(v), text = () => {
    const value = stack.popString(); if (value === null) throw new Error('Null script string'); return value;
  }, string = (value: string | null) => stack.pushString(value);
  switch (opcode) {
    case 4100: { const value = pop(); string(`${stack.popString()}${value}`); return true; }
    case 4101: { const b = stack.popString(), a = stack.popString(); string(`${a}${b}`); return true; }
    case 4102: { const value = pop(); string(`${stack.popString()}${value >= 0 ? '+' : ''}${value}`); return true; }
    case 4103: string(text().toLowerCase()); return true;
    case 4104: {
      const date = new Date((pop() + 11745) * 86400000);
      string(`${date.getUTCDate()}-${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][date.getUTCMonth()]}-${date.getUTCFullYear()}`); return true;
    }
    case 4105: { const female = stack.popString(), male = stack.popString(); string(services.female() ? female : male); return true; }
    case 4106: string(String(pop())); return true;
    case 4110: { const second = stack.popString(), first = stack.popString(); string(pop() === 1 ? first : second); return true; }
    case 4111: string(text().replace(/[<>]/g, ch => ch === '<' ? '<lt>' : '<gt>')); return true;
    case 4112: { const value = pop(); if (value === -1) throw new Error('Null script character'); string(`${stack.popString()}${String.fromCharCode(value)}`); return true; }
    case 4113: { const ch = pop() & 65535; push(ch >= 32 && ch <= 126 || ch >= 160 && ch <= 255 || ch === 0x20ac || ch === 0x152 || ch === 0x2014 || ch === 0x153 || ch === 0x178 ? 1 : 0); return true; }
    case 4114: { const ch = pop() & 65535; push(ch >= 48 && ch <= 57 || ch >= 65 && ch <= 90 || ch >= 97 && ch <= 122 ? 1 : 0); return true; }
    case 4115: { const ch = pop() & 65535; push(ch >= 65 && ch <= 90 || ch >= 97 && ch <= 122 ? 1 : 0); return true; }
    case 4116: { const ch = pop() & 65535; push(ch >= 48 && ch <= 57 ? 1 : 0); return true; }
    case 4117: push(stack.popString()?.length ?? 0); return true;
    case 4118: {
      const end = pop(), start = pop(), value = text();
      if (start < 0 || end > value.length || start > end) throw new Error('Script substring bounds');
      string(value.slice(start,end)); return true;
    }
    case 4119: { let inTag = false, result = ''; for (const ch of text()) { if (ch === '<') inTag = true; else if (ch === '>') inTag = false; else if (!inTag) result += ch; } string(result); return true; }
    case 4120: { const start = pop(), character = pop(), value = text(); push(character < 0 || character > 0x10ffff ? -1 : value.indexOf(String.fromCodePoint(character),start)); return true; }
    case 4121: { const start = pop(), needle = text(), value = text(); push(value.indexOf(needle,start)); return true; }
    case 4122: case 4123: { const character = String.fromCharCode(pop()); const result = opcode === 4122 ? character.toLowerCase() : character.toUpperCase(); push(result.length === 1 ? result.charCodeAt(0) : character.charCodeAt(0)); return true; }
    default: return false;
  }
}
