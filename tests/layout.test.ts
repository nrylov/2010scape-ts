import { expect, test } from 'bun:test';
import { layoutWidget } from '../src/ui/layout.ts';

const w = (over = {}) => ({ rawX: 0, rawY: 0, rawWidth: 10, rawHeight: 16, xMode: 0, yMode: 0, widthMode: 0, heightMode: 0, ...over }) as never;

test('a negative parent size (quest list 190:18 scrolled to -90 while its tab is closed) lays out instead of throwing', () => {
  expect(layoutWidget(w({ heightMode: 1 }), 745, -90)).toMatchObject({ width: 10, height: -106 });
  expect(layoutWidget(w(), 745, -90)).toMatchObject({ x: 0, y: 0, width: 10, height: 16 });
});
test('sizes the client cannot represent still fail loudly', () => {
  expect(() => layoutWidget(w(), Number.NaN, 0)).toThrow('Invalid parent dimensions');
  expect(() => layoutWidget(w(), 70000, 0)).toThrow('Invalid parent dimensions');
});
