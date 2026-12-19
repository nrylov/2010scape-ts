/*
 * Ported from 2010scape-client src/interfaces/math.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import type { ScriptStacks } from './vm';

/** Java's narrowing double-to-int conversion saturates; bitwise |0 does not. */
function narrow(value: number): number {
  return Number.isNaN(value) ? 0 : Math.max(-2147483648, Math.min(2147483647, Math.trunc(value)));
}
function divide(a: number, b: number): number {
  if (!b) throw new Error('Integer division by zero');
  return Math.trunc(a / b) | 0;
}
/** Native 623 arithmetic 4000–4018. Modern OSRS additions are intentionally separate. */
export function executeMath(opcode: number, stack: ScriptStacks, random: () => number = Math.random): boolean {
  if (opcode < 4000 || opcode > 4018) return false;
  const pop = () => stack.popInt(), push = (value: number) => stack.pushInt(value);
  if (opcode === 4004 || opcode === 4005) {
    const bound = pop(), sample = random();
    if (!(sample >= 0 && sample < 1)) throw new Error('Invalid random sample');
    push(narrow(sample * (opcode === 4005 ? (bound + 1) | 0 : bound))); return true;
  }
  if (opcode === 4006) {
    const x = pop(), x1 = pop(), x0 = pop(), y1 = pop(), y0 = pop();
    push(y0 + divide(Math.imul((y1 - y0) | 0, (x - x0) | 0), (x1 - x0) | 0)); return true;
  }
  if (opcode === 4018) {
    const c = BigInt(pop()), b = BigInt(pop()), a = BigInt(pop());
    if (!b) throw new Error('Integer division by zero');
    push(Number(BigInt.asIntN(32, a * c / b))); return true;
  }
  const b = pop(), a = pop();
  switch (opcode) {
    case 4000: push(a + b); break;
    case 4001: push(a - b); break;
    case 4002: push(Math.imul(a, b)); break;
    case 4003: push(divide(a, b)); break;
    case 4007: { const x = BigInt(a); push(Number(BigInt.asIntN(32, x + x * BigInt(b) / 100n))); break; }
    case 4008: push(a | (1 << b)); break;
    case 4009: push(a & ~(1 << b)); break;
    case 4010: push(a & (1 << b) ? 1 : 0); break;
    case 4011: if (!b) throw new Error('Integer remainder by zero'); push(a % b); break;
    case 4012: push(a === 0 ? 0 : narrow(Math.pow(a, b))); break;
    case 4013: push(a === 0 ? 0 : b === 0 ? 2147483647 : narrow(Math.pow(a, 1 / b))); break;
    case 4014: push(a & b); break;
    case 4015: push(a | b); break;
    case 4016: push(Math.min(a, b)); break;
    case 4017: push(Math.max(a, b)); break;
  }
  return true;
}
