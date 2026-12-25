/**
 * Which tap should raise the on-screen keyboard (mobile shell). The 623 interfaces are drawn on a canvas, so text entry is recognised from
 * the widgets themselves: a short widget with an onKey hook (chat line, chatbox prompt, world-map search), or a title-screen field, whose
 * click script focuses it. Pure; coordinates are interface pixels.
 */
import type { PaintHit } from '../ui/painter.ts';

/** Click scripts of the cache that focus a text field: login user/password box (2943) and text (3236), account creation (3217, 2711). */
const FIELD_CLICK_SCRIPTS: ReadonlySet<number> = new Set([2943, 3236, 3217, 2711]);
/** The chat input line 137:55, and the chatbox interface that hosts the entry prompts (752). */
export const CHAT_LINE = (137 << 16) | 55;
const PROMPT_GROUP = 752;
/** Taller onKey widgets are whole-screen key handlers (744:0, 906:0), not fields. */
const MAX_FIELD_HEIGHT = 40;

export interface TextFieldTap { kind: 'chat' | 'field'; /** where the click should land (inside the field) */ x: number; y: number }

function isField(h: PaintHit): boolean {
  if (h.h > MAX_FIELD_HEIGHT) return false;
  const key = h.widget.listeners.get(1419)?.[0], click = h.widget.listeners.get(1400)?.[0];
  return (typeof key === 'number' && key !== -1) || (typeof click === 'number' && FIELD_CLICK_SCRIPTS.has(click));
}
const inside = (h: PaintHit, x: number, y: number, padY = 0) => x >= h.clip[0] && x < h.clip[2] && y >= h.clip[1] - padY && y < h.clip[3] + padY;

/**
 * The text field a tap at (x, y) means, or null. `minHeight` is the touch target in interface pixels: thin lines (the chat input is 17 px)
 * are padded to it, but a padded field never takes a tap that lands on something else `pressable`.
 */
export function textFieldAt(hits: readonly PaintHit[], x: number, y: number, opts: { promptOpen: boolean; minHeight: number; pressable: (h: PaintHit) => boolean }): TextFieldTap | null {
  const fields = hits.filter(isField);
  const make = (h: PaintHit, px: number, py: number): TextFieldTap => ({ kind: h.widget.id === CHAT_LINE ? 'chat' : 'field', x: px, y: py });
  const exact = fields.find(h => inside(h, x, y));
  if (exact) return make(exact, x, y);
  if (hits.some(h => opts.pressable(h) && inside(h, x, y))) return null;
  const near = fields.find(h => inside(h, x, y, Math.max(0, (opts.minHeight - h.h) / 2)));
  if (near) return make(near, x, (near.clip[1] + near.clip[3]) / 2);
  // the rest of an open entry prompt (its title line)
  if (opts.promptOpen && hits.some(h => h.widget.id >>> 16 === PROMPT_GROUP && h.h <= MAX_FIELD_HEIGHT && !!h.widget.text && inside(h, x, y))) return { kind: 'field', x, y };
  return null;
}
