import { test, expect, describe } from 'bun:test';
import { GestureMachine, type Action } from '../src/mobile/gestures.ts';
import { TouchInput } from '../src/mobile/touch.ts';
import { resolveMobile } from '../src/mobile/mode.ts';
import { shellButtons, logicalInsets } from '../src/layout/mobile.ts';
import { computeLayout, computeScreenLayout, fixedScreenSize, isOwnScreen, initialMode, setLayoutFill, mobileUiDensity } from '../src/layout/display.ts';
import { OPEN_STONE_SPRITE, frameBoxes, railCell, RAIL, MINIMAP_W, MINIMAP_H, MobileFrame, type FrameConfig, type Box } from '../src/mobile/frame.ts';
import { resolveHitSlop, snapToHits } from '../src/mobile/hitslop.ts';
import { isPressable } from '../src/ui/state.ts';
import { layoutWidget } from '../src/ui/layout.ts';
import { keySpec } from '../src/mobile/keyboard.ts';
import { textFieldAt } from '../src/mobile/textFields.ts';
import { settleViewport, type ViewportWindow } from '../src/mobile/viewport.ts';
import type { PaintHit } from '../src/ui/painter.ts';
import { leftColumn } from '../src/layout/mobile.ts';
import { laidBack, railShape } from '../src/mobile/frame.ts';
import { HotkeyModes, parseHotkeys, DEFAULT_LAYOUTS, TAPDROP_KEEP_MS } from '../src/mobile/hotkeys.ts';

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
    expect(types(u)).toEqual(['select', 'end']); expect(u[0]).toMatchObject({ x: 50, y: 90 });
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
    expect(types(g.up(1, 5, 5, 50))).toEqual(['select', 'end']);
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

describe('releasing a finger that tracks a menu', () => {
  /** The mouse events TouchInput.run dispatches for `actions`, with an original menu that a pointer move far off it closes. */
  function run(actions: Action[], menu: { open: boolean }) {
    const sent: string[] = [], g = globalThis as Record<string, unknown>;
    const saved = ['window', 'document', 'MouseEvent'].map(k => [k, g[k]] as const);
    const target = { dispatchEvent: (e: { type: string; clientX: number; clientY: number }) => { sent.push(e.type); if (e.type === 'mousemove' && e.clientY > 200) menu.open = false; if (e.type === 'mousedown') menu.open = false; return true; } };
    g.window = { addEventListener() {}, removeEventListener() {}, setTimeout: () => 0 };
    g.document = { elementsFromPoint: () => [] };
    g.MouseEvent = class { constructor(readonly type: string, init: object) { Object.assign(this, init); } };
    try {
      const touch = new TouchInput({ stage: target as unknown as HTMLElement, camera() {}, surface: () => ({ classify: () => 'scene', outsideOpenMenu: () => false, menuOpen: () => menu.open, viewSize: () => ({ w: 400, h: 800 }) }) });
      touch.run(actions); touch.dispose();
    } finally { for (const [k, v] of saved) g[k] = v; }
    return sent;
  }
  test('over the menu it clicks (the open menu picks the row)', () => {
    expect(run([{ type: 'select', x: 50, y: 90 }], { open: true })).toEqual(['mousemove', 'mousemove', 'mousedown', 'mouseup']);
  });
  test('dragged off the menu it closes it and clicks nothing', () => {
    const menu = { open: true };
    expect(run([{ type: 'select', x: 50, y: 600 }], menu)).toEqual(['mousemove']);
    expect(menu.open).toBe(false);
  });
  test('with the menu already gone (dragged off and back) nothing is clicked', () => {
    expect(run([{ type: 'select', x: 50, y: 90 }], { open: false })).toEqual(['mousemove']);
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
    expect(B.rail).toEqual({ cols: 4, rows: 4, cw: 42, ch: 42 }); expect(B.stones.y).toBeGreaterThanOrEqual(186); // under the minimap
    expect(B.panel.x + B.panel.w).toBeLessThan(B.stones.x);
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
  test('stone rail: Scorpia order in two columns, or the same pairs as 4 x 4', () => {
    expect(new Set(RAIL.flat()).size).toBe(16);
    // column 1 from Inventory, column 2 from Stats; Settings (Options) in row 7 as Scorpia's wrench
    expect(RAIL[0].slice(0, 6)).toEqual([4, 5, 6, 7, 0, 2]); expect(RAIL[1].slice(0, 7)).toEqual([1, 13, 14, 11, 9, 10, 12]);
    expect([railCell(4, 2), railCell(1, 2), railCell(0, 2)]).toEqual([{ col: 0, row: 0 }, { col: 1, row: 0 }, { col: 0, row: 4 }]);
    expect([railCell(4, 4), railCell(1, 4), railCell(0, 4), railCell(12, 4)]).toEqual([{ col: 0, row: 0 }, { col: 1, row: 0 }, { col: 2, row: 0 }, { col: 3, row: 2 }]);
    expect(new Set(RAIL.flat().map(i => JSON.stringify(railCell(i, 4)))).size).toBe(16);
  });
  test('stone layers move to their cell: backgrounds fill it, icons scale about its centre', () => {
    const f = new MobileFrame(new Map<number, number>());
    const mk = (id: number, parent: number, x: number, y: number, w = 30, h = 37) => ({ id: (746 << 16) | id, parent, childIndex: -1, rawX: x, rawY: y, rawWidth: w, rawHeight: h, xMode: 0, yMode: 0, widthMode: 0, heightMode: 0, layout: { x: 0, y: 0, width: w, height: h, aspectWidth: 1, aspectHeight: 1 } }) as never;
    f.configure({ k: 1.2 });
    const block = mk(16, -1, 0, 0, 240, 74); (block as any).layout = layoutWidget(block, 1117, 503); f.adjust(block, 1117, 503);
    expect((block as any).layout).toMatchObject({ width: 200, height: 200 }); // 4 x 4 of 50 logical (42 CSS)
    // Skills (stone 36+1, native 30,0) is the second cell; its icon sits 4,4 into the native 30x37 stone
    const st = mk(37, (746 << 16) | 18, 30, 0), ic = mk(21, (746 << 16) | 19, 34, 4, 22, 22);
    f.adjust(st, 200, 200); f.adjust(ic, 200, 200);
    expect((st as any).layout).toMatchObject({ x: 50, y: 0, width: 50, height: 50 });
    expect((ic as any).layout).toMatchObject({ x: 60, y: 5, width: 30, height: 30 });
    expect(f.stretch(st)).toBe(true); expect(f.stretch(block)).toBe(false);
  });
  test('no stone overlap on any screen, safe area or interface size', () => {
    const screens: [number, number, number[]][] = [[360, 640, [24, 0, 16, 0]], [375, 667, [20, 0, 0, 0]], [412, 915, [24, 0, 16, 0]], [440, 956, [62, 0, 34, 0]],
      [640, 360, [0, 24, 16, 0]], [667, 375, [0, 0, 0, 0]], [852, 393, [0, 59, 21, 59]], [915, 412, [0, 24, 16, 0]], [956, 440, [0, 62, 21, 62]], [1024, 768, [0, 0, 0, 0]], [768, 1024, [20, 0, 0, 0]]];
    const meet = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    for (const [w, h, [t, r, b, l]] of screens) for (const size of [0.85, 1, 1.15]) {
      const d = mobileUiDensity(w, h, size), W = Math.floor(w * d), H = Math.floor(h * d), ins = logicalInsets({ top: t, right: r, bottom: b, left: l }, d);
      const orientation = w >= h ? 'landscape' : 'portrait';
      const c: FrameConfig = { orientation, k: d, insets: ins, leftReserve: orientation === 'landscape' ? Math.ceil(48 * d) : 0, panelOpen: true, chatOpen: true };
      for (const modalOpen of [false, true]) {
        const B = frameBoxes(W, H, c, { modalOpen, chatModalOpen: false }), at = `${w}x${h} size ${size} modal ${modalOpen} ${JSON.stringify(B.rail)}`;
        const minimap: Box = { x: W - ins.right - MINIMAP_W, y: ins.top, w: MINIMAP_W, h: MINIMAP_H };
        const others: [string, Box][] = [['minimap', minimap], ['panel', B.panel], ...(B.chatShown ? [['chat', B.chat], ['bar', B.bar]] as [string, Box][] : [['bar', B.bar] as [string, Box]])];
        for (const [name, o] of others) expect(`${at} ${name} ${meet(B.stones, o)}`).toBe(`${at} ${name} false`);
        expect(`${at} panel/minimap ${meet(B.panel, minimap)}`).toBe(`${at} panel/minimap false`);
        const s = B.stones; expect(s.x >= ins.left && s.y >= ins.top && s.x + s.w <= W - ins.right && s.y + s.h <= H - ins.bottom).toBe(true);
        // touch target in CSS px: 40+ on current phones, never below what a small phone with a modal open leaves (the 623 stone, ~22x27)
        if (!modalOpen) { expect(B.rail.cw / d).toBeGreaterThanOrEqual(34); expect(B.rail.ch / d).toBeGreaterThanOrEqual(34); }
      }
    }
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

describe('hit slop on the login box (portrait phone)', () => {
  // painted rectangles of 596 at 390x844 CSS px (765x1655 logical)
  const hit = (x0: number, y0: number, x1: number, y1: number, listeners: number[] = [], hostAction?: () => void) =>
    ({ w: x1 - x0, h: y1 - y0, clip: [x0, y0, x1, y1] as const, widget: { listeners: new Map(listeners.map(l => [l, [1]])), options: [' '], hostAction } });
  const box = hit(293, 945, 309, 961, [], () => {}), label = hit(314, 943, 404, 963, [], () => {});
  const logIn = hit(293, 965, 473, 996, [1403, 1404, 1400]), password = hit(275, 911, 493, 938, [1404, 1412, 1400]);
  const hover = hit(455, 946, 500, 960, [1403, 1404]), background = hit(0, 0, 765, 1655, [1400]);
  const snap = (x: number, y: number) => snapToHits(x, y, [background, password, box, label, hover, logIn], h => isPressable(h.widget), 765 * 1655, 765 / 390);
  test('Log In and the fields keep every tap inside their bounds', () => {
    for (const r of [logIn, password, box, label]) {
      const [x0, y0, x1, y1] = r.clip;
      for (const x of [x0, (x0 + x1) >> 1, x1 - 1]) for (const y of [y0, (y0 + y1) >> 1, y1 - 1]) expect([x, y, snap(x, y)]).toEqual([x, y, null]);
    }
  });
  test('a near miss goes to the nearest target', () => {
    expect(snap(301, 964)).toEqual({ x: 301, y: 980 }); // 1 px above Log In, 3 px below the checkbox
    expect(snap(301, 962)).toEqual({ x: 301, y: 953 }); // the other way round
    expect(snap(280, 953)).toEqual({ x: 301, y: 953 }); // left of the checkbox
    expect(snap(380, 1002)).toEqual({ x: 380, y: 980 }); // below Log In
    expect(snap(380, 1100)).toBeNull();
  });
});

describe('side stones follow the side panel', () => {
  const stone = (sprite: number) => ({ id: (746 << 16) | 40, parent: (746 << 16) | 18, childIndex: -1, sprite }) as any;
  const frame = () => { const attachments = new Map<number, number>(); const f = new MobileFrame(attachments); f.update(1117, 503); return { f, attachments }; };
  test('no stone is highlighted while the panel is closed; open panel and modal show the scripts\' highlight', () => {
    const { f, attachments } = frame();
    expect(f.current!.panelShown).toBe(false);
    expect(f.blankSprite(stone(OPEN_STONE_SPRITE))).toBe(true);
    expect(f.blankSprite(stone(5))).toBe(false); // any other stone sprite is drawn
    f.configure({ panelOpen: true }); f.update(1117, 503);
    expect(f.blankSprite(stone(OPEN_STONE_SPRITE))).toBe(false);
    f.configure({ panelOpen: false }); f.update(1117, 503);
    expect(f.blankSprite(stone(OPEN_STONE_SPRITE))).toBe(true);
    attachments.set((746 << 16) | 8, 762); f.update(1117, 503); // bank: its inventory is in the panel
    expect(f.blankSprite(stone(OPEN_STONE_SPRITE))).toBe(false);
  });
});

describe('keyboard text fields', () => {
  const hit = (id: number, x: number, y: number, w: number, h: number, hooks: [number, number][] = [], text = '', press = false) =>
    ({ x, y, w, h, clip: [x, y, x + w, y + h], widget: { id, text, press, listeners: new Map(hooks.map(([k, v]) => [k, [v]])) } }) as unknown as PaintHit;
  const opts = (promptOpen = false) => ({ promptOpen, minHeight: 32, pressable: (h: PaintHit) => !!(h.widget as unknown as { press: boolean }).press });
  const screen = hit(744 << 16, 0, 0, 765, 503, [[1419, 1221]]); // whole-screen key handler, not a field
  const login = hit((596 << 16) | 55, 274, 100, 218, 27, [[1400, 2943]]);
  const chat = hit((137 << 16) | 55, 16, 400, 502, 17, [[1419, 73]]);
  const button = hit((751 << 16) | 9, 16, 418, 100, 22, [], '', true);
  const hits = [screen, login, chat, button];

  test('title field and chat line raise the keyboard; anything else does not', () => {
    expect(textFieldAt(hits, 300, 110, opts())).toEqual({ kind: 'field', x: 300, y: 110 });
    expect(textFieldAt(hits, 100, 408, opts())?.kind).toBe('chat');
    expect(textFieldAt(hits, 100, 250, opts())).toBeNull();
  });
  test('a thin line has a padded touch target that yields to buttons', () => {
    expect(textFieldAt(hits, 300, 395, opts())).toEqual({ kind: 'chat', x: 300, y: 408.5 });
    expect(textFieldAt(hits, 50, 420, opts())).toBeNull();
  });
  test('the title line of an open prompt counts, only while it is open', () => {
    const title = hit((752 << 16) | 4, 38, 300, 459, 40, [], 'Enter amount:');
    expect(textFieldAt([title], 100, 320, opts(true))?.kind).toBe('field');
    expect(textFieldAt([title], 100, 320, opts(false))).toBeNull();
  });
});

describe('full-screen top levels on a phone', () => {
  const root = (file: number, rawWidth: number, rawHeight: number, mode = 0) => ({ id: (1028 << 16) | file, parent: -1, childIndex: -1, widthMode: mode, heightMode: mode, rawWidth, rawHeight, hidden: false });
  test('the needed size is that of the absolute roots; window-sized roots and the game frames need none', () => {
    expect(fixedScreenSize([root(0, 0, 0, 1), root(1, 765, 503), root(105, 1, 1)], 1028)).toEqual({ width: 765, height: 503 });
    expect(fixedScreenSize([root(0, 0, 0, 1)], 1028)).toEqual({ width: 0, height: 0 });
    expect([isOwnScreen(1028), isOwnScreen(755), isOwnScreen(746), isOwnScreen(548), isOwnScreen(-1)]).toEqual([true, true, false, false, false]);
  });
  test('character design fits inside the safe area in both orientations', () => {
    for (const [w, h, t, r, b, l] of [[390, 844, 47, 0, 34, 0], [440, 956, 62, 0, 34, 0], [375, 667, 20, 0, 0, 0], [844, 390, 0, 47, 21, 47], [956, 440, 0, 62, 21, 62]]) {
      const f = computeScreenLayout(w, h, 3, { width: 765, height: 503 }, { top: t, right: r, bottom: b, left: l });
      expect(f.logicalWidth).toBeGreaterThanOrEqual(765); expect(f.logicalHeight).toBeGreaterThanOrEqual(503);
      expect(f.left).toBeGreaterThanOrEqual(l); expect(f.top).toBeGreaterThanOrEqual(t);
      expect(f.left + f.logicalWidth * f.scale).toBeLessThanOrEqual(w - r + 0.01); expect(f.top + f.logicalHeight * f.scale).toBeLessThanOrEqual(h - b + 0.01);
    }
  });
  test('a screen that fits keeps the gameframe scale', () => {
    const none = { top: 0, right: 0, bottom: 0, left: 0 };
    expect(computeScreenLayout(1366, 1024, 2, { width: 765, height: 503 }, none).scale).toBe(1);
    expect(computeScreenLayout(440, 956, 3, { width: 0, height: 0 }, none).logicalWidth).toBe(computeLayout(2, 440, 956, 3, true).logicalWidth);
  });
});

// ---- rotation / panned page ----
function fakeWindow(o: { scrollY?: number; offsetTop?: number; scale?: number; focus?: string } = {}) {
  const scrolls: number[] = [];
  const w: ViewportWindow = { scrollX: 0, scrollY: o.scrollY ?? 0, scrollTo(_x, y) { scrolls.push(y); this.scrollY = y; },
    visualViewport: { offsetLeft: 0, offsetTop: o.offsetTop ?? 0, scale: o.scale ?? 1 },
    document: { activeElement: o.focus ? { tagName: o.focus } : null, documentElement: { scrollTop: 0, scrollLeft: 0 }, body: { scrollTop: 0, scrollLeft: 0, style: { minHeight: '' } } } };
  return { w, scrolls };
}
test('viewport: a page left scrolled is put back; a pan the browser keeps is reported as the origin', () => {
  const a = fakeWindow({ scrollY: 60 });
  expect(settleViewport(a.w)).toEqual({ x: 0, y: 0 }); expect(a.w.scrollY).toBe(0);
  const b = fakeWindow({ offsetTop: 62 });
  expect(settleViewport(b.w)).toEqual({ x: 0, y: 62 });
  const n = fakeWindow(); settleViewport(n.w, true); expect(n.scrolls).toEqual([1, 0]); expect(n.w.document.body.style.minHeight).toBe('');
});
test('viewport: left alone while a field has the keyboard, and pinch zoom is no offset', () => {
  const a = fakeWindow({ scrollY: 60, offsetTop: 200, focus: 'INPUT' });
  expect(settleViewport(a.w, true)).toEqual({ x: 0, y: 0 }); expect(a.scrolls).toEqual([]);
  expect(settleViewport(fakeWindow({ offsetTop: 62, scale: 2 }).w)).toEqual({ x: 0, y: 0 });
});

// ---- OSRS Mobile hotkeys ----
test('left column: top stack, framed rail, Hotkeys and popout fit without overlap on phones', () => {
  for (const [w, h, ins] of [[956, 440, { top: 0, right: 62, bottom: 21, left: 62 }], [440, 956, { top: 62, right: 0, bottom: 34, left: 0 }], [667, 375, { top: 0, right: 0, bottom: 0, left: 0 }], [915, 412, { top: 0, right: 24, bottom: 16, left: 0 }]] as const) {
    const c = leftColumn(w, h, ins, 5, true, w < h ? h - 200 : undefined);
    const rects = [...c.top, c.rail!, c.toggle, c.popout];
    for (const r of rects) { expect(r.x).toBeGreaterThanOrEqual(ins.left); expect(r.y).toBeGreaterThanOrEqual(ins.top); expect(r.y + r.h).toBeLessThanOrEqual(h - ins.bottom); }
    for (let i = 1; i < rects.length; i++) expect(rects[i - 1].y + rects[i - 1].h).toBeLessThanOrEqual(rects[i].y);
    for (const s of c.slots) { expect(s.y).toBeGreaterThanOrEqual(c.rail!.y); expect(s.y + s.h).toBeLessThanOrEqual(c.rail!.y + c.rail!.h); }
    expect(c.size).toBeGreaterThanOrEqual(28); expect(c.size).toBeLessThanOrEqual(34);
  }
  expect(leftColumn(956, 440, { top: 0, right: 0, bottom: 0, left: 0 }, 5, false).rail).toBeUndefined();
});

test('collapsed stones show only the first column', () => {
  const kept = Array.from({ length: 16 }, (_, i) => i).filter(i => !laidBack(i));
  expect(kept.length).toBe(8);
  for (const cols of [1, 2] as const) {
    const cells = kept.map(i => railCell(i, cols, true));
    expect(new Set(cells.map(c => `${c.col},${c.row}`)).size).toBe(8);
    expect(Math.max(...cells.map(c => c.col))).toBe(cols - 1);
  }
  expect(railShape(400, 600, 1, true)).toMatchObject({ cols: 1, rows: 8 });
  expect(railShape(200, 600, 1, true)).toMatchObject({ cols: 2, rows: 4 });
});

test('stored hotkeys: defaults, three layouts, unknown entries rejected', () => {
  expect(parseHotkeys(null)).toEqual({ layouts: DEFAULT_LAYOUTS.map(l => [...l]), active: 0, open: true });
  const p = parseHotkeys(JSON.stringify({ layouts: [['logout', 'nonsense', 'tab:Stats']], active: 7, open: false }));
  expect(p.layouts[0]).toEqual(['logout', 'tapdrop', 'tab:Stats', 'ground-edit', 'tiles']);
  expect(p.active).toBe(0); expect(p.open).toBe(false);
  expect(parseHotkeys('{broken').layouts.length).toBe(3);
});

test('hotkey modes: enable plugins, exclusive taps, restore borrowed ones, tap-to-drop survives a short logout', () => {
  const running = new Set<string>(), saved: [string, boolean, boolean][] = [];
  const impl: Record<string, any> = { 'shift-drop': {}, 'npc-info': {}, 'ground-items': {}, 'ground-markers': {} };
  const plugins = { isEnabled: (id: string) => running.has(id), get: (id: string) => impl[id], setEnabled: (id: string, on: boolean, persist = true) => { on ? running.add(id) : running.delete(id); saved.push([id, on, persist]); } };
  let now = 0;
  const m = new HotkeyModes(plugins as any, () => now);
  m.set('ground-edit', true); m.set('tiles', true);
  expect(m.on('ground-edit')).toBe(false); expect(impl['ground-items'].editing).toBe(false); expect(impl['ground-markers'].tapMode).toBe(true);
  m.set('tapdrop', true); expect(impl['shift-drop'].forced).toBe(true); expect(running.has('shift-drop')).toBe(true);
  m.leave(); expect(impl['shift-drop'].forced).toBe(false); expect(running.has('shift-drop')).toBe(false); expect(running.has('ground-markers')).toBe(true);
  expect(saved.filter(s => s[0] === 'shift-drop').every(s => !s[2])).toBe(true);
  now = 60_000; m.enter(); expect(m.on('tapdrop')).toBe(true); expect(m.on('tiles')).toBe(false);
  m.leave(); now += TAPDROP_KEEP_MS; m.enter(); expect(m.on('tapdrop')).toBe(false);
});
