/*
 * Ported from 2010scape-client src/interfaces/vm.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import type { ClientScript } from './script';

export interface ScriptVariables {
  getVarp(id: number): number;
  setVarp(id: number, value: number): void;
  getVarbit(id: number): number | Promise<number>;
  setVarbit(id: number, value: number): void | Promise<void>;
  getVarc(id: number): number;
  setVarc(id: number, value: number): void;
  getVarcString(id: number): string | null;
  setVarcString(id: number, value: string | null): void;
}
export interface ScriptStacks {
  popInt(): number;
  pushInt(value: number): void;
  popString(): string | null;
  pushString(value: string | null): void;
}
export interface ScriptInvocation {
  script: number;
  ints?: readonly number[];
  strings?: readonly (string | null)[];
  signal?: AbortSignal;
  instructionLimit?: number;
}
export interface ScriptResult { instructions: number; ints: readonly number[]; strings: readonly (string | null)[]; }
export type OpcodeHandler = (opcode: number, secondaryWidget: boolean, stacks: ScriptStacks) => boolean | Promise<boolean>;
export class ScriptExecutionError extends Error {
  constructor(readonly scriptId: number, readonly pc: number, readonly opcode: number, readonly frames: readonly number[], cause: unknown) {
    super(`ClientScript ${scriptId} pc ${pc} opcode ${opcode}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = 'ScriptExecutionError';
  }
}
/** Opcodes implemented directly by the VM switch (kept in step with it; the audit reads this). */
export const CORE_OPCODES: ReadonlySet<number> = new Set([0,1,2,3,6,7,8,9,10,21,25,27,31,32,33,34,35,36,37,38,39,40,42,43,44,45,46,47,48,51]);
interface Frame { script: ClientScript; pc: number; ints: number[]; strings: (string | null)[]; }

/** Native 623 core interpreter. Extended commands must be implemented explicitly: unsupported commands fail, never become no-ops. */
export class ClientScriptVm {
  /** Debug hook (headless tools only): called before every instruction. */
  static debugStep?: (script: number, pc: number, opcode: number, operand: number) => void;
  private running = false;
  private readonly arrays: (Int32Array | undefined)[] = Array(5);
  constructor(
    private readonly load: (id: number) => Promise<ClientScript>,
    private readonly variables: ScriptVariables,
    private readonly extended?: OpcodeHandler,
  ) {}
  async run(invocation: ScriptInvocation): Promise<ScriptResult> {
    if (this.running) throw new Error('ClientScript events must run sequentially');
    const limit = invocation.instructionLimit ?? 100_000;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000_000) throw new Error('Invalid ClientScript instruction budget');
    this.running = true;
    let current: Frame | undefined, instructions = 0;
    const frames: Frame[] = [], ints: number[] = [], strings: (string | null)[] = [];
    const index = (value: number, length: number) => { if (!Number.isInteger(value) || value < 0 || value >= length) throw new Error(`Index ${value} outside ${length}`); return value; };
    const stacks: ScriptStacks = {
      popInt() { if (!ints.length) throw new Error('Integer stack underflow'); return ints.pop()!; },
      pushInt(value) { if (!Number.isFinite(value) || ints.length >= 1000) throw new Error('Invalid integer stack push'); ints.push(value | 0); },
      popString() { if (!strings.length) throw new Error('String stack underflow'); return strings.pop()!; },
      pushString(value) { if (strings.length >= 1000 || value !== null && typeof value !== 'string') throw new Error('Invalid string stack push'); strings.push(value); },
    };
    const enter = (script: ClientScript, intArgs: readonly number[], stringArgs: readonly (string | null)[]): Frame => {
      // The original client (ot.a(jh, int)) copies the supplied arguments into locals sized by the script and never checks the counts:
      // missing ones stay 0 / null (a null option text clears the op), only an overflow of the locals fails (ArrayIndexOutOfBounds). Server scripts
      // such as the shop-side grid (CS2 150, 5 of 9 strings) depend on this.
      if (intArgs.length > script.intLocals || stringArgs.length > script.stringLocals) throw new Error(`Script ${script.id} requires ${script.intArgs} integer and ${script.stringArgs} string arguments (got ${intArgs.length}/${stringArgs.length}, locals ${script.intLocals}/${script.stringLocals})`);
      const frame = { script, pc: -1, ints: Array<number>(script.intLocals).fill(0), strings: Array<string | null>(script.stringLocals).fill(null) };
      intArgs.forEach((value, i) => { frame.ints[i] = value | 0; });
      stringArgs.forEach((value, i) => { frame.strings[i] = value; });
      return frame;
    };
    try {
      invocation.signal?.throwIfAborted();
      current = enter(await this.load(invocation.script), invocation.ints ?? [], invocation.strings ?? []);
      while (true) {
        invocation.signal?.throwIfAborted();
        if (++instructions > limit) throw new Error(`Instruction budget ${limit} exceeded`);
        if (instructions % 20000 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
        const frame = current, script = frame.script;
        index(++frame.pc, script.opcodes.length);
        const opcode = script.opcodes[frame.pc], operand = script.intOperands[frame.pc];
        ClientScriptVm.debugStep?.(script.id, frame.pc, opcode, operand);
        const v = this.variables;
        switch (opcode) {
          case 0: stacks.pushInt(operand); break;
          case 1: stacks.pushInt(v.getVarp(operand)); break;
          case 2: v.setVarp(operand, stacks.popInt()); break;
          case 3: stacks.pushString(script.stringOperands[frame.pc]); break;
          case 6: frame.pc += operand; break;
          case 7: case 8: case 9: case 10: case 31: case 32: {
            const b = stacks.popInt(), a = stacks.popInt();
            if (opcode === 7 ? a !== b : opcode === 8 ? a === b : opcode === 9 ? a < b : opcode === 10 ? a > b : opcode === 31 ? a <= b : a >= b) frame.pc += operand;
            break;
          }
          case 21: {
            const caller = frames.pop();
            if (!caller) return { instructions, ints, strings };
            current = caller; break;
          }
          case 25: { const value = v.getVarbit(operand); stacks.pushInt(value instanceof Promise ? await value : value); break; }
          case 27: { const done = v.setVarbit(operand, stacks.popInt()); if (done instanceof Promise) await done; break; }
          case 33: stacks.pushInt(frame.ints[index(operand, frame.ints.length)]); break;
          case 34: frame.ints[index(operand, frame.ints.length)] = stacks.popInt(); break;
          case 35: stacks.pushString(frame.strings[index(operand, frame.strings.length)]); break;
          case 36: frame.strings[index(operand, frame.strings.length)] = stacks.popString(); break;
          case 37: {
            if (operand < 0 || operand > strings.length) throw new Error('String join underflow');
            stacks.pushString(strings.splice(strings.length - operand).map(value => value ?? 'null').join('')); break;
          }
          case 38: stacks.popInt(); break;
          case 39: stacks.popString(); break;
          case 40: {
            if (frames.length >= 50) throw new Error('ClientScript call depth exceeded');
            const target = await this.load(operand);
            if (target.intArgs > ints.length || target.stringArgs > strings.length) throw new Error('Call argument stack underflow');
            const child = enter(target, ints.splice(ints.length - target.intArgs), strings.splice(strings.length - target.stringArgs));
            frames.push(frame); current = child; break;
          }
          case 42: stacks.pushInt(v.getVarc(operand)); break;
          case 43: v.setVarc(operand, stacks.popInt()); break;
          case 44: {
            const id = operand >>> 16, type = operand & 65535, length = stacks.popInt();
            index(id, this.arrays.length);
            if (length < 0 || length > 5000) throw new Error('Invalid script array length');
            this.arrays[id] = new Int32Array(length).fill(type === 105 ? 0 : -1); break;
          }
          case 45: {
            const array = this.arrays[index(operand, this.arrays.length)];
            if (!array) throw new Error('Undefined script array');
            stacks.pushInt(array[index(stacks.popInt(), array.length)]); break;
          }
          case 46: {
            const value = stacks.popInt(), at = stacks.popInt(), array = this.arrays[index(operand, this.arrays.length)];
            if (!array) throw new Error('Undefined script array');
            array[index(at, array.length)] = value; break;
          }
          case 47: stacks.pushString(v.getVarcString(operand) ?? 'null'); break;
          case 48: v.setVarcString(operand, stacks.popString()); break;
          case 51: {
            const table = script.switches[index(operand, script.switches.length)];
            frame.pc += table.get(stacks.popInt()) ?? 0; break;
          }
          default:
          {
            // Synchronous command families answer without a microtask hop (a quest list rebuild runs ~130k instructions).
            if (opcode < 100 || opcode >= 10000 || !this.extended) throw new Error('Unsupported native opcode');
            let handled = this.extended(opcode, operand === 1, stacks);
            if (handled instanceof Promise) handled = await handled;
            if (!handled) throw new Error('Unsupported native opcode');
          }
        }
      }
    } catch (cause) {
      if (!current) throw cause;
      throw new ScriptExecutionError(current.script.id, current.pc, current.script.opcodes[current.pc] ?? -1, frames.map(frame => frame.script.id), cause);
    } finally { this.running = false; }
  }
}
