import { beforeEach, expect, test } from 'bun:test';
import { PluginManager } from '../src/plugins/manager.ts';
import { XpGlobesPlugin, globeLevel, placeRow } from '../src/plugins/samples/xp-globes.ts';
import { xpForLevel } from '../src/plugins/samples/skills.ts';
import { WorldObserver } from '../src/plugins/observer.ts';
import { ServerOp } from '../src/game/shared/protocol.ts';
import type { MouseInfo, OverlayRect, OverlayView } from '../src/plugins/api.ts';
import { fakeWorld, resetStorage, services } from './plugins-helpers.ts';

beforeEach(resetStorage);

function setup() {
  const w = fakeWorld(), m = new PluginManager(); m.services = services(w);
  const p = new XpGlobesPlugin(); let now = 1000; p.now = () => now; p.touch = () => false;
  m.register(p); m.setEnabled('xp-globes', true);
  const obs = new WorldObserver(m, () => m.services);
  const gain = (skill: number, xp: number) => { w.xp[skill] = xp; obs.packet(ServerOp.Skill, Uint8Array.of(skill)); };
  for (let i = 0; i < 25; i++) gain(i, 0); // login burst
  let pointer = { x: -1, y: -1 }, obstacles: OverlayRect[] = [];
  const view: OverlayView = { width: 512, height: 334, pointer: () => pointer, obstacles: () => obstacles };
  const spec = () => m.ui.overlays.get('xp-globes:row')!.spec;
  return { m, p, gain, view, frame: () => spec().retained!(view), point: (x: number, y: number) => { pointer = { x, y }; }, block: (o: OverlayRect[]) => { obstacles = o; }, advance: (ms: number) => { now += ms; } };
}

test('only gains show globes, side by side in skill order, and they fade then expire', () => {
  const t = setup();
  expect(t.frame()).toBeUndefined();
  t.gain(14, 40); t.gain(0, 100);
  const a = t.frame()!;
  expect([a.width, a.height, a.x, a.y]).toEqual([86, 40, 213, 4]);
  expect(t.p.globes.map(g => g.skill)).toEqual([0, 14]);
  expect(t.frame()!.key).toBe(a.key); // unchanged: no redraw
  t.advance(10_300); expect(t.frame()!.key).not.toBe(a.key); // fading
  t.advance(400); expect(t.frame()).toBeUndefined(); expect(t.p.globes).toHaveLength(0);
});

test('at most five globes: the oldest makes room', () => {
  const t = setup();
  for (let i = 0; i < 6; i++) { t.gain(i, 10); t.advance(10); }
  expect(t.p.globes.map(g => g.skill)).toEqual([1, 2, 3, 4, 5]);
});

test('hovering keeps a globe and lists level, XP, XP left, XP/hour and optionally the total level', () => {
  const t = setup();
  t.gain(0, 100);
  const r = t.frame()!;
  t.point(r.x + 20, r.y + 20);
  t.m.setConfigValue('xp-globes', 'totalLevel', true);
  for (let i = 0; i < 4; i++) { t.advance(8000); t.frame(); }
  expect(t.p.globes).toHaveLength(1);
  const text = t.m.ui.takeTooltips().join('\n').replace(/<[^>]*>/g, '');
  expect(text).toContain('Attack level 2'); expect(text).toContain('XP: 100'); expect(text).toContain(`To next level: ${xpForLevel(3) - 100}`); expect(text).toContain('XP/hour:'); expect(text).toContain('Total level: 26');
});

test('a click on a globe is kept from the game; on touch it toggles the figures', () => {
  const t = setup(); t.gain(0, 100);
  const r = t.frame()!, mouse = (type: MouseInfo['type'], overUi = false) => t.p.onMouse({ type, button: 0, overUi } as MouseInfo);
  t.point(5, 200); expect(mouse('down')).toBe(false); expect(mouse('up')).toBe(false);
  t.point(r.x + 20, r.y + 20); expect(mouse('down', true)).toBe(false);
  t.p.touch = () => true; t.frame(); expect(t.m.ui.takeTooltips()).toEqual([]); // a resting finger position is not a hover
  expect(mouse('down')).toBe(true); expect(mouse('up')).toBe(true);
  t.frame(); expect(t.m.ui.takeTooltips().length).toBeGreaterThan(2);
  mouse('down'); mouse('up'); t.frame(); expect(t.m.ui.takeTooltips()).toEqual([]);
});

test('virtual levels continue past 99 only when asked', () => {
  const xp = xpForLevel(105);
  expect(globeLevel(xp, 0, false)).toMatchObject({ level: 99, atMax: true, progress: 1 });
  expect(globeLevel(xp, 0, true)).toMatchObject({ level: 105, atMax: false, progress: 0 });
});

test('the row keeps clear of interfaces, shrinks when narrow and hides when covered', () => {
  const view = { width: 512, height: 334 };
  expect(placeRow(view, [], 3, 40)).toMatchObject({ x: 190, y: 4, n: 3 });
  // something over the centre: beside it
  const side = placeRow(view, [{ x: 200, y: 0, w: 110, h: 60 }], 2, 40)!;
  expect(side.x + side.width <= 200 || side.x >= 310).toBe(true);
  // full-width bar at the top: below it
  expect(placeRow(view, [{ x: 0, y: 0, w: 512, h: 23 }], 2, 40)).toMatchObject({ x: 213, y: 27 });
  // chat top-left and minimap top-right leaving a narrow gap: fewer globes
  expect(placeRow(view, [{ x: 0, y: 0, w: 200, h: 334 }, { x: 300, y: 0, w: 212, h: 334 }], 5, 40)!.n).toBe(2);
  expect(placeRow(view, [{ x: 0, y: 0, w: 512, h: 334 }], 1, 40)).toBeUndefined();
});
