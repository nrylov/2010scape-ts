import type { MenuApi, MenuEntry, MenuKind } from './api.ts';

/** Client action codes by kind (src/menu/actions.ts); duplicated as plain numbers so plugins never import menu internals. */
const NPC = new Set([48, 21, 30, 8, 18, 20]), PLAYER = new Set([15, 49, 9, 4, 22, 51, 46, 47, 16, 50]);
const LOC = new Set([2, 5, 10, 13, 1001, 44]), GROUND = new Set([6, 23, 45, 12, 25, 58]);

export const slug = (s: string) => s.toLowerCase().replace(/<[^>]*>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export function menuKind(action: number): MenuKind {
  const a = action >= 2000 ? action - 2000 : action;
  if (a === 60) return 'walk'; if (a === 1003) return 'cancel'; if (a === 999) return 'external';
  if (a === 1006 || a === 1009 || a === 1011) return 'examine';
  if (a === 19 || a === 3 || a === 57 || a === 50) return 'use';
  if (a === 11 || a === 59 || a === 1007) return 'widget';
  if (NPC.has(a)) return 'npc'; if (PLAYER.has(a)) return 'player'; if (LOC.has(a)) return 'loc'; if (GROUND.has(a)) return 'ground';
  return 'other';
}
/** Stable entry id: `<kind>:<slug of the option>`, e.g. npc:attack, npc:talk-to, ground:take, examine:examine, walk:walk-here. */
export const menuEntryId = (action: number, option: string) => `${menuKind(action)}:${slug(option)}`;
/** Target without colour tags and the combat-level suffix: `<col=ffff00>Man<col=c0ff00> (level: 2)` -> `Man`. */
export const targetName = (t: string) => t.replace(/<[^>]*>/g, '').replace(/\s*\(level: \d+\)\s*$/i, '').trim();

/** Plugin-facing view of a built-in entry. `run` stays bound to the real entry. */
export function entryView(e: { option: string; target: string; action: number; key: number; q: number; s: number; item: number; widget?: unknown }, run: () => void): MenuEntry {
  const kind = menuKind(e.action), wid = e.widget !== undefined, scene = !wid && (kind === 'npc' || kind === 'player' || kind === 'loc' || kind === 'ground' || kind === 'examine' || kind === 'walk' || kind === 'use');
  return { id: `${kind}:${slug(e.option)}`, kind, option: e.option, target: e.target, targetName: targetName(e.target), action: e.action, key: e.key,
    tileX: scene ? e.q : undefined, tileY: scene ? e.s : undefined, itemId: e.item >= 0 ? e.item : undefined, run,
    ...(wid ? { widgetId: e.s, group: e.s >>> 16, component: e.s & 0xffff, slot: e.q, op: (e.action % 2000 === 59 || e.action % 2000 === 1007) ? e.key : undefined } : {}) };
}

type Match = string | ((e: MenuEntry) => boolean);
const test = (m: Match) => typeof m === 'string' ? (e: MenuEntry) => entryIdOf(e) === m : m;
const entryIdOf = (e: MenuEntry) => e.id ?? `external:${slug(e.option)}`;

export const menuApi: MenuApi = {
  find: (entries, m) => entries.find(test(m)),
  remove(entries, m) { const f = test(m); for (let i = entries.length - 1; i >= 0; i--) if (f(entries[i])) entries.splice(i, 1); return entries; },
  move(entries, m, index) {
    const i = entries.findIndex(test(m)); if (i < 0) return false;
    const [e] = entries.splice(i, 1); entries.splice(Math.max(0, Math.min(entries.length, index)), 0, e); return true;
  },
  setLeftClick(entries, m) { return menuApi.move(entries, m, 0); },
  swap(entries, a, b) {
    const i = entries.findIndex(test(a)), j = entries.findIndex(test(b));
    if (i < 0 || j < 0 || i === j) return false;
    [entries[i], entries[j]] = [entries[j], entries[i]]; return true;
  },
  add(entries, entry, index = entries.length) { entry.id ??= `external:${slug(entry.option)}`; entry.kind ??= 'external'; entries.splice(Math.max(0, Math.min(entries.length, index)), 0, entry); return entries; },
  idOf: (option, kind = 'external') => `${kind}:${slug(option)}`,
};
