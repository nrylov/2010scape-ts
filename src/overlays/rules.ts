/**
 * Pure numeric rules of the 623 overhead overlays, each traced to the decompiled client (local/reference/623-clean-cfr/rg.java unless noted).
 * Kept free of DOM/canvas so tests/overlays-rules.test.ts can pin them.
 */

/** Client cycle length in ms. */
export const CYCLE_MS = 20;
/** Hit splat lifetime (ec.a: S = cycle + 70) and health bar lifetime (jc/ks: Hc = cycle + 300), in cycles. */
export const SPLAT_CYCLES = 70;
export const BAR_CYCLES = 300;
/** Public chat / player force chat lifetime (rda.Gb = 150) and NPC force chat (kfa.Gb = 100). */
export const CHAT_CYCLES = 150;
export const NPC_CHAT_CYCLES = 100;

/** Health bar fill width: width * ratio / 255 (integer), at least 2 px while the ratio is positive (rg.a). */
export function barFill(width: number, ratio: number): number {
  let fill = Math.trunc(width * ratio / 255);
  if (ratio > 0 && fill < 2) fill = 2;
  return fill;
}

/** Index of the fill frame in a bar sprite group: 1 normally, 2 for a player whose Yc flag (mask 0x8000) is set and whose group has more than 2 frames (frame 1 otherwise). */
export function barFillFrame(frameCount: number, alt: boolean): number {
  const want = alt ? 2 : 1;
  return frameCount <= want ? 1 : want;
}

/** Vertical slot the health bar reserves: max(b12_full ascent, bar background height). */
export function barSlot(ascent: number, height: number): number { return Math.max(ascent, height); }

/**
 * Timer bar fill width (rg.a, second bar): the bar was received with delay Ub, total X, step Gc and ends at Cc = Ub + X + received cycle.
 * While more than Ub cycles remain the fill grows by floor(elapsed / Gc) * Gc (Gc = 0 -> 0) over X; the last Ub cycles show it full.
 */
export function timerFill(width: number, total: number, step: number, delay: number, remaining: number): number {
  if (delay >= remaining) return width;
  const elapsed = total - (remaining - delay);
  const stepped = step !== 0 ? Math.trunc(elapsed / step) * step : 0;
  return Math.trunc(width * stepped / total);
}

/** Position of hit splat `slot` (0..3) around (x, y) given its sprite width (rg.a): slot 1 is 20 px up; slots 2 / 3 are 10 px up and -/+ (width - 9) aside. */
export function splatPosition(slot: number, x: number, y: number, width: number): { x: number; y: number } {
  if (slot === 1) return { x, y: y - 20 };
  if (slot === 2) return { x: x - (width - 9), y: y - 10 };
  if (slot === 3) return { x: x + (width - 9), y: y - 10 };
  return { x, y };
}

const CHAT_COLOURS = [0xFFFF00, 0xFF0000, 0x00FF00, 0x00FFFF, 0xFF00FF, 0xFFFFFF];

/** Overhead chat colour (rg.a, colour pass): `c` colour index, `g` cycles left (150 -> 0), `F` global cycle (hw.F). */
export function chatColour(c: number, g: number, F: number): number {
  const t = 150 - g;
  let v = 0xFFFF00;
  if (c >= 0 && c < 6) v = CHAT_COLOURS[c];
  if (c === 6) v = F % 20 < 10 ? 0xFF0000 : 0xFFFF00;
  else if (c === 7) v = F % 20 < 10 ? 255 : 65535;
  else if (c === 8) v = F % 20 >= 10 ? 0x80FF80 : 45056;
  else if (c === 9) { if (t < 50) v = 1280 * t + 0xFF0000; else if (t < 100) v = 33160960 - t * 327680; else if (t < 150) v = 5 * (t - 100) + 65280; }
  else if (c === 10) { if (t < 50) v = 5 * t + 0xFF0000; else if (t < 100) v = 0xFF00FF - 327680 * (t - 50); else if (t < 150) v = -(t * 5) + 500 + (255 + 327680 * t) - 32768000; }
  else if (c === 11) { if (t < 50) v = 0xFFFFFF - 327685 * t; else if (t < 100) v = 327685 * (t - 50) + 65280; else if (t < 150) v = 0xFFFFFF - (t - 100) * 327680; }
  return v & 0xFFFFFF;
}

/** Overhead chat row stride when stacking (rg.a: ma.m.h + (ma.m.d + 2)) = descent + ascent + 2. */
export function chatLineHeight(ascent: number, descent: number): number { return ascent + descent + 2; }
