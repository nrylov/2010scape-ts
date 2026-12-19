import { expect, test } from 'bun:test';
import { makeEntry } from '../src/menu/model.ts';
import { Rs623Menu, menuTextWidth } from '../src/ui/menu.ts';

const font: any = { id: 496, metrics: { advances: new Uint8Array(256).fill(6), baseline: 12, ascent: 12, descent: 3 }, glyphs: { frames: [] } };
const menu = (n: number) => { const m = new Rs623Menu(); m.reset(); for (let i = 1; i < n; i++) m.add(makeEntry({ option: 'Walk here', action: 60 })); return m; };

test('R21 width = widest of title/entries + 8; colour tags are not measured', () => {
  const m = menu(1); m.add(makeEntry({ option: 'Attack', target: '<col=ffff00>Chicken<col=00ff00> (level: 1)', action: 21 }));
  m.openAt(100, 100, font, 765, 503);
  expect(menuTextWidth(font, 'Attack Chicken (level: 1)')).toBe(25 * 6);
  expect(m.w).toBe(Math.max(13 * 6, 25 * 6) + 8);
});
test('R22 centred on the click, clamped; F76 left edge, F77 bottom edge uses 16n+21', () => {
  const m = menu(5); m.openAt(10, 100, font, 765, 503); expect(m.x).toBe(0);
  const r = menu(5); r.openAt(760, 100, font, 765, 503); expect(r.x + r.w).toBe(765);
  const b = menu(5); b.openAt(300, 480, font, 765, 503); expect(b.y).toBe(503 - 101);
  const c = menu(3); c.openAt(300, 200, font, 765, 503); expect(c.x).toBe(300 - (c.w >> 1)); expect(c.y).toBe(200);
});
test('R23 skinned height 16n+26, classic 16n+22', () => {
  const m = menu(4); m.openAt(300, 100, font, 765, 503); expect(m.h).toBe(90);
  const c = menu(4); c.openAt(300, 100, font, 765, 503, false); expect(c.h).toBe(86);
});
test('R25/F78 skinned hit test: baseline y+33+16(n-1-i), band (b-13, b+4)', () => {
  const m = menu(4); m.openAt(300, 100, font, 765, 503);
  const y = m.y, px = m.x + 5;
  const base = (i: number) => y + 33 + 16 * (3 - i);
  expect(m.baseline(3)).toBe(base(3));
  expect(m.rowAt(px, base(3) - 13)).toBe(-1); expect(m.rowAt(px, base(3) - 12)).toBe(3);
  expect(m.rowAt(px, base(3) + 3)).toBe(3); expect(m.rowAt(px, base(3) + 4)).toBe(2); // overlapping band of the row below
  expect(m.rowAt(px, base(0))).toBe(0);
  expect(m.rowAt(m.x, base(0))).toBe(-1); // x < px strictly
  expect(m.rowAt(m.x + m.w, base(0))).toBe(-1);
});
test('R25 classic hit test keeps y+31 and b+3 (exclusive)', () => {
  const m = menu(3); m.openAt(300, 100, font, 765, 503, false);
  expect(m.baseline(2)).toBe(m.y + 31); expect(m.rowAt(m.x + 3, m.baseline(2) + 2)).toBe(2); expect(m.rowAt(m.x + 3, m.baseline(2) + 3)).toBe(-1);
});
test('R15 closes when the pointer is more than 10px outside', () => {
  const m = menu(3); m.openAt(300, 100, font, 765, 503);
  expect(m.outside(m.x - 10, m.y + 5)).toBe(false); expect(m.outside(m.x - 11, m.y + 5)).toBe(true);
  expect(m.outside(m.x + 5, m.y + m.h + 10)).toBe(false); expect(m.outside(m.x + 5, m.y + m.h + 11)).toBe(true);
  expect(m.outside(m.x + m.w + 11, m.y)).toBe(true); expect(m.outside(m.x + 3, m.y - 11)).toBe(true);
});
