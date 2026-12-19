/*
 * Ported from 2010scape-client src/interfaces/events.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import { Reader } from './binary';
import type { ScriptInvocation } from './vm';
import type { WidgetHook } from './widget';

export interface WidgetEventContext {
  mouseX: number; mouseY: number; operation: number;
  source: { id: number; child: number } | null;
  target: { id: number; child: number } | null;
  keyCode: number; keyChar: number; opBase: string;
}
/** Translate native hook sentinels after coordinates have been mapped into the game viewport.
 * Desktop pointer, touch, and keyboard dispatch share this exact contract.
 */
export function widgetInvocation(hook: WidgetHook, event: WidgetEventContext): ScriptInvocation {
  if (typeof hook[0] !== 'number' || hook[0] < 0) throw new Error('Invalid widget script');
  const magic = new Map([
    [-2147483647, event.mouseX], [-2147483646, event.mouseY], [-2147483645, event.source?.id ?? -1],
    [-2147483644, event.operation], [-2147483643, event.source?.child ?? -1], [-2147483642, event.target?.id ?? -1],
    [-2147483641, event.target?.child ?? -1], [-2147483640, event.keyCode], [-2147483639, event.keyChar],
  ]);
  const ints: number[] = [], strings: string[] = [];
  for (const argument of hook.slice(1)) {
    if (typeof argument === 'number') ints.push(magic.get(argument) ?? argument);
    else strings.push(argument === 'event_opbase' ? event.opBase : argument);
  }
  return { script: hook[0], ints, strings };
}

/** Packet 79 includes an interface verification word and reverse-ordered typed arguments. Only s denotes a string; native type tags such as I and d are integers. */
export function decodeScriptPacket(bytes: Uint8Array): { verification: number; invocation: ScriptInvocation } {
  const r = new Reader(bytes), verification = r.u16(), signature = r.text();
  if (signature.length > 1000) throw new Error('Invalid native script signature');
  const args: (number | string)[] = Array(signature.length);
  for (let i = signature.length - 1; i >= 0; i--) args[i] = signature[i] === 's' ? r.text() : r.i32();
  const script = r.i32();
  if (script < 0 || r.remaining) throw new Error('Invalid native script packet');
  return { verification, invocation: { script, ints: args.filter((arg): arg is number => typeof arg === 'number'), strings: args.filter((arg): arg is string => typeof arg === 'string') } };
}
