/** The single menu dispatcher: sends the packet of an entry (packets.ts) and reports click feedback (R81). */
import { baseAction, GROUND_ACTIONS, NPC_ACTIONS, PLAYER_ACTIONS } from './actions.ts';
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
  /**
   * Walk-then-act entries (client `uba.a` -> `pea.a` / `bm.a`): the server walks to the target, the client only sets the destination flag
   * (path end: ON the item tile for ground items, next to the entity for NPCs/players).
   */
  onApproach?(kind: 'ground' | 'npc' | 'player', a: number, b: number): void;
}

const YELLOW = new Set([17, 57, 60]);
/** Ground-item op1..5 and use/cast-on-ground-item (key = item, q/s = tile). */
const APPROACH_GROUND: ReadonlySet<number> = new Set([...GROUND_ACTIONS, 58]);
/** NPC op1..5 and use/cast-on-NPC (key = index). */
const APPROACH_NPC: ReadonlySet<number> = new Set([...NPC_ACTIONS, 20]);
/** Player op1..8 and use/cast-on-player (key = index; Use-on-self stays put). */
const APPROACH_PLAYER: ReadonlySet<number> = new Set([...PLAYER_ACTIONS, 16]);

/** Runs a scene entry: external entries call their own `run`, everything else is encoded and sent. Returns true when a packet went out. */
export function dispatchEntry(e: MenuEntry, c: DispatchContext): boolean {
  if (e.run) { e.run(); return false; }
  const code = baseAction(e.action);
  const packet = encodeEntry(e, { ctrl: c.ctrl(), source: c.source(), selfIndex: c.selfIndex() });
  if (!packet) return false;
  if (code === 60) c.onWalk?.(e.q, e.s);
  c.feedback?.(YELLOW.has(code) ? 'yellow' : 'red', e);
  c.send(packet.opcode, packet.body); // the original queues the action packet first, then runs the path-finder that sets the flag
  if (APPROACH_GROUND.has(code)) c.onApproach?.('ground', e.q, e.s);
  else if (APPROACH_NPC.has(code)) c.onApproach?.('npc', e.key, 0);
  else if (APPROACH_PLAYER.has(code)) c.onApproach?.('player', e.key, 0);
  return true;
}
