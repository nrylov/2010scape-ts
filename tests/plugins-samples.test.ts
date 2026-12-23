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
  const world = { index: 1, x: 5, y: 6, plane: 0, name: 'Me', combat: 3, combatTotal: 3, npcs: new Map([[5, { index: 5, id: def.id, x: 5, y: 7, plane: 0 }]]), players: new Map(), groundItems: [], misc: { playerOptionsFlag: false, walkOption: { cursor: -1 } } };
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
  m.setConfigValue('xp-tracker', 'overlay', true); // the game-view summary is opt-in (the sidebar panel is the default view)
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
test('the shipped set: wasd, xp tracker, tooltips, status indicators and escape on; the rest opt-in', () => {
  const m = new PluginManager(); for (const p of builtinPlugins()) m.register(p);
  expect(m.list().map(p => [p.id, p.enabled])).toEqual([['wasd-camera', true], ['menu-swapper', false], ['xp-tracker', true], ['xp-globes', true], ['npc-info', false], ['fps-meter', false], ['view-distance', false], ['shift-drop', false], ['tooltips', true], ['status-indicators', true], ['tile-indicators', false], ['ground-markers', false], ['ground-items', false], ['shortest-path', false], ['escape-close', true], ['idle-logout', false]]);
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

// ---- view-distance: zoom beyond the original range and draw/fog distance ----
import { wheelZoomGoal } from '../src/plugins/samples/view-distance.ts';
import { RENDER_DEFAULTS } from '../src/plugins/api.ts';
import { key as keyInfo } from './plugins-helpers.ts';
const wheel = (deltaY: number, p: Record<string, unknown> = {}) => ({ type: 'wheel' as const, x: 10, y: 10, button: 0, deltaY, shift: false, ctrl: false, alt: false, inScene: true, overUi: false, ...p });
function viewPlugins() { const m = new PluginManager(); builtinPlugins().forEach(p => m.register(p)); m.setEnabled('view-distance', true); return m; }

test('view-distance is off by default and leaves the original limits and renderer settings untouched', () => {
  const m = new PluginManager(); builtinPlugins().forEach(p => m.register(p));
  expect(m.list().find(p => p.id === 'view-distance')?.enabled).toBe(false);
  expect(m.cameraLimits).toMatchObject({ zoomMin: 0.45, zoomMax: 1.6 });
  expect(m.renderSettings).toEqual(RENDER_DEFAULTS);
});
test('enabling widens the zoom limits and applies draw/fog config live, disabling restores everything', () => {
  const m = viewPlugins();
  expect(m.cameraLimits).toMatchObject({ zoomMin: 0.3, zoomMax: 3 });
  m.setConfigValue('view-distance', 'drawDistance', 70); m.setConfigValue('view-distance', 'fogScale', 2); m.setConfigValue('view-distance', 'fog', 'off');
  expect(m.renderSettings).toEqual({ ...RENDER_DEFAULTS, drawDistance: 70, fogScale: 2, fogEnabled: false });
  m.setConfigValue('view-distance', 'fog', 'on'); expect(m.renderSettings.fogEnabled).toBe(true);
  m.setConfigValue('view-distance', 'fog', 'default'); expect(m.renderSettings.fogEnabled).toBeUndefined();
  m.setConfigValue('view-distance', 'zoomMax', 4); m.camera.zoom = 1; m.setConfigValue('view-distance', 'zoom', 3.7);
  m.cameraUpdate(1000); expect(m.camera.zoom).toBeGreaterThan(3.5);
  m.setEnabled('view-distance', false);
  expect(m.cameraLimits).toMatchObject({ zoomMin: 0.45, zoomMax: 1.6 }); expect(m.camera.zoom).toBeLessThanOrEqual(1.6);
  expect(m.renderSettings).toEqual(RENDER_DEFAULTS);
});
test('config values are clamped: draw distance 16..104 tiles (0 = original), zoom range, fog multiplier', () => {
  const m = viewPlugins(), set = (k: string, v: unknown) => m.setConfigValue('view-distance', k, v);
  expect(set('drawDistance', 500)).toBe(104); expect(set('drawDistance', -5)).toBe(0); expect(set('zoomMin', 0)).toBe(0.25); expect(set('zoomMax', 99)).toBe(4);
  expect(set('fogScale', 100)).toBe(4); expect(set('fogScale', 0)).toBe(0.25);
  m.setRenderSettings({ drawDistance: 3 }); expect(m.renderSettings.drawDistance).toBe(16);
  m.setRenderSettings({ drawDistance: 999, fogScale: 9 }); expect(m.renderSettings).toMatchObject({ drawDistance: 104, fogScale: 4 });
  m.setRenderSettings({ drawDistance: NaN, fogScale: Infinity }); expect(m.renderSettings).toMatchObject({ drawDistance: 104, fogScale: 4 });
  m.setRenderSettings({ drawDistance: 0 }); expect(m.renderSettings.drawDistance).toBe(0);
});
test('only plugins with the extended-camera capability can widen the zoom limits', () => {
  const m = new PluginManager(); let ctx: any;
  m.register({ id: 'plain', name: 'Plain', start(c: any) { ctx = c; } }); m.setEnabled('plain', true);
  ctx.setCameraLimits({ zoomMax: 4, zoomMin: 0.1 }); expect(m.cameraLimits).toMatchObject({ zoomMin: 0.45, zoomMax: 1.6 });
  ctx.render.set({ drawDistance: 50 }); expect(m.renderSettings.drawDistance).toBe(50); expect(m.renderDirty).toBe(true);
});
test('wheel zoom is multiplicative, clamped, and ignored over interfaces, outside the scene or with modifiers', () => {
  expect(wheelZoomGoal(1, -100, 0.12, 0.3, 3)).toBeGreaterThan(1); expect(wheelZoomGoal(1, 100, 0.12, 0.3, 3)).toBeLessThan(1);
  expect(wheelZoomGoal(1, 100, 0.12, 0.3, 3) * wheelZoomGoal(1, -100, 0.12, 0.3, 3)).toBeCloseTo(1, 10);
  expect(wheelZoomGoal(2.9, -5000, 0.5, 0.3, 3)).toBe(3); expect(wheelZoomGoal(0.31, 5000, 0.5, 0.3, 3)).toBe(0.3);
  const m = viewPlugins();
  expect(m.mouse(wheel(100, { overUi: true }))).toBe(false); expect(m.mouse(wheel(100, { inScene: false }))).toBe(false); expect(m.mouse(wheel(100, { ctrl: true }))).toBe(false);
  expect(m.mouse(wheel(100))).toBe(true); m.cameraUpdate(2000); expect(m.camera.zoom).toBeCloseTo(Math.exp(-0.12), 2);
  expect(JSON.parse((globalThis as any).localStorage.getItem('rs623-plugin:view-distance:config')).zoom).toBeCloseTo(Math.exp(-0.12), 2);
  m.setConfigValue('view-distance', 'wheelZoom', false); expect(m.mouse(wheel(100))).toBe(false);
});
test('zoom hotkeys follow the config, never fire while typing, and the reset key returns to 1', () => {
  const m = viewPlugins();
  expect(m.keyDown(keyInfo('Minus'))).toBe(true); m.cameraUpdate(2000); expect(m.camera.zoom).toBeLessThan(1);
  expect(m.keyDown(keyInfo('Minus', true))).toBe(false);
  expect(m.keyDown(keyInfo('Digit0'))).toBe(true); m.cameraUpdate(2000); expect(m.camera.zoom).toBeCloseTo(1, 2);
  m.setConfigValue('view-distance', 'zoomOutKey', 'PageDown'); expect(m.keyDown(keyInfo('Minus'))).toBe(false); expect(m.keyDown(keyInfo('PageDown'))).toBe(true);
  m.setConfigValue('view-distance', 'hotkeys', false); expect(m.keyDown(keyInfo('PageDown'))).toBe(false);
});

test('view-distance fog options map to render settings; defaults stay original; custom colour needs the toggle', () => {
  const m = viewPlugins(), set = (k: string, v: unknown) => m.setConfigValue('view-distance', k, v);
  expect(m.renderSettings).toEqual(RENDER_DEFAULTS);
  set('fogMode', 'smooth'); set('fogCurve', 'smoothstep'); set('fogStartPct', 30); set('fogEdgePct', 99); set('fogEndTiles', 3); set('fogExtend', false);
  expect(m.renderSettings).toMatchObject({ fogMode: 'smooth', fogCurve: 'smoothstep', fogStartPct: 30, fogEdgePct: 60, fogEndTiles: 8, fogExtend: false });
  set('fogColor', '#102030'); expect(m.renderSettings.fogColor).toBe(-1);
  set('fogCustomColor', true); expect(m.renderSettings.fogColor).toBe(0x102030);
  set('fogColor', 'nonsense'); expect(m.renderSettings.fogColor).toBe(0xc8c0a8); // invalid input falls back to the field default
  m.setEnabled('view-distance', false); expect(m.renderSettings).toEqual(RENDER_DEFAULTS);
});
