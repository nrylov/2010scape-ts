/**
 * OSRS Mobile style hotkeys (docs/MOBILE-PLAN.md section 9a): five assignable slots, three saved layouts, and the toggle modes behind
 * them. The behaviour itself lives in the plugins (shift-drop, npc-info, ground-items, ground-markers); this module only switches them.
 * No DOM here: the shell draws the buttons.
 */
import type { PluginManager } from '../plugins/manager.ts';
import type { ShiftDropPlugin } from '../plugins/samples/shift-drop.ts';
import type { NpcInfoPlugin } from '../plugins/samples/npc-info.ts';
import type { GroundItemsPlugin } from '../plugins/samples/ground-items.ts';
import type { GroundMarkersPlugin } from '../plugins/samples/ground-markers.ts';
import type { SideTab } from '../plugins/api.ts';
import type { Glyph } from './icons.ts';

export type ModeId = 'tapdrop' | 'npc' | 'ground-edit' | 'tiles';
/** Plugin switches (stay on until switched off; not reset on leaving the world). */
export type ToggleId = 'ground-items' | 'tile-highlight';
export type HotkeyId = 'run' | ModeId | ToggleId | 'special' | 'quickprayer' | 'keyboard' | 'logout' | `tab:${SideTab}`;

/** The 623 side tabs in stone order (stone index = position), with the names players know them by. */
export const TAB_NAMES: readonly (readonly [SideTab, string])[] = [['Combat Styles', 'Combat'], ['Stats', 'Stats'], ['Quest List', 'Journal'], ['Achievements', 'Achievements'],
  ['Inventory', 'Inventory'], ['Worn Equipment', 'Equipment'], ['Prayer List', 'Prayer'], ['Magic Spellbook', 'Spellbook'], ['Objectives', 'Objectives'], ['Friends List', 'Friends'],
  ['Ignore List', 'Ignore'], ['Clan Chat', 'Clan chat'], ['Options', 'Settings'], ['Emotes', 'Emotes'], ['Music Player', 'Music'], ['Notes', 'Notes']];
export const stoneIndexOf = (tab: string) => TAB_NAMES.findIndex(([t]) => t === tab);

export interface HotkeyDef { id: HotkeyId; label: string; /** overlay-pack / code glyph; side tabs use the 623 stone icon instead */ glyph?: Glyph }
export const HOTKEYS: readonly HotkeyDef[] = [
  { id: 'run', label: 'Toggle run', glyph: 'run' },
  { id: 'tapdrop', label: 'Tap to drop', glyph: 'tapdrop' },
  { id: 'npc', label: 'NPC highlight', glyph: 'npc' },
  { id: 'ground-edit', label: 'Edit ground items', glyph: 'ground-edit' },
  { id: 'tiles', label: 'Tile markers', glyph: 'tiles' },
  { id: 'ground-items', label: 'Ground item labels', glyph: 'ground-items' },
  { id: 'tile-highlight', label: 'Tile highlighting', glyph: 'tiles' },
  { id: 'special', label: 'Special attack', glyph: 'special' },
  { id: 'quickprayer', label: 'Quick prayers', glyph: 'quickprayer' },
  { id: 'keyboard', label: 'Keyboard', glyph: 'keyboard' },
  { id: 'logout', label: 'Logout', glyph: 'logout' },
  ...TAB_NAMES.map(([tab, name]): HotkeyDef => ({ id: `tab:${tab}`, label: `Panel: ${name}` })),
];
export const hotkeyDef = (id: HotkeyId) => HOTKEYS.find(h => h.id === id)!;

export const SLOTS = 5, LAYOUTS = 3;
/** Layout 1 is the OSRS default row; 2 and 3 follow Jagex's suggested "bossing" and "skilling" layouts. */
export const DEFAULT_LAYOUTS: readonly (readonly HotkeyId[])[] = [
  ['run', 'tapdrop', 'npc', 'ground-edit', 'tiles'],
  ['run', 'special', 'tab:Prayer List', 'tab:Magic Spellbook', 'quickprayer'],
  ['tab:Inventory', 'tapdrop', 'tab:Clan Chat', 'tab:Magic Spellbook', 'ground-edit'],
];
export interface HotkeyPrefs { layouts: HotkeyId[][]; active: number; open: boolean }
export const HOTKEY_KEY = 'rs623-mobile-hotkeys';
/** Stored JSON merged over the defaults; anything unknown falls back to the default of its slot. */
export function parseHotkeys(raw: string | null | undefined): HotkeyPrefs {
  let v: Partial<HotkeyPrefs> = {};
  try { const j = JSON.parse(raw ?? '{}'); if (j && typeof j === 'object') v = j; } catch { /* defaults */ }
  const layouts = DEFAULT_LAYOUTS.map((def, i) => def.map((d, s) => { const x = v.layouts?.[i]?.[s]; return HOTKEYS.some(h => h.id === x) ? x as HotkeyId : d; }));
  return { layouts, active: Number.isInteger(v.active) && v.active! >= 0 && v.active! < LAYOUTS ? v.active! : 0, open: v.open !== false };
}

// ---- modes ----
const PLUGIN: Record<ModeId | ToggleId, string> = { tapdrop: 'shift-drop', npc: 'npc-info', 'ground-edit': 'ground-items', tiles: 'ground-markers', 'ground-items': 'ground-items', 'tile-highlight': 'tile-indicators' };
/** Modes that take over taps in the 3D view: switching one on switches the other off. */
const EXCLUSIVE: readonly ModeId[] = ['ground-edit', 'tiles'];
/** Tap to drop survives a logout this short (OSRS Mobile turns it off after "a few minutes"). */
export const TAPDROP_KEEP_MS = 5 * 60_000;

export class HotkeyModes {
  private readonly active = new Set<ModeId>();
  /** plugins a mode started without saving that choice: stopped again with the mode */
  private readonly borrowed = new Set<ModeId>();
  private keptDrop?: number;
  constructor(private readonly plugins: PluginManager, private readonly now: () => number = () => Date.now()) {}

  on(m: ModeId) { return this.active.has(m); }
  toggle(m: ModeId) { return this.set(m, !this.on(m)); }

  /** Switches a mode; enabling its plugin on first use (other settings stay). Returns whether the mode is on afterwards. */
  set(m: ModeId, on: boolean): boolean {
    if (!on) { this.stop(m); return false; }
    if (EXCLUSIVE.includes(m)) for (const o of EXCLUSIVE) if (o !== m) this.stop(o);
    const id = PLUGIN[m], was = this.plugins.isEnabled(id);
    // shift-drop and npc-info are borrowed (not saved): a user who keeps them off gets them off again with the mode
    const borrow = m === 'tapdrop' || m === 'npc';
    if (!was) this.plugins.setEnabled(id, true, !borrow);
    if (!this.plugins.isEnabled(id)) return false;
    if (!was && borrow) this.borrowed.add(m);
    this.active.add(m); this.apply(m, true);
    return true;
  }
  private stop(m: ModeId) {
    if (!this.active.delete(m)) return;
    this.apply(m, false);
    if (this.borrowed.delete(m)) this.plugins.setEnabled(PLUGIN[m], false, false);
  }
  private apply(m: ModeId, on: boolean) {
    const p = this.plugins.get(PLUGIN[m]); if (!p) return;
    if (m === 'tapdrop') (p as ShiftDropPlugin).forced = on;
    else if (m === 'npc') { const n = p as NpcInfoPlugin; n.highlighting = on; n.tagOnly = on && this.borrowed.has(m); }
    else if (m === 'ground-edit') (p as GroundItemsPlugin).editing = on;
    else (p as GroundMarkersPlugin).tapMode = on;
  }

  enabled(t: ToggleId) { return this.plugins.isEnabled(PLUGIN[t]); }
  switch(t: ToggleId) {
    const on = !this.enabled(t);
    if (!on && t === 'ground-items') this.stop('ground-edit');
    this.plugins.setEnabled(PLUGIN[t], on);
  }

  /** A mode whose plugin was switched off elsewhere (plugin panel, error policy) is off. */
  sync() { for (const m of [...this.active]) if (!this.plugins.isEnabled(PLUGIN[m])) { this.active.delete(m); this.borrowed.delete(m); } }
  /** Left the world: every mode goes off; tap to drop is remembered for a short re-login. */
  leave() { if (this.on('tapdrop')) this.keptDrop = this.now(); for (const m of [...this.active]) this.stop(m); }
  enter() { const at = this.keptDrop; this.keptDrop = undefined; if (at !== undefined && this.now() - at < TAPDROP_KEEP_MS) this.set('tapdrop', true); }
}
