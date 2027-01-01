import { expect, test } from 'bun:test';
import { Rs623Ui } from '../src/ui/Rs623Ui.ts';

const hit = (type: number, extra: object = {}) => ({ clip: [0, 0, 100, 100], widget: { type, noClickThrough: false, listeners: new Map(), options: [], text: '', contentType: 0, ...extra } });
const over = (top: ReturnType<typeof hit>) => Rs623Ui.prototype.pointerOverUi.call(Object.create(Rs623Ui.prototype, { isActive: { value: true }, painter: { value: { hits: [hit(5, { contentType: 1337 }), top] } } }), 50, 50);

test('a plain rectangle over the viewport (darkness overlay 98) leaves the scene clickable', () => {
  expect(over(hit(3))).toBe(false);
  expect(over(hit(3, { noClickThrough: true }))).toBe(true);
});
