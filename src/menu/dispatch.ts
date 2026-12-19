/** The single menu dispatcher: sends the packet of an entry (packets.ts) and reports click feedback (R81). */
import { baseAction } from './actions.ts';
import type { MenuEntry } from './model.ts';
import { encodeEntry, type TargetSource } from './packets.ts';

export interface DispatchContext {
  send(opcode: number, body: Uint8Array): void;
  ctrl(): boolean;
  source(): TargetSource | undefined;
  selfIndex(): number;
  /** Click cross: yellow for Face here / use on tile / scene Walk here, red for every other packet-sending action. */
  feedback?(kind: 'yellow' | 'red', entry: MenuEntry): void;
  /** Destination flag for Walk here. */
  onWalk?(x: number, y: number): void;
}

const YELLOW = new Set([17, 57, 60]);

/** Runs a scene entry: external entries call their own `run`, everything else is encoded and sent. Returns true when a packet went out. */
export function dispatchEntry(e: MenuEntry, c: DispatchContext): boolean {
  if (e.run) { e.run(); return false; }
  const code = baseAction(e.action);
  const packet = encodeEntry(e, { ctrl: c.ctrl(), source: c.source(), selfIndex: c.selfIndex() });
  if (!packet) return false;
  if (code === 60) c.onWalk?.(e.q, e.s);
  c.feedback?.(YELLOW.has(code) ? 'yellow' : 'red', e);
  c.send(packet.opcode, packet.body);
  return true;
}
