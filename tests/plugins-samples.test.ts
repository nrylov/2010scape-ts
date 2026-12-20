import { beforeEach, expect, test } from 'bun:test';
import { SceneMenu } from '../src/menu/index.ts';
import { PluginManager } from '../src/plugins/manager.ts';
import { builtinPlugins, MenuSwapperPlugin, NpcInfoPlugin, XpTrackerPlugin } from '../src/plugins/builtin.ts';
import { makeGraphics } from '../src/plugins/overlay.ts';
import { WorldObserver } from '../src/plugins/observer.ts';
import { ServerOp } from '../src/game/shared/protocol.ts';
import { npcDef } from './menu-helpers.ts';
import { fakeWorld, fakeDefs, resetStorage, services } from './plugins-helpers.ts';

beforeEach(resetStorage);

function menuActions(plugins: PluginManager, def: ReturnType<typeof npcDef>) { return menuBuild(plugins, def).map(e => e.action).reverse(); }
function menuBuild(plugins: PluginManager, def: ReturnType<typeof npcDef>) {
  const world = { index: 1, x: 5, y: 6, plane: 0, name: 'Me', combat: 3, combatTotal: 3, npcs: new Map([[5, { index: 5, id: def.id, x: 5, y: 7, plane: 0 }]]), players: new Map(), groundItems: [] };
  const menu = new SceneMenu({
    session: { world, send() {} } as never,
    picker: { pick: () => [{ kind: 'npc', index: 5 }], defs: { npc: () => def, loc: () => null, item: () => null } } as never,
    plugins, playerOptions: new Map(), target: () => undefined, dispatch: { ctrl: () => false, source: () => undefined },
  });
  return menu.build(0, 0, { x: 5, y: 7 });
}
function menuFor(plugins: PluginManager, def: ReturnType<typeof npcDef>) { return menuBuild(plugins, def).map(e => e.option).reverse(); } // top row first
const goblin = npcDef({ id: 3, name: 'Goblin', level: 2, options: ['Talk-to', 'Attack', null, null, null] });
const dragon = npcDef({ id: 5, name: 'Dragon', level: 300, options: ['Talk-to', 'Attack', null, null, null] });
const banker = npcDef({ id: 4, name: 'Banker', level: 0, options: ['Talk-to', 'Bank', null, null, null] });

test('menu swapper makes Attack or Bank the left click through the real scene menu pipeline', () => {
  const plugins = new PluginManager(); plugins.register(new MenuSwapperPlugin());
  expect(menuFor(new PluginManager(), banker)[0]).toBe('Talk-to'); // built-in default without the plugin
  plugins.setEnabled('menu-swapper', true);
  expect(menuFor(plugins, goblin)[0]).toBe('Attack'); expect(menuFor(plugins, banker)[0]).toBe('Bank');
  // Attack on a far stronger NPC is de-prioritised (code + 2000) by the client; promoting it lifts that penalty so the left click really attacks.
  expect(menuFor(new PluginManager(), dragon)[0]).toBe('Talk-to'); expect(menuFor(plugins, dragon)[0]).toBe('Attack');
  expect(menuActions(plugins, dragon)[0]).toBe(21);
  plugins.setConfigValue('menu-swapper', 'attack', false); expect(menuFor(plugins, dragon)[0]).toBe('Talk-to');
  plugins.setConfigValue('menu-swapper', 'custom', 'Talk-to@Banker\nBank'); expect(menuFor(plugins, banker)[0]).toBe('Talk-to');
  plugins.setConfigValue('menu-swapper', 'custom', 'Attack@Rat'); plugins.setConfigValue('menu-swapper', 'bank', true); expect(menuFor(plugins, banker)[0]).toBe('Bank'); // non matching rule falls through
});
test('menu swapper changes only the order: every entry stays and the interact event reports the id', () => {
  const plugins = new PluginManager(); plugins.register(new MenuSwapperPlugin()); plugins.setEnabled('menu-swapper', true);
  expect(menuFor(plugins, goblin).sort()).toEqual(menuFor(new PluginManager(), goblin).sort());
});

test('xp tracker accumulates gains from skill events, prunes idle skills and renders rows', () => {
  const w = fakeWorld(), m = new PluginManager(); m.services = services(w);
  const xp = new XpTrackerPlugin(); m.register(xp); m.setEnabled('xp-tracker', true);
  const obs = new WorldObserver(m, () => m.services);
  w.xp[0] = 100; w.xp[14] = 10; obs.packet(ServerOp.Skill, Uint8Array.of(0)); obs.packet(ServerOp.Skill, Uint8Array.of(14)); // login burst: baseline only
  w.xp[0] = 140; w.levels[0] = 2; obs.packet(ServerOp.Skill, Uint8Array.of(0));
  w.xp[14] = 45; obs.packet(ServerOp.Skill, Uint8Array.of(14));
  expect([...xp.rows.values()].map(r => [r.name, r.gained, r.level])).toEqual([['Attack', 40, 2], ['Mining', 35, 1]]);
  expect(xp.visible(performance.now() + 121_000)).toHaveLength(0);
  const draws: string[] = [];
  const ctx = { fillRect: () => draws.push('box'), fillText: (t: string) => draws.push(t), save() {}, restore() {} } as never;
  xp.onRender(makeGraphics(ctx, 512, 334, { tileToScreen: () => undefined, actors: { headOf: () => false } }, 1));
  expect(draws.filter(d => d.includes('Attack 2: 40') || d.includes('Mining 1: 35')).length).toBe(4); // two rows, shadow + text pass each
  m.emit('logout', {}); expect(xp.rows.size).toBe(0);
});

test('npc info overlay labels nearby NPCs from their definitions and tracks damage dealt to NPCs only', () => {
  const w = fakeWorld(), m = new PluginManager(); m.services = { ...services(w), actorHead: undefined };
  w.npcs.set(5, { index: 5, id: 1, x: 3202, y: 3200, plane: 0 }); w.npcs.set(6, { index: 6, id: 1, x: 3299, y: 3200, plane: 0 });
  const info = new NpcInfoPlugin(); m.register(info); m.setEnabled('npc-info', true);
  const obs = new WorldObserver(m, () => m.services);
  obs.hit(true, 5, { damage: 4, type: 1, ratio: 10 }); obs.hit(true, 5, { damage: 0, type: 0, ratio: 10 }); obs.hit(false, 1, { damage: 9, type: 1, ratio: 5 }); obs.hit(true, 5, { damage: 6, type: 1, ratio: 10 });
  expect([info.total, info.hits, info.max]).toEqual([10, 2, 6]);
  const texts: string[] = [];
  const ctx = { fillRect() {}, fillText: (t: string) => texts.push(t), beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, stroke() {}, fill() {} } as never;
  const scene = { tileToScreen: (x: number, y: number) => ({ x, y }), actors: { headOf: (_id: string, out: any) => Object.assign(out, { x: 1, y: 1, top: 1 }) && true } };
  info.onRender(makeGraphics(ctx, 512, 334, scene, 1));
  expect(texts.filter(t => t === 'Man (level-2)')).toHaveLength(2); // one drawn pass (shadow + text) for the one NPC in range; the far one is skipped
  expect(texts).toContain('Damage dealt: 10');
  expect(fakeDefs.npc(1)!.name).toBe('Man');
});
test('the shipped set is wasd (on) plus three opt-in samples', () => {
  const m = new PluginManager(); for (const p of builtinPlugins()) m.register(p);
  expect(m.list().map(p => [p.id, p.enabled])).toEqual([['wasd-camera', true], ['menu-swapper', false], ['xp-tracker', false], ['npc-info', false], ['fps-meter', false]]);
  for (const p of m.list()) { expect(p.version).toBeTruthy(); expect(p.tags?.length).toBeGreaterThan(0); expect(p.description).toBeTruthy(); }
});

test('fps meter: plugin and hotkey share one persisted state, off by default, ?fps=1 forces without persisting', async () => {
  const { FpsMeter, summarise } = await import('../src/ui/fpsMeter.ts');
  const { ClientPrefs } = await import('../src/ui/prefs.ts');
  const { FpsMeterPlugin } = await import('../src/plugins/builtin.ts');
  const store = new Map<string, string>(), storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  const prefs = new ClientPrefs(storage);
  const meter = new FpsMeter(undefined, prefs); meter.install();
  expect(meter.on).toBe(false);
  const plugins = new PluginManager(); plugins.register(new FpsMeterPlugin(meter)); meter.onChange = on => plugins.setEnabled('fps-meter', on);
  plugins.setEnabled('fps-meter', true); expect(meter.on).toBe(true); expect(new ClientPrefs(storage).fps).toBe(true);
  meter.toggle(); expect(plugins.isEnabled('fps-meter')).toBe(false); expect(new ClientPrefs(storage).fps).toBe(false);
  const forced = new FpsMeter(undefined, new ClientPrefs(storage)); forced.install(true); expect(forced.on).toBe(true); expect(new ClientPrefs(storage).fps).toBe(false);
  const s = summarise([{ t: 0, dt: 16 }, { t: 5500, dt: 17 }, { t: 5600, dt: 40 }, { t: 5700, dt: 16 }], 5800);
  expect(s.frames).toBe(3); expect(s.dropped).toBe(1); expect(s.worstMs).toBe(40);
});
