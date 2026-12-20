import { test, expect, describe } from 'bun:test';
import { GestureMachine } from '../src/mobile/gestures.ts';
import { resolveMobile } from '../src/mobile/mode.ts';
import { computeMobileLayout, fitInto, unmagnify, STONE_ORDER } from '../src/layout/mobile.ts';
import { computeLayout, initialMode, setLayoutFill } from '../src/layout/display.ts';
import { keySpec } from '../src/mobile/keyboard.ts';

const types = (a: { type: string }[]) => a.map(x => x.type);

describe('gestures', () => {
  test('tap: hover + click at the start point', () => {
    const g = new GestureMachine();
    expect(g.down(1, 100, 100, 0, 'scene')).toEqual([]);
    expect(g.move(1, 104, 103, 50)).toEqual([]); // inside the slop
    const a = g.up(1, 104, 103, 120);
    expect(types(a)).toEqual(['hover', 'click', 'end']);
    expect(a[1]).toMatchObject({ x: 100, y: 100 });
    expect(g.active).toBe(false);
  });
  test('long press opens the menu; release in place keeps it, sliding selects', () => {
    const g = new GestureMachine();
    g.down(1, 50, 50, 0, 'ui');
    expect(g.tick(300)).toEqual([]);
    expect(g.longPressIn(300)).toBe(150);
    expect(types(g.tick(460))).toEqual(['hover', 'menu']);
    expect(types(g.up(1, 51, 50, 600))).toEqual(['end']); // stationary: menu stays open
    const h = new GestureMachine();
    h.down(1, 50, 50, 0, 'scene'); h.tick(500);
    expect(types(h.move(1, 50, 90, 550))).toEqual(['hover']);
    const u = h.up(1, 50, 90, 600);
    expect(types(u)).toEqual(['click', 'end']); expect(u[0]).toMatchObject({ x: 50, y: 90 });
  });
  test('drag on the scene is camera input, never a click', () => {
    const g = new GestureMachine();
    g.down(1, 0, 0, 0, 'scene');
    const a = g.move(1, 30, 5, 20);
    expect(a).toEqual([{ type: 'camera', dx: 30, dy: 5 }]);
    expect(g.move(1, 40, 15, 40)).toEqual([{ type: 'camera', dx: 10, dy: 10 }]);
    expect(g.tick(1000)).toEqual([]); // no long press once moving
    expect(types(g.up(1, 40, 15, 1100))).toEqual(['end']);
  });
  test('drag over the interface is a left-button drag; a second finger releases it at the start', () => {
    const g = new GestureMachine();
    g.down(1, 10, 10, 0, 'ui');
    expect(types(g.move(1, 40, 10, 20))).toEqual(['dragStart', 'dragMove']);
    expect(types(g.move(1, 60, 10, 40))).toEqual(['dragMove']);
    expect(g.down(2, 200, 200, 50, 'ui')).toEqual([{ type: 'dragEnd', x: 10, y: 10 }]);
    const n = new GestureMachine(); n.down(1, 10, 10, 0, 'ui'); n.move(1, 40, 10, 20);
    expect(n.up(1, 45, 12, 30)[0]).toEqual({ type: 'dragEnd', x: 45, y: 12 });
  });
  test('scroll lists: vertical drag becomes scroll deltas', () => {
    const g = new GestureMachine();
    g.down(1, 10, 100, 0, 'scroll');
    expect(g.move(1, 10, 80, 10)).toEqual([{ type: 'scroll', x: 10, y: 100, dy: -20 }]);
    expect(g.move(1, 10, 70, 20)).toEqual([{ type: 'scroll', x: 10, y: 100, dy: -10 }]);
  });
  test('pinch zoom on the scene, two-finger scroll over the interface', () => {
    const g = new GestureMachine();
    g.down(1, 100, 100, 0, 'scene'); g.down(2, 200, 100, 10, 'scene');
    const z = g.move(2, 300, 100, 20);
    expect(z.length).toBe(1); expect(z[0].type).toBe('zoom'); expect((z[0] as { factor: number }).factor).toBeCloseTo(2, 5);
    expect(types(g.up(1, 100, 100, 30))).toEqual([]);
    expect(types(g.up(2, 300, 100, 40))).toEqual(['end']);
    const s = new GestureMachine();
    s.down(1, 100, 100, 0, 'ui'); s.down(2, 140, 100, 5, 'ui');
    expect(s.move(1, 100, 80, 10)).toEqual([{ type: 'scroll', x: 120, y: 90, dy: -10 }]);
  });
  test('open menu: the finger tracks and a tap selects; cancel releases drags', () => {
    const g = new GestureMachine();
    expect(types(g.down(1, 5, 5, 0, 'menu'))).toEqual(['hover']);
    expect(types(g.up(1, 5, 5, 50))).toEqual(['click', 'end']);
    const c = new GestureMachine(); c.down(1, 0, 0, 0, 'ui'); c.move(1, 50, 0, 10);
    expect(c.cancel()).toEqual([{ type: 'dragEnd', x: 0, y: 0 }, { type: 'end' }]);
    expect(c.active).toBe(false);
  });
});

describe('mode', () => {
  const touch = { coarse: true, maxTouchPoints: 5 }, desk = { coarse: false, maxTouchPoints: 0 };
  test('query wins, then stored, then auto', () => {
    expect(resolveMobile('?mobile=1', 'off', desk)).toBe(true);
    expect(resolveMobile('?mobile=0', 'on', touch)).toBe(false);
    expect(resolveMobile('', 'on', desk)).toBe(true);
    expect(resolveMobile('', 'off', touch)).toBe(false);
    expect(resolveMobile('', null, touch)).toBe(true);
    expect(resolveMobile('', null, desk)).toBe(false);
    expect(resolveMobile('', null, { coarse: true, maxTouchPoints: 0, touchEvents: true })).toBe(true);
  });
});

describe('layout', () => {
  test('fill: the resizable frame covers a stage smaller than 765x503 at one scale', () => {
    const f = computeLayout(2, 578, 372, 3, true);
    expect(f.logicalHeight).toBe(503); expect(f.logicalWidth).toBeGreaterThanOrEqual(765);
    expect(Math.abs(f.logicalWidth * f.scale - 578)).toBeLessThan(1.5); expect(Math.abs(f.logicalHeight * f.scale - 372)).toBeLessThan(1.5);
    const big = computeLayout(2, 1200, 800, 1, true); expect([big.logicalWidth, big.logicalHeight, big.scale]).toEqual([1200, 800, 1]);
    // desktop (no fill) keeps the letterboxed minimum frame; fixed mode is never affected
    expect(computeLayout(2, 578, 372, 1, false).logicalWidth).toBe(765);
    expect(computeLayout(1, 578, 372, 1, true).logicalWidth).toBe(765);
  });
  test('fill selects the resizable mode unless ?mode= says otherwise', () => {
    setLayoutFill(true);
    try { expect(initialMode(1, '')).toBe(2); expect(initialMode(2, '?mode=fixed')).toBe(1); } finally { setLayoutFill(false); }
    expect(initialMode(1, '')).toBe(1);
  });
  test('landscape phone: hotkeys left, two stone columns right, stage between the insets', () => {
    const L = computeMobileLayout(852, 393, { top: 0, right: 59, bottom: 21, left: 59 }, { inGame: true });
    expect(L.orientation).toBe('landscape');
    expect(L.hotkeys).toEqual({ x: 59, y: 0, w: 52, h: 372 });
    expect(L.stones).toEqual({ x: 852 - 59 - 100, y: 0, w: 100, h: 372 });
    expect(L.stage).toEqual({ x: 111, y: 0, w: 852 - 118 - 52 - 100, h: 372 });
    expect(L.stoneCols).toBe(2); expect(L.stoneH).toBe(46); expect(L.magnify).toBe(true);
    const c = computeMobileLayout(852, 393, { top: 0, right: 59, bottom: 21, left: 59 }, { inGame: true, collapsed: true });
    expect(c.stoneCols).toBe(1); expect(c.stage.w).toBe(L.stage.w + 48);
    const login = computeMobileLayout(852, 393, { top: 0, right: 0, bottom: 0, left: 0 }, { inGame: false });
    expect(login.stones.w).toBe(0); expect(login.stage.w).toBe(852 - 52);
  });
  test('portrait phone: stage, dock, hotkeys, 2x8 stones; tablets have no dock', () => {
    const L = computeMobileLayout(393, 852, { top: 59, right: 0, bottom: 34, left: 0 }, { inGame: true });
    expect(L.orientation).toBe('portrait');
    expect(L.stage.y).toBe(59); expect(L.stage.w).toBe(393);
    expect(L.stage.h).toBeGreaterThanOrEqual(Math.ceil(503 * 393 / 765));
    expect(L.dock).toBeDefined(); expect(L.dock!.y).toBe(59 + L.stage.h);
    expect(L.stones.y + L.stones.h).toBe(852 - 34);
    expect(L.stoneCols * L.stoneRows).toBe(16);
    const tab = computeMobileLayout(768, 1024, { top: 0, right: 0, bottom: 0, left: 0 }, { inGame: true });
    expect(tab.dock).toBeUndefined(); expect(tab.uiScale).toBe(1); expect(tab.magnify).toBe(false);
  });
  test('magnifier mapping round-trips to the original interface position', () => {
    const src = { x: 770, y: 255, w: 200, h: 271 }, dst = fitInto(200, 271, { x: 400, y: 0, w: 300, h: 372 }, 1.6, 'right');
    expect(dst.x + dst.w).toBe(700); expect(dst.scale).toBeCloseTo(372 / 271, 5);
    const canvas = { left: 100, top: 0, cssScale: 0.739 };
    const p = unmagnify(dst.x + dst.w / 2, dst.y + dst.h / 2, dst, src, canvas);
    expect(p.x).toBeCloseTo(100 + (770 + 100) * 0.739, 1); expect(p.y).toBeCloseTo((255 + 135.5) * 0.739, 1);
  });
  test('stone order covers the 16 original stones once', () => { expect(new Set(STONE_ORDER).size).toBe(16); });
});

describe('keyboard', () => {
  test('AWT-compatible key identities', () => {
    expect(keySpec('a')).toEqual({ key: 'a', code: 'KeyA', keyCode: 65, shift: false });
    expect(keySpec('Q')).toMatchObject({ code: 'KeyQ', keyCode: 81, shift: true });
    expect(keySpec('7')).toMatchObject({ code: 'Digit7', keyCode: 55 });
    expect(keySpec('!')).toMatchObject({ code: 'Digit1', keyCode: 49, shift: true });
    expect(keySpec(' ')).toMatchObject({ code: 'Space', keyCode: 32 });
    expect(keySpec('Enter')).toMatchObject({ code: 'Enter', keyCode: 13 });
    expect(keySpec('Backspace')).toMatchObject({ keyCode: 8 });
  });
});

test('a touch outside an open menu only dismisses it', () => {
  const g = new GestureMachine();
  expect(types(g.down(1, 5, 5, 0, 'dismiss'))).toEqual(['hover']);
  expect(g.move(1, 50, 50, 10)).toEqual([]);
  expect(types(g.up(1, 50, 50, 20))).toEqual(['end']);
});
