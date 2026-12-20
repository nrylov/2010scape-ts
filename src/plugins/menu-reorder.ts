import type { MenuEntry as PluginEntry, MenuBuildInfo } from './api.ts';
import { entryView } from './menu-api.ts';
import type { PluginManager } from './manager.ts';
import { Action } from '../menu/actions.ts';
import { cancelEntry, makeEntry, type MenuEntry } from '../menu/model.ts';

/**
 * Runs the `onMenuReorder` plugin chain over a finished client menu. `entries` is in client order (bottom -> top, index 0 = Cancel);
 * plugins see it top first. Built-in entries keep their identity (and `run`/dispatch), entries a plugin adds become external actions,
 * Cancel always stays the bottom row. Returns the same array when no plugin listens.
 */
export function reorderForPlugins(plugins: PluginManager, entries: MenuEntry[], info: MenuBuildInfo): MenuEntry[] {
  if (!plugins.hasMenuReorder() || entries.length < 2) return entries;
  const views = new Map<PluginEntry, MenuEntry>(), top: PluginEntry[] = [];
  for (let i = entries.length - 1; i >= 0; i--) { const e = entries[i], v = entryView(e, () => e.run?.()); views.set(v, e); top.push(v); }
  const result = plugins.menuReorder(top, info);
  const out: MenuEntry[] = [];
  for (let i = result.length - 1; i >= 0; i--) {
    const v = result[i], src = views.get(v);
    if (src) { src.option = v.option; src.target = v.target; out.push(src); }
    else out.push(makeEntry({ option: v.option, target: v.target, action: v.action ?? Action.External, run: () => v.run() }));
  }
  if (!out.some(e => e.action === Action.Cancel)) out.unshift(entries.find(e => e.action === Action.Cancel) ?? cancelEntry());
  const lead = out[out.length - 1];
  if (lead && lead !== entries[entries.length - 1]) {
    if (lead.action >= Action.Low && lead.action < 3000) lead.action -= Action.Low;
    // Interface options 6..10 (action IfOpLow, e.g. the inventory's Drop at op 8) only ever open the menu on a left click (R10); promoted to the top by a plugin they become a plain op.
    if (lead.action === Action.IfOpLow) lead.action = Action.IfOp;
  }
  return out;
}
