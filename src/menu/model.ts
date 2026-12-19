/**
 * The one right-click menu entry model (client class `rm`) and the pure list operations of the original client:
 * Cancel entry (R1), append with cap (R2), final reorder (R5) and default entry (R6). No DOM, no session.
 */
import type { WidgetInstance } from '../ui/state';
import { Action, TARGET_ACTIONS } from './actions.ts';

export interface MenuEntry {
  /** Option text, e.g. "Attack" (rm.x). */
  option: string;
  /** Target text with colour tags, e.g. `<col=ffff00>Chicken<col=c0ff00> (level: 1)` (rm.m). */
  target: string;
  /** Action code (rm.p), see actions.ts. */
  action: number;
  /** Key (rm.r): entity index, loc/ground item id, widget op number. */
  key: number;
  /** Param A (rm.q): tile x for scene entries, component slot for widget entries. */
  q: number;
  /** Param B (rm.s): tile y for scene entries, packed component id for widget entries. */
  s: number;
  /** Item id (rm.u): widget item, -1 for none. */
  item: number;
  /** Cursor sprite id, -1 = default (rm.w). */
  cursor: number;
  /** False only for the greyed player line (rm.k). */
  selectable: boolean;
  /** Entry belongs to another plane (rm.o). */
  otherPlane: boolean;
  /** Extra id: transformed NPC definition id for NPC Examine (client `Ab`, resolved at dispatch). */
  aux?: number;
  widget?: WidgetInstance;
  /** Runs the entry instead of the built-in dispatch (plugin entries, scene entries bound to a dispatcher). */
  run?: () => void;
}

export const MAX_ENTRIES = 500;

export function makeEntry(p: Partial<MenuEntry> & Pick<MenuEntry, 'option' | 'action'>): MenuEntry {
  return { target: '', key: 0, q: 0, s: 0, item: -1, cursor: -1, selectable: true, otherPlane: false, ...p };
}

export const cancelEntry = (): MenuEntry => makeEntry({ option: 'Cancel', action: Action.Cancel });

/** Entry text as drawn and hovered: `option target`, or just the option (rt.a). */
export const entryText = (e: Pick<MenuEntry, 'option' | 'target'>) => (e.target ? `${e.option} ${e.target}` : e.option);

/**
 * vd.h:94-112. Entries with code >= 1000 keep insertion order at the bottom; of the rest, the "Use/Cast X -> Y" ones
 * go to the top. Input and result are in insertion order (index 0 = bottom row = Cancel, last = top row = default).
 */
export function finalizeMenu(entries: readonly MenuEntry[]): MenuEntry[] {
  const low: MenuEntry[] = [], a: MenuEntry[] = [], b: MenuEntry[] = [];
  for (const e of entries) (e.action >= 1000 ? low : TARGET_ACTIONS.has(e.action) ? b : a).push(e);
  return [...low, ...a, ...b];
}

/** The default (left-click) entry: the last one when anything besides Cancel exists (R6). */
export function defaultEntry(entries: readonly MenuEntry[]): MenuEntry | undefined {
  return entries.length > 1 ? entries[entries.length - 1] : undefined;
}
