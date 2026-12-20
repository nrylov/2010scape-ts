import { expect, test } from 'bun:test';
import { barFill, barFillFrame, barSlot, chatColour, chatLineHeight, splatPosition, timerFill, SPLAT_CYCLES, BAR_CYCLES, CHAT_CYCLES, NPC_CHAT_CYCLES } from '../src/overlays/rules.ts';
import { stackIcons, stackTopY, type IconPlacement } from '../src/overlays/headicons.ts';

test('lifetimes: splat 70, bar 300, chat 150 / NPC force chat 100 cycles', () => {
  expect([SPLAT_CYCLES, BAR_CYCLES, CHAT_CYCLES, NPC_CHAT_CYCLES]).toEqual([70, 300, 150, 100]);
});
test('bar fill: width * ratio / 255 truncated, at least 2 px while ratio > 0, 0 at ratio 0', () => {
  expect(barFill(56, 255)).toBe(56);
  expect(barFill(56, 128)).toBe(28);
  expect(barFill(56, 127)).toBe(27);
  expect(barFill(56, 1)).toBe(2);
  expect(barFill(56, 4)).toBe(2);
  expect(barFill(56, 5)).toBe(2);
  expect(barFill(56, 0)).toBe(0);
});
test('bar fill frame: 1, or 2 for the Yc flag only when the group has a frame 2', () => {
  expect(barFillFrame(2, false)).toBe(1);
  expect(barFillFrame(2, true)).toBe(1);
  expect(barFillFrame(3, true)).toBe(2);
  expect(barFillFrame(3, false)).toBe(1);
  expect(barSlot(13, 7)).toBe(13);
  expect(barSlot(5, 7)).toBe(7);
});
test('timer fill: stepped growth, full during the last Ub cycles', () => {
  // total 100, step 10, delay 5: remaining = delay + total at the start
  expect(timerFill(60, 100, 10, 5, 105)).toBe(0);
  expect(timerFill(60, 100, 10, 5, 55)).toBe(30);   // elapsed 50
  expect(timerFill(60, 100, 10, 5, 58)).toBe(24);   // elapsed 47 -> stepped 40
  expect(timerFill(60, 100, 10, 5, 5)).toBe(60);    // remaining <= delay
  expect(timerFill(60, 100, 0, 5, 55)).toBe(0);     // Gc = 0
});
test('splat slots: 0 centre, 1 up 20, 2 / 3 up 10 and -/+ (width - 9)', () => {
  expect(splatPosition(0, 100, 100, 25)).toEqual({ x: 100, y: 100 });
  expect(splatPosition(1, 100, 100, 25)).toEqual({ x: 100, y: 80 });
  expect(splatPosition(2, 100, 100, 25)).toEqual({ x: 84, y: 90 });
  expect(splatPosition(3, 100, 100, 25)).toEqual({ x: 116, y: 90 });
  expect(splatPosition(2, 100, 100, 40)).toEqual({ x: 69, y: 90 });
});
test('chat colours 0..5 table and flashing 6..8 (colour 8 is 0xB000 first half, 0x80FF80 second)', () => {
  expect([0, 1, 2, 3, 4, 5].map(c => chatColour(c, 150, 0))).toEqual([0xFFFF00, 0xFF0000, 0x00FF00, 0x00FFFF, 0xFF00FF, 0xFFFFFF]);
  expect(chatColour(6, 100, 0)).toBe(0xFF0000); expect(chatColour(6, 100, 10)).toBe(0xFFFF00);
  expect(chatColour(7, 100, 0)).toBe(255); expect(chatColour(7, 100, 10)).toBe(65535);
  expect(chatColour(8, 100, 0)).toBe(45056); expect(chatColour(8, 100, 10)).toBe(0x80FF80); expect(chatColour(8, 100, 19)).toBe(0x80FF80); expect(chatColour(8, 100, 29)).toBe(45056);
});
test('glow colours 9..11 follow the 150-cycle ramp', () => {
  expect(chatColour(9, 150, 0)).toBe(0xFF0000); expect(chatColour(9, 100, 0)).toBe(0xFFFF00);
  expect(chatColour(9, 50, 0)).toBe(65280);
  expect(chatColour(10, 150, 0)).toBe(0xFF0000); expect(chatColour(10, 100, 0)).toBe(0xFF00FF);
  expect(chatColour(11, 150, 0)).toBe(0xFFFFFF); expect(chatColour(11, 75, 0)).toBe(327685 * 25 + 65280 & 0xFFFFFF);
  expect(chatLineHeight(13, 4)).toBe(19);
});
test('head icon stack shifts under a timer bar and reports the top for hint icons', () => {
  const out: IconPlacement[] = [], w = () => 13;
  const n = stackIcons(false, 100, 200, 13, 0, 3, w, out, 9);
  expect(out[0].y).toBe(200 - 13 - 2 - 9 - 25);
  expect(stackTopY(200, 13, 9, out, n)).toBe(out[1].y - 2);
  expect(stackTopY(200, 13, 9, out, 0)).toBe(200 - 13 - 2 - 9);
});
