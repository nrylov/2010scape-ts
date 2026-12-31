import { beforeEach, expect, test } from 'bun:test';
import { PluginManager } from '../src/plugins/manager.ts';
import { PluginUiHub, colourRuns, stripTags } from '../src/plugins/ui-hub.ts';
import { TooltipsPlugin, tooltipText } from '../src/plugins/samples/tooltips.ts';
import { DRINKS, EFFECTS, StatusIndicatorsPlugin, formatTime } from '../src/plugins/samples/status-indicators.ts';
import { XpTrackerPlugin } from '../src/plugins/samples/xp-tracker.ts';
import { GroundMarkersPlugin, regionOf } from '../src/plugins/samples/ground-markers.ts';
import { TileIndicatorsPlugin } from '../src/plugins/samples/tile-indicators.ts';
import { SKILL_SPRITES, levelForXp, xpForLevel } from '../src/plugins/samples/skills.ts';
import { makeGraphics } from '../src/plugins/overlay.ts';
import { fakeWorld, resetStorage, services } from './plugins-helpers.ts';

beforeEach(() => resetStorage());
const cfg = { levelColour: true, moreOptions: false, examine: true, walkHere: false };
const hover = (option: string, target: string, count = 3, text = `${option} ${target}`) => ({ text, option, target, count, menuOpen: false, x: 10, y: 10 });

test('ui hub: overlays, info boxes and panels are removed when their plugin stops; positions persist', () => {
  const m = new PluginManager();
  m.register({ id: 'p', name: 'P', start(ctx) { ctx.ui.addOverlay({ id: 'o', render: () => ({ width: 10, height: 10 }) }); ctx.ui.addInfoBox({ id: 'b', icon: { text: 'x' }, text: () => '1' }); ctx.ui.addPanel({ id: 'panel', icon: 'P', tooltip: 'P', mount() {} }); } });
  m.setEnabled('p', true);
  expect([m.ui.overlays.size, m.ui.infoBoxes.size, m.ui.panels.size]).toEqual([1, 1, 1]);
  expect([...m.ui.panels.keys()]).toEqual(['p:panel']);
  m.ui.setPosition('p:o', { x: 12.4, y: 30 });
  m.setEnabled('p', false);
  expect([m.ui.overlays.size, m.ui.infoBoxes.size, m.ui.panels.size]).toEqual([0, 0, 0]);
  expect(new PluginUiHub().position('p:o')).toEqual({ x: 12, y: 30 }); // reloaded from storage
  m.ui.resetPositions('p'); expect(new PluginUiHub().position('p:o')).toBeUndefined();
});
test('ui hub: tooltips are per frame and capped; a throwing info box counts as a plugin error', () => {
  const hub = new PluginUiHub(); for (let i = 0; i < 20; i++) hub.addTooltip('t' + i);
  expect(hub.takeTooltips()).toHaveLength(8); expect(hub.takeTooltips()).toEqual([]);
  const m = new PluginManager(); m.register({ id: 'bad', name: 'Bad', start(ctx) { ctx.ui.addInfoBox({ id: 'b', icon: { text: '!' }, text: () => { throw new Error('boom'); } }); } }); m.setEnabled('bad', true);
  const box = [...m.ui.infoBoxes.values()][0];
  expect(m.guard('bad', 'infobox', () => box.spec.text())).toBeUndefined();
  expect(m.list().find(p => p.id === 'bad')!.errors).toBe(1);
});
test('colour runs follow <col> tags like the original text', () => {
  expect(colourRuns('Attack<col=ffff00> Goblin<col=c0ff00> (level: 2)')).toEqual([{ text: 'Attack', color: '#ffffff' }, { text: ' Goblin', color: '#ffff00' }, { text: ' (level: 2)', color: '#c0ff00' }]);
  expect(stripTags('<col=ff0000>Zamorak</col> wizard')).toBe('Zamorak wizard');
});

test('tooltip text: action + target with level colour, Walk here / Cancel / open menu hidden by default', () => {
  expect(tooltipText(hover('Attack', '<col=ffff00>Goblin<col=c0ff00> (level: 2)'), cfg)).toBe('Attack <col=ffff00>Goblin<col=c0ff00> (level: 2)');
  expect(tooltipText(hover('Attack', '<col=ffff00>Goblin<col=c0ff00> (level: 2)'), { ...cfg, levelColour: false })).toBe('Attack Goblin (level: 2)');
  expect(tooltipText(hover('Attack', '<col=ffff00>Goblin', 4), { ...cfg, moreOptions: true })).toBe('Attack <col=ffff00>Goblin<col=ffffff> / 2 more options');
  expect(tooltipText(hover('Walk here', '', 2), cfg)).toBeUndefined();
  expect(tooltipText(hover('Walk here', '', 2), { ...cfg, walkHere: true })).toBe('Walk here');
  expect(tooltipText(hover('Cancel', '', 1), cfg)).toBeUndefined();
  expect(tooltipText({ ...hover('Attack', 'Goblin'), menuOpen: true }, cfg)).toBeUndefined();
  expect(tooltipText(hover('Examine', 'Tree'), { ...cfg, examine: false })).toBeUndefined();
  expect(tooltipText(undefined, cfg)).toBeUndefined();
});
test('tooltips plugin asks the host for the hover state every frame and shows it at the pointer', () => {
  const m = new PluginManager(); m.ui.services.hover = () => hover('Attack', '<col=ffff00>Goblin<col=c0ff00> (level: 2)');
  const t = new TooltipsPlugin(); m.register(t); m.setEnabled('tooltips', true);
  expect(m.isEnabled('tooltips')).toBe(true);
  t.onRender(); expect(m.ui.takeTooltips()).toEqual(['Attack <col=ffff00>Goblin<col=c0ff00> (level: 2)']);
  m.setConfigValue('tooltips', 'follow', 'fixed'); t.onRender();
  expect(m.ui.takeTooltips()).toEqual([]); expect([...m.ui.overlays.keys()]).toEqual(['tooltips:fixed']);
});

test('status indicators: server drink messages start timers with the server durations, ticks count down, worn-off and death end them', () => {
  const w = fakeWorld(), m = new PluginManager(); m.services = services(w);
  const s = new StatusIndicatorsPlugin(); m.register(s); m.setEnabled('status-indicators', true);
  const chat = (text: string) => m.emit('chat', { type: 0, kind: 'game', text });
  chat('You drink some of your antifire.');
  expect(s.timers.get('antifire')).toBe(600); expect(s.seconds('antifire')).toBe(360);
  chat('You drink some of your super antipoison.'); expect(s.timers.get('antipoison')).toBe(600);
  chat('You drink some of your sanfew serum.'); expect([s.timers.get('antipoison'), s.timers.get('antidisease')]).toEqual([600, 1500]);
  chat('You drink some of your overload.'); expect(s.timers.get('overload')).toBe(500);
  expect([...m.ui.infoBoxes.keys()].sort()).toEqual(['status-indicators:timer-antidisease', 'status-indicators:timer-antifire', 'status-indicators:timer-antipoison', 'status-indicators:timer-overload']);
  const box = m.ui.infoBoxes.get('status-indicators:timer-antifire')!.spec;
  expect(box.icon).toEqual({ item: 2452 }); expect(box.text()).toBe('6:00'); expect(box.color!()).toBe('#ffffff');
  for (let i = 0; i < 560; i++) m.emit('gameTick', { tick: i, at: 0 });
  expect(box.text()).toBe('24s'); expect(box.color!()).toBe('#ff3030'); // below the 30 s warning
  chat('Your antifire protection has worn off.'); expect(s.timers.has('antifire')).toBe(false);
  expect(m.ui.infoBoxes.has('status-indicators:timer-antifire')).toBe(false);
  chat('The effects of the overload potion have worn off.'); expect(s.timers.has('overload')).toBe(false);
  chat('<col=ff0000>Oh dear, you are dead!'); expect(s.timers.size).toBe(0); expect(m.ui.infoBoxes.size).toBe(0);
  chat('You drink some of your attack potion.'); expect(s.timers.size).toBe(0); // no timed effect
});
test('status indicators: a timer ends by itself after its ticks; potions off hides the boxes', () => {
  const m = new PluginManager(); m.services = services(fakeWorld());
  const s = new StatusIndicatorsPlugin(); m.register(s); m.setEnabled('status-indicators', true);
  s.message('You drink some of your recover special.');
  for (let i = 0; i < 50; i++) m.emit('gameTick', { tick: i, at: 0 });
  expect(s.timers.size).toBe(0);
  s.message('You drink some of your antipoison.'); m.setConfigValue('status-indicators', 'potions', false);
  expect(m.ui.infoBoxes.size).toBe(0); expect(s.timers.get('antipoison')).toBe(150);
});
test('status indicators: every drink name maps to a known effect; durations match the server source', () => {
  for (const list of Object.values(DRINKS)) for (const [k] of list) expect(EFFECTS[k]).toBeDefined();
  expect(DRINKS['antipoison++']).toEqual([['antipoison', 1200]]); expect(DRINKS['antidote+ mix']).toEqual([['antipoison', 900]]);
  expect(formatTime(359.4)).toBe('6:00'); expect(formatTime(5)).toBe('5s');
});
test('status indicators: boosted and drained combat levels against the level from experience, with the skill sprite', () => {
  const w = fakeWorld(), m = new PluginManager(); m.services = services(w);
  w.xp[2] = xpForLevel(50); w.levels[2] = 56; w.xp[1] = xpForLevel(40); w.levels[1] = 37; w.xp[0] = xpForLevel(30); w.levels[0] = 30;
  const s = new StatusIndicatorsPlugin(); m.register(s); m.setEnabled('status-indicators', true);
  const keys = [...m.ui.infoBoxes.keys()].sort();
  expect(keys).toEqual(['status-indicators:boost-1', 'status-indicators:boost-2']);
  const str = m.ui.infoBoxes.get('status-indicators:boost-2')!.spec, def = m.ui.infoBoxes.get('status-indicators:boost-1')!.spec;
  expect([str.text(), str.color!(), def.text(), def.color!()]).toEqual(['56/50', '#00ff00', '37/40', '#ff3030']);
  expect(str.icon).toEqual({ sprite: SKILL_SPRITES[2] });
  w.levels[2] = 50; m.emit('skill', { skill: 2, name: 'Strength', level: 50, prevLevel: 56, xp: w.xp[2], prevXp: w.xp[2], gained: 0 });
  expect(m.ui.infoBoxes.has('status-indicators:boost-2')).toBe(false);
  m.setConfigValue('status-indicators', 'boosts', 'off'); expect(m.ui.infoBoxes.size).toBe(0);
});

test('xp table and skill sprites', () => {
  expect([levelForXp(0), levelForXp(83), levelForXp(82), levelForXp(13_034_431), levelForXp(200_000_000), levelForXp(200_000_000, 24)]).toEqual([1, 2, 1, 99, 99, 120]);
  expect(SKILL_SPRITES).toHaveLength(25); expect(new Set(SKILL_SPRITES).size).toBe(25);
});
test('xp tracker: actions and time left, progress, per-skill reset and its sidebar panel', () => {
  const m = new PluginManager(); m.services = services(fakeWorld());
  const xp = new XpTrackerPlugin(); let now = 0; xp.now = () => now; m.register(xp); m.setEnabled('xp-tracker', true);
  expect([...m.ui.panels.keys()]).toEqual(['xp-tracker:panel']);
  for (let i = 0; i < 4; i++) { now += 15_000; m.emit('skill', { skill: 8, name: 'Woodcutting', level: 1, prevLevel: 1, xp: 25 * (i + 1), prevXp: 25 * i, gained: 25 }); }
  const r = xp.rows.get(8)!, s = XpTrackerPlugin.stats(r, now);
  expect([r.gained, r.actions]).toEqual([100, 4]);
  expect(s.level).toBe(2); expect(s.left).toBe(174 - 100); expect(s.actionsLeft).toBe(3); // 74 xp at 25 per log
  expect(s.rate).toBe(6000); expect(Math.round(s.timeLeftMs / 1000)).toBe(44);
  expect(s.progress).toBeCloseTo((100 - 83) / (174 - 83));
  xp.reset(8); expect(xp.rows.size).toBe(0);
});

test('ground markers: Shift + right-click adds Mark tile, choosing it toggles a marker saved per region', () => {
  const w = fakeWorld(), m = new PluginManager(); m.services = { ...services(w), pointer: () => ({ x: 0, y: 0, tile: { x: 3201, y: 3202 } }) };
  const g = new GroundMarkersPlugin(); m.register(g); m.setEnabled('ground-markers', true);
  const menu = () => [{ option: 'Walk here', target: '', kind: 'walk' as const, id: 'walk:walk-here', run() {} }, { option: 'Cancel', target: '', kind: 'cancel' as const, id: 'cancel:cancel', run() {} }];
  const info = (shift: boolean) => ({ modifiers: { shift, ctrl: false, alt: false }, pointer: { x: 0, y: 0 }, targetMode: false });
  const plain = menu(); m.menuReorder(plain, info(false)); expect(plain).toHaveLength(2);
  const e = menu(); m.menuReorder(e, info(true)); m.menuReorder(e, info(true)); // idempotent
  expect(e.map(x => x.option)).toEqual(['Walk here', 'Mark tile', 'Cancel']);
  e[1].run(); expect(g.find(3201, 3202, 0)).toBeDefined();
  expect(JSON.parse(localStorage.getItem('rs623-plugin:ground-markers:points')!)[regionOf(3201, 3202)]).toEqual([{ x: 3201, y: 3202, plane: 0, color: '#ffff00' }]);
  const again = menu(); m.menuReorder(again, info(true)); expect(again[1].option).toBe('Unmark tile');
  again[1].run(); expect(g.find(3201, 3202, 0)).toBeUndefined();
  const g2 = new GroundMarkersPlugin(); g.toggle(3100, 3100, 0); m.unregister('ground-markers'); m.register(g2); m.setEnabled('ground-markers', true);
  expect(g2.find(3100, 3100, 0)).toBeDefined(); // reloaded from storage
});
test('tile indicators draw the destination, true and hovered tiles through the terrain projection', () => {
  const w = fakeWorld(), m = new PluginManager(); m.services = { ...services(w), pointer: () => ({ x: 0, y: 0, tile: { x: 3205, y: 3205 } }) };
  m.ui.services.destination = () => ({ x: 3210, y: 3200, plane: 0 });
  const t = new TileIndicatorsPlugin(); m.register(t); m.setEnabled('tile-indicators', true);
  m.setConfigValue('tile-indicators', 'current', true); m.setConfigValue('tile-indicators', 'hovered', true);
  t.onMouse({ type: 'move', x: 0, y: 0, button: 0, deltaY: 0, shift: false, ctrl: false, alt: false, inScene: true, overUi: false });
  const strokes: string[] = [], moved: number[][] = [];
  const ctx = { beginPath() {}, moveTo: (x: number, y: number) => moved.push([x, y]), lineTo() {}, closePath() {}, fill() {}, stroke() { strokes.push(this.strokeStyle); }, strokeStyle: '', fillStyle: '', lineWidth: 0, lineJoin: '' } as any;
  w.index = 5; // logged in
  t.onRender(makeGraphics(ctx, 512, 334, { tileToScreen: (x: number, y: number) => ({ x, y }), actors: { headOf: () => false } }, 1));
  expect(strokes).toEqual(['#00ffff', '#c8c8c8', '#ffff00']);
  expect(moved).toEqual([[3200, 3200], [3210, 3200], [3205, 3205]]);
});
