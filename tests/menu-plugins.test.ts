import { expect, test } from 'bun:test';
import { SceneMenu } from '../src/menu/index.ts';
import { PluginManager } from '../src/plugins/manager.ts';

(globalThis as any).localStorage ??= { _m: new Map<string, string>(), getItem(k: string) { return this._m.get(k) ?? null; }, setItem(k: string, v: string) { this._m.set(k, v); } };

function make(plugins: PluginManager) {
  const sent: [number, number[]][] = [];
  const world = { index: 1, x: 5, y: 6, plane: 0, name: 'Me', combat: 3, combatTotal: 3, npcs: new Map(), players: new Map(), groundItems: [], misc: { playerOptionsFlag: false, walkOption: { cursor: -1 } } };
  const menu = new SceneMenu({
    session: { world, send: (o: number, b: Uint8Array) => sent.push([o, [...b]]) } as never,
    picker: { pick: () => [], defs: { npc: () => null, loc: () => null, item: () => null } } as never,
    plugins, playerOptions: new Map(), target: () => undefined,
    dispatch: { ctrl: () => false, source: () => undefined },
  });
  return { menu, sent };
}

test('plugins see the scene entries top-first and can add or remove entries; built-ins still send their packets', () => {
  const plugins = new PluginManager(); let seen: string[] = [];
  plugins.register({ id: 'p', name: 'p', enabledByDefault: true, onMenu(entries) { seen = entries.map(e => `${e.option}:${e.action}`); return [{ option: 'Hello', target: '', run() { (globalThis as any).__hello = true; } }, ...entries]; } });
  const { menu, sent } = make(plugins);
  const entries = menu.build(0, 0, { x: 7, y: 8 });
  expect(seen).toEqual(['Walk here:60']);
  // insertion order: Walk here (built in), then the plugin entry on top
  expect(entries.map(e => e.option)).toEqual(['Walk here', 'Hello']);
  expect(entries[1].action).toBe(999);
  entries[1].run!(); expect((globalThis as any).__hello).toBe(true);
  entries[0].run!();
  expect(sent).toEqual([[39, [0, 0, 7 + 128, 0, 8]]]); // u8 ctrl, u16a x, u16 y
});
test('a plugin that removes everything leaves only Cancel to the caller', () => {
  const plugins = new PluginManager();
  plugins.register({ id: 'p', name: 'p', enabledByDefault: true, onMenu: () => [] });
  expect(make(plugins).menu.build(0, 0, { x: 1, y: 1 })).toEqual([]);
});
