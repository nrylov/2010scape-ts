import { beforeEach, expect, test } from 'bun:test';
import { PluginManager } from '../src/plugins/manager.ts';
import { ShiftDropPlugin } from '../src/plugins/builtin.ts';
import { reorderForPlugins } from '../src/plugins/menu-reorder.ts';
import { Action } from '../src/menu/actions.ts';
import { cancelEntry, finalizeMenu, makeEntry, type MenuEntry } from '../src/menu/model.ts';
import type { MenuBuildInfo } from '../src/plugins/api.ts';
import { resetStorage } from './plugins-helpers.ts';

beforeEach(resetStorage);
const none = { shift: false, ctrl: false, alt: false };
const info = (m: Partial<typeof none> = {}, targetMode = false): MenuBuildInfo => ({ modifiers: { ...none, ...m }, pointer: { x: 5, y: 6 }, targetMode });
const ran: string[] = [];
/** Inventory slot entries as Input.addWidgetEntries builds them (ops 5..1, then reordered by finalizeMenu); `ops` = option texts for op 1..5. */
function slot(name: string, ops: (string | null)[], group = 149, slotIndex = 3, item = 1205): MenuEntry[] {
  // ops 1..5 as IfOp; ops[5..9] (op 6..10) as IfOpLow like the real inventory (Drop is op 8, Examine op 10).
  const out: MenuEntry[] = [cancelEntry()], s = group << 16, widget = {} as never;
  out.push(makeEntry({ option: 'Use', target: `<col=ff9040>${name}`, action: Action.Use, widget, q: slotIndex, s, item }));
  for (let n = 10; n >= 6; n--) { const o = ops[n - 1]; if (o) out.push(makeEntry({ option: o, target: `<col=ff9040>${name}`, action: Action.IfOpLow, key: n, widget, q: slotIndex, s, item, run: () => { ran.push(`${o}:${name}`); } })); }
  for (let n = 5; n >= 1; n--) { const o = ops[n - 1]; if (o) out.push(makeEntry({ option: o, target: `<col=ff9040>${name}`, action: Action.IfOp, key: n, widget, q: slotIndex, s, item, run: () => { ran.push(`${o}:${name}`); } })); }
  return finalizeMenu(out);
}
const top = (e: MenuEntry[]) => e[e.length - 1];
function setup(cfg: Record<string, string | boolean> = {}) {
  const m = new PluginManager(); m.register(new ShiftDropPlugin()); m.setEnabled('shift-drop', true);
  for (const [k, v] of Object.entries(cfg)) m.setConfigValue('shift-drop', k, v);
  return m;
}
const dagger = ['Wield', null, null, null, 'Drop'];

test('plugin is off by default and registered as a built-in with its config schema', () => {
  const m = new PluginManager(); m.register(new ShiftDropPlugin());
  const l = m.list()[0]; expect(l.enabled).toBe(false); expect(l.id).toBe('shift-drop');
});
test('shift held: Drop becomes the left click and the text; without shift the default is untouched', () => {
  const m = setup(), e = slot('Bronze dagger', dagger);
  expect(top(e).option).toBe('Wield');
  const plain = reorderForPlugins(m, e, info()); expect(top(plain).option).toBe('Wield');
  const held = reorderForPlugins(m, slot('Bronze dagger', dagger), info({ shift: true }));
  expect(top(held)).toMatchObject({ option: 'Drop', key: 5, action: Action.IfOp }); expect(top(held).target).toContain('Bronze dagger');
  expect(held[0].action).toBe(Action.Cancel); expect(held.length).toBe(e.length);
  top(held).run?.(); expect(ran.pop()).toBe('Drop:Bronze dagger'); // still bound to the real entry
});
test('modifier key choice: ctrl/alt configurable, shift then ignored', () => {
  const m = setup({ modifier: 'ctrl' });
  expect(top(reorderForPlugins(m, slot('Logs', ['Light', null, null, null, 'Drop']), info({ shift: true }))).option).toBe('Light');
  expect(top(reorderForPlugins(m, slot('Logs', ['Light', null, null, null, 'Drop']), info({ ctrl: true }))).option).toBe('Drop');
  m.setConfigValue('shift-drop', 'modifier', 'alt');
  expect(top(reorderForPlugins(m, slot('Logs', ['Light', null, null, null, 'Drop']), info({ alt: true }))).option).toBe('Drop');
});
test('modes: reverse (drop unless held) and always', () => {
  const m = setup({ mode: 'drop-unless-held' });
  expect(top(reorderForPlugins(m, slot('Logs', ['Light', null, null, null, 'Drop']), info())).option).toBe('Drop');
  expect(top(reorderForPlugins(m, slot('Logs', ['Light', null, null, null, 'Drop']), info({ shift: true }))).option).toBe('Light');
  m.setConfigValue('shift-drop', 'mode', 'always');
  expect(top(reorderForPlugins(m, slot('Logs', ['Light', null, null, null, 'Drop']), info({ shift: true }))).option).toBe('Drop');
});
test('items without Drop are untouched: Destroy, Release and Use-only items', () => {
  const m = setup();
  for (const ops of [['Wear', null, null, null, 'Destroy'], ['Release', null, null, null, null], ['Eat', null, null, null, null], [null, null, null, null, null]]) {
    const before = slot('Odd item', ops), after = reorderForPlugins(m, before.slice(), info({ shift: true }));
    expect(after.map(x => x.option)).toEqual(before.map(x => x.option));
  }
});
test('ignore list protects named items (case-insensitive, trailing * prefix)', () => {
  const m = setup({ ignore: 'rune pouch, Dragon*' });
  expect(top(reorderForPlugins(m, slot('Rune pouch', ['Open', null, null, null, 'Drop']), info({ shift: true }))).option).toBe('Open');
  expect(top(reorderForPlugins(m, slot('Dragon dagger', dagger), info({ shift: true }))).option).toBe('Wield');
  expect(top(reorderForPlugins(m, slot('Rune dagger', dagger), info({ shift: true }))).option).toBe('Drop');
});
test('only the inventory unless "also in bank" is on; never while a Use target is active', () => {
  const m = setup(), bank = () => slot('Logs', ['Deposit-1', null, null, null, 'Drop'], 763);
  expect(top(reorderForPlugins(m, bank(), info({ shift: true }))).option).toBe('Deposit-1');
  m.setConfigValue('shift-drop', 'alsoBank', true);
  expect(top(reorderForPlugins(m, bank(), info({ shift: true }))).option).toBe('Drop');
  expect(top(reorderForPlugins(m, slot('Logs', ['Light', null, null, null, 'Drop']), info({ shift: true }, true))).option).toBe('Light');
  expect(top(reorderForPlugins(m, slot('Logs', ['Light', null, null, null, 'Drop'], 320), info({ shift: true }))).option).toBe('Light'); // another interface
});
test('hook ordering and isolation: plugins run in registration order on the same list, a throwing plugin changes nothing', () => {
  const m = setup(), calls: string[] = [];
  m.register({ id: 'a', name: 'a', onMenuReorder(e) { calls.push('a:' + e[0].option); } });
  m.register({ id: 'boom', name: 'boom', onMenuReorder(e) { e.reverse(); throw new Error('x'); } });
  m.register({ id: 'z', name: 'z', onMenuReorder(e) { calls.push('z:' + e[0].option); } });
  for (const id of ['a', 'boom', 'z']) m.setEnabled(id, true);
  const out = reorderForPlugins(m, slot('Bronze dagger', dagger), info({ shift: true }));
  expect(calls).toEqual(['a:Drop', 'z:Drop']); // shift-drop registered first, later plugins see its result; the throwing one is rolled back
  expect(top(out).option).toBe('Drop'); expect(out[0].action).toBe(Action.Cancel);
});
test('added entries become external actions and Cancel is restored if a plugin drops it', () => {
  const m = new PluginManager(); let hit = 0;
  m.register({ id: 'x', name: 'x', onMenuReorder(e) { e.length = 0; e.push({ option: 'Mine', target: '', run: () => { hit++; } }); } }); m.setEnabled('x', true);
  const out = reorderForPlugins(m, slot('Logs', dagger), info());
  expect(out.map(e => e.option)).toEqual(['Cancel', 'Mine']); top(out).run?.(); expect(hit).toBe(1);
});
test('entry metadata for interface entries', () => {
  const m = new PluginManager(); let seen: any[] = [];
  m.register({ id: 'x', name: 'x', onMenuReorder(e) { seen = e.map(v => ({ ...v })); } }); m.setEnabled('x', true);
  reorderForPlugins(m, slot('Logs', ['Light', null, null, null, 'Drop'], 149, 7, 1511), info({ ctrl: true }));
  expect(seen[0]).toMatchObject({ option: 'Light', targetName: 'Logs', widgetId: 149 << 16, group: 149, component: 0, slot: 7, op: 1, itemId: 1511, action: Action.IfOp, kind: 'widget' });
  expect(seen.find(v => v.option === 'Use')).toMatchObject({ kind: 'use', op: undefined, group: 149 });
  expect(seen.find(v => v.option === 'Drop')).toMatchObject({ op: 5 });
  expect(seen.at(-1).option).toBe('Cancel');
});
test('the real inventory layout: Drop is op 8 (IfOpLow); promoted it becomes a plain op so the left click runs it instead of opening the menu', () => {
  const m = setup(), real = () => slot('Bronze dagger', ['Wield', null, null, null, null, null, null, 'Drop', null, 'Examine']);
  expect(top(real()).option).toBe('Wield');
  const held = reorderForPlugins(m, real(), info({ shift: true }));
  expect(top(held)).toMatchObject({ option: 'Drop', key: 8, action: Action.IfOp });
  expect(held.filter(e => e.option === 'Drop').length).toBe(1);
  expect(top(reorderForPlugins(m, real(), info())).option).toBe('Wield');
  expect(top(reorderForPlugins(m, slot('Odd', ['Wear', null, null, null, null, null, null, 'Destroy', null, 'Examine']), info({ shift: true }))).option).toBe('Wear');
});
test('mobile Tap to drop (forced): a tap drops without a modifier; a rune pouch is emptied, never dropped', () => {
  const m = setup(); (m.get('shift-drop') as ShiftDropPlugin).forced = true;
  expect(top(reorderForPlugins(m, slot('Bronze dagger', dagger), info())).option).toBe('Drop');
  const pouch = reorderForPlugins(m, slot('Small pouch', ['Fill', 'Empty', null, null, 'Drop']), info());
  expect(top(pouch).option).toBe('Empty');
  const noEmpty = reorderForPlugins(m, slot('Giant pouch', ['Fill', null, null, null, 'Drop']), info());
  expect(top(noEmpty).option).toBe('Fill');
});
