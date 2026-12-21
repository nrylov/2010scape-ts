import { test, expect, describe } from 'bun:test';
import { GestureMachine } from '../src/mobile/gestures.ts';
import { resolveMobile } from '../src/mobile/mode.ts';
import { shellButtons, logicalInsets } from '../src/layout/mobile.ts';
import { computeLayout, initialMode, setLayoutFill, mobileUiDensity } from '../src/layout/display.ts';
import { frameBoxes, RAIL, MobileFrame, type FrameConfig } from '../src/mobile/frame.ts';
import { resolveHitSlop } from '../src/mobile/hitslop.ts';
import { layoutWidget } from '../src/ui/layout.ts';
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

test('a lost pointer up is detectable (the touch layer cancels the stale gesture on the next down)', () => {
  const g = new GestureMachine({ longPressMs: 450, slop: 10 });
  g.down(1, 10, 10, 0, 'ui'); expect(g.has(1)).toBe(true); expect(g.active).toBe(true);
  g.cancel(); expect(g.has(1)).toBe(false); expect(g.active).toBe(false);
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
  test('mobile gameframe density follows Scorpia: 534 wide upright, ~487-503 high on landscape phones, 1:1 on tablets', () => {
    expect(mobileUiDensity(440, 956)).toBeCloseTo(534 / 440, 6);
    expect(Math.round(915 * mobileUiDensity(915, 412))).toBeGreaterThanOrEqual(820);
    expect(Math.round(412 * mobileUiDensity(915, 412))).toBe(503);
    expect(mobileUiDensity(1366, 1024)).toBe(1);
    const f = computeLayout(2, 440, 956, 3, true);
    expect(f.logicalWidth).toBe(534); expect(Math.abs(f.logicalWidth * f.scale - 440)).toBeLessThan(1); expect(Math.abs(f.logicalHeight * f.scale - 956)).toBeLessThan(1.5);
    // the mobile login screens keep the classic fill (765x503 minimum frame), desktop and fixed are unaffected
    expect(computeLayout(2, 578, 372, 1, 'classic').logicalHeight).toBe(503);
    expect(computeLayout(2, 578, 372, 1, false).logicalWidth).toBe(765);
    expect(computeLayout(1, 578, 372, 1, true).logicalWidth).toBe(765);
    expect(computeLayout(2, 1200, 800, 1, false)).toMatchObject({ logicalWidth: 1200, logicalHeight: 800, scale: 1 });
  });
  test('fill selects the resizable mode unless ?mode= says otherwise', () => {
    setLayoutFill(true);
    try { expect(initialMode(1, '')).toBe(2); expect(initialMode(2, '?mode=fixed')).toBe(1); } finally { setLayoutFill(false); }
    expect(initialMode(1, '')).toBe(1);
  });
  const cfg = (o: Partial<FrameConfig>): FrameConfig => ({ orientation: 'landscape', insets: { top: 0, right: 30, bottom: 20, left: 30 }, leftReserve: 50, panelOpen: false, chatOpen: true, ...o });
  test('landscape frame: chat top-left after the buttons, stone rail bottom-right, panel beside it, modal centred in the free part', () => {
    const B = frameBoxes(1117, 503, cfg({}), { modalOpen: false, chatModalOpen: false });
    expect(B.bar).toEqual({ x: 80, y: 0, w: 519, h: 23 }); expect(B.chat.y).toBe(23);
    expect(B.stones.x + B.stones.w).toBeLessThanOrEqual(1117 - 30); expect(B.stones.y + B.stones.h).toBeLessThanOrEqual(503 - 20);
    expect(B.stones.h).toBe(8 * 37); expect(B.panel.x + B.panel.w).toBeLessThan(B.stones.x);
    expect(B.panelShown).toBe(false); expect(B.chatShown).toBe(true);
    const M = frameBoxes(1117, 503, cfg({}), { modalOpen: true, chatModalOpen: false });
    expect(M.panelShown).toBe(true); expect(M.chatShown).toBe(false); // the modal is painted under the chat: the chat makes way
    expect(M.modal.x + M.modal.w).toBeLessThanOrEqual(M.panel.x); expect(M.modal.x).toBeGreaterThanOrEqual(30 + 50);
    expect(frameBoxes(1117, 503, cfg({ chatOpen: false }), { modalOpen: false, chatModalOpen: true }).chatShown).toBe(true); // dialogue
  });
  test('portrait frame: chat at the bottom, rail and panel above it, modal resting on the rail', () => {
    const B = frameBoxes(534, 1185, cfg({ orientation: 'portrait', insets: { top: 32, right: 0, bottom: 21, left: 0 }, leftReserve: 0 }), { modalOpen: true, chatModalOpen: false });
    expect(B.bar.y + B.bar.h).toBe(1185 - 21); expect(B.chat.y + B.chat.h).toBe(B.bar.y);
    expect(B.stones.y + B.stones.h).toBeLessThan(B.chat.y); expect(B.panel.y + B.panel.h).toBe(B.stones.y + B.stones.h);
    expect(B.modal.y + B.modal.h).toBeLessThan(B.stones.y); expect(B.modal.x).toBe(11); expect(B.modal.y).toBeGreaterThanOrEqual(32);
  });
  test('stone rail: every original stone once, layers move together keeping their offset inside the cell', () => {
    expect(new Set(RAIL.flat()).size).toBe(16);
    const att = new Map<number, number>(), f = new MobileFrame(att);
    const mk = (id: number, parent: number, x: number, y: number, w = 30, h = 37, xMode = 2, yMode = 2) => ({ id: (746 << 16) | id, parent, childIndex: -1, rawX: x, rawY: y, rawWidth: w, rawHeight: h, xMode, yMode, widthMode: 0, heightMode: 0, layout: { x: 0, y: 0, width: w, height: h, aspectWidth: 1, aspectHeight: 1 } }) as never;
    const block = mk(16, -1, 0, 0, 240, 74); (block as any).layout = layoutWidget(block, 1117, 503); f.adjust(block, 1117, 503);
    // Inventory: stone 36+4 (raw 90,37 -> native 120,0), icon 20+4 (raw 94,43 -> native 124,9)
    const st = mk(40, (746 << 16) | 18, 90, 37), ic = mk(24, (746 << 16) | 19, 94, 43, 22, 22);
    f.adjust(st, 60, 296); f.adjust(ic, 60, 296);
    expect([(st as any).layout.x, (st as any).layout.y]).toEqual([0, 0]); // rail column 1, row 1
    expect([(ic as any).layout.x, (ic as any).layout.y]).toEqual([4, 9]);
    expect((block as any).layout).toMatchObject({ width: 60, height: 296 });
  });
  test('shell buttons: a 44 px pitch column, top-left in landscape (chat to their right), above the chat in portrait', () => {
    const L = shellButtons(956, 440, { top: 0, right: 62, bottom: 21, left: 62 }, 4);
    expect(L.buttons[0]).toEqual({ x: 66, y: 4, w: 40, h: 40 }); expect(L.buttons[1].y - L.buttons[0].y).toBe(44); expect(L.leftReserveCss).toBe(48);
    const P = shellButtons(440, 956, { top: 62, right: 0, bottom: 34, left: 0 }, 4, 800);
    expect(P.buttons[0].y + P.buttons[0].h).toBe(796); expect(P.leftReserveCss).toBe(0);
    expect(logicalInsets({ top: 0, right: 24.2, bottom: 16, left: 0 }, 1.22)).toEqual({ top: 0, right: 30, bottom: 20, left: 0 });
  });
  test('touch hit-slop moves a near miss onto a small target, never off a hit', () => {
    const t = [{ x: 100, y: 100, w: 20, h: 14 }, { x: 0, y: 0, w: 60, h: 60 }];
    expect(resolveHitSlop(110, 95, t, { minTarget: 32, maxSlop: 10 })).toEqual({ x: 110, y: 107 });
    expect(resolveHitSlop(10, 10, t, { minTarget: 32, maxSlop: 10 })).toBeNull();
    expect(resolveHitSlop(110, 80, t, { minTarget: 32, maxSlop: 10 })).toBeNull();
  });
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
